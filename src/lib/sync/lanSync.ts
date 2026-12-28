/**
 * 局域网点对点同步（设备到设备，零云端）
 * 传输层：WebRTC DataChannel + 手动信令（offer/answer 文本 + ICE candidate 复制粘贴
 * 或扫码接力）。无需任何服务器——信令由用户亲手搬运，数据只在两台设备间流动。
 *
 * 协议（JSON 消息，双端对称）：
 *   hello        → 设备名 + 记录数（握手，展示给对方确认）
 *   direction    → 双端确认方向后才交换清单；接收端只发空清单
 *   manifest     → 记录 id 清单（对比用）
 *   want         → 请求缺失记录的 id 列表
 *   records      → 记录批量（分帧发送；每帧一个 JSON，≤256KB）
 *   audio-head   → 音频声明（id + 字节数 + mime）
 *   audio-chunk  → 音频分块（ArrayBuffer，64KB/块）
 *   done / ack   → 本端发完 / 对端落库确认。只补缺失 id，不覆盖已有记录。
 *
 * 用法见 LanSyncSheet：A 机「创建邀请」→ B 机「加入」粘贴 offer → A 粘贴 answer。
 */

import type { AnalysisRecord } from '../../types';

/** 单条消息上限（DataChannel 默认 256KB 内最稳，记录 JSON 远小于此） */
const MAX_RECORDS_PER_FRAME = 20;
/** 音频分块（64KB：DataChannel 有序可靠模式下的常见甜点） */
const AUDIO_CHUNK = 64 * 1024;

export type Direction = 'send' | 'receive' | 'both';

export function validSignal(text: string, expected: 'offer' | 'answer'): boolean {
  try {
    const signal = JSON.parse(text);
    return signal?.type === expected && typeof signal.sdp === 'string' && /^v=0\r?\n/.test(signal.sdp) && /^m=application /m.test(signal.sdp);
  } catch { return false; }
}

export type SyncMessage =
  | { type: 'hello'; device: string; records: number; version?: number }
  | { type: 'direction'; value: Direction }
  | { type: 'ack' }
  | { type: 'manifest'; ids: string[] }
  | { type: 'want'; ids: string[] }
  | { type: 'records'; items: AnalysisRecord[] }
  | { type: 'audio-head'; id: string; bytes: number; mime: string }
  | { type: 'audio-chunk'; id: string; seq: number; data: string }
  | { type: 'done'; added: number };

export interface SyncProgress {
  phase: 'idle' | 'connecting' | 'handshake' | 'choose' | 'waiting' | 'transferring' | 'done' | 'error';
  direction?: Direction;
  legacy?: boolean;
  sent?: number;
  sending?: number;
  /** 已发送 / 接收的记录数 */
  transferred: number;
  total: number;
  detail?: string;
}

export class LanSyncSession {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private host = false;
  private records = new Set<string>();
  private cancellation = new AbortController();
  private requested = new Set<string>();
  private incoming = new Map<string, AnalysisRecord>();
  private legacyManifest?: string[];
  private received = false;
  private sent = false;
  private acknowledged = false;
  private gotManifest = false;
  private gotWant = false;
  private queue = Promise.resolve();
  private progress: SyncProgress = { phase: 'idle', transferred: 0, total: 0 };
  private onProgress: (p: SyncProgress) => void;
  private getRecords: () => Promise<AnalysisRecord[]>;
  private getAudio: (id: string) => Promise<Blob | null>;
  private receiveMissing: (r: AnalysisRecord, audio: Blob | undefined, signal: AbortSignal) => Promise<void>;
  private deviceName: string;

  constructor(opts: {
    deviceName: string;
    onProgress: (p: SyncProgress) => void;
    getRecords: () => Promise<AnalysisRecord[]>;
    getAudio: (id: string) => Promise<Blob | null>;
    receiveMissing: LanSyncSession['receiveMissing'];
  }) {
    this.deviceName = opts.deviceName;
    this.onProgress = opts.onProgress;
    this.getRecords = opts.getRecords;
    this.getAudio = opts.getAudio;
    this.receiveMissing = opts.receiveMissing;
  }

  private setPhase(phase: SyncProgress['phase'], detail?: string): void {
    this.progress = { ...this.progress, phase, detail };
    if (this.pc) this.onProgress({ ...this.progress });
  }

  /** 创建 offer（发起方调用）：返回 SDP 文本给用户搬运 */
  async createOffer(): Promise<string> {
    this.host = true;
    this.initPeer();
    const dc = this.pc!.createDataChannel('svt-sync', { ordered: true });
    this.wireChannel(dc);
    const offer = await this.pc!.createOffer();
    await this.pc!.setLocalDescription(offer);
    // 等 ICE 收集完成（非 trickle，SDP 里带全 candidate）
    await this.iceDone();
    return JSON.stringify(this.pc!.localDescription);
  }

  /** 加入方：粘贴 offer → 产出 answer 文本 */
  async acceptOffer(offerSdp: string): Promise<string> {
    if (!validSignal(offerSdp, 'offer')) throw new Error('Invalid offer');
    this.initPeer();
    this.pc!.ondatachannel = (e) => this.wireChannel(e.channel);
    await this.pc!.setRemoteDescription(JSON.parse(offerSdp));
    const answer = await this.pc!.createAnswer();
    await this.pc!.setLocalDescription(answer);
    await this.iceDone();
    return JSON.stringify(this.pc!.localDescription);
  }

  /** 发起方：粘贴 answer 完成连接 */
  async acceptAnswer(answerSdp: string): Promise<void> {
    if (!this.pc) throw new Error('no offer created');
    if (!validSignal(answerSdp, 'answer')) throw new Error('Invalid answer');
    await this.pc.setRemoteDescription(JSON.parse(answerSdp));
  }

  private initPeer(): void {
    this.pc = new RTCPeerConnection({ iceServers: [] }); // 纯局域网：不需要 STUN
    this.pc.onconnectionstatechange = () => {
      if (this.pc?.connectionState === 'failed') this.fail();
    };
    this.setPhase('connecting');
  }

  private iceDone(): Promise<void> {
    const pc = this.pc;
    if (!pc) return Promise.resolve();
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (pc.iceGatheringState === 'complete') {
          pc.removeEventListener('icegatheringstatechange', check);
          resolve();
        }
      };
      pc.addEventListener('icegatheringstatechange', check);
      // 兜底：LAN 内 candidate 很快，2s 超时直接用现有
      setTimeout(resolve, 2000);
    });
  }

  private wireChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    // DataChannel 保证到达顺序，但不等待异步落库；串行处理避免 done 抢跑。
    dc.onopen = () => { this.queue = this.onOpen().catch(() => this.fail()); };
    dc.onmessage = (e) => {
      this.queue = this.queue.then(() => this.dc ? this.onMessage(e.data) : undefined).catch(() => this.fail());
    };
    dc.onclose = dc.onerror = () => this.fail();
  }

  private fail(): void {
    if (this.progress.phase !== 'done') this.setPhase('error');
    this.close();
  }

  private async onOpen(): Promise<void> {
    this.setPhase('handshake');
    const records = await this.getRecords();
    if (!this.dc) return;
    this.records = new Set(records.map(r => r.id));
    this.send({ type: 'hello', version: 2, device: this.deviceName, records: records.length });
  }

  choose(direction: Direction): void {
    if (this.progress.phase !== 'choose' || (this.progress.direction && this.progress.direction !== direction)) return;
    this.progress.direction = direction;
    try {
      if (!this.progress.legacy) this.send({ type: 'direction', value: direction });
      if (this.host && !this.progress.legacy) this.setPhase('waiting');
      else this.start();
    } catch { this.fail(); }
  }

  private start(): void {
    this.setPhase('transferring');
    this.queue = this.queue.then(async () => {
      // 握手时的快照可能已过时（期间清空或删除过记录）：发清单前重读一次
      const records = await this.getRecords();
      if (!this.dc) return;
      this.records = new Set(records.map(r => r.id));
      this.send({ type: 'manifest', ids: this.progress.direction === 'receive' ? [] : [...this.records] });
      if (this.legacyManifest) await this.request(this.legacyManifest);
    }).catch(() => this.fail());
  }

  private async request(ids: string[]): Promise<void> {
    if (this.gotManifest) throw new Error('Duplicate manifest');
    this.gotManifest = true;
    // 等待确认期间可能已导入记录；发送仍使用握手时的快照。
    if (this.progress.direction !== 'send' && ids.length) {
      const local = new Set((await this.getRecords()).map(r => r.id));
      if (!this.dc) return;
      this.requested = new Set(ids.filter(id => !local.has(id)));
    }
    this.progress.total = this.requested.size;
    this.send({ type: 'want', ids: [...this.requested] });
    this.setPhase('transferring');
  }

  private checkDone(): void {
    if (this.sent && this.received && (this.acknowledged || this.progress.legacy)) this.setPhase('done');
  }

  private send(msg: SyncMessage): void {
    if (!this.dc || this.dc.readyState !== 'open') throw new Error('Channel closed');
    this.dc.send(JSON.stringify(msg));
  }

  /** 接收端音频组装缓冲 */
  private audioRx = new Map<string, { bytes: number; mime: string; chunks: ArrayBuffer[]; seq: number }>();

  private async onMessage(raw: string | ArrayBuffer): Promise<void> {
    // 统一 JSON 文本通道（音频分块内嵌 base64；LAN 带宽下 +33% 可接受，换可靠分帧的复杂度不值得）
    if (raw instanceof ArrayBuffer) return;
    let msg: SyncMessage;
    try {
      msg = JSON.parse(raw) as SyncMessage;
    } catch {
      return;
    }
    if (msg.type !== 'hello' && msg.type !== 'direction' && this.progress.phase !== 'transferring') {
      if (msg.type === 'manifest' && this.progress.legacy && this.progress.phase === 'choose') this.legacyManifest = msg.ids;
      return;
    }
    switch (msg.type) {
      case 'hello': {
        if (this.progress.phase !== 'handshake') return;
        this.progress.legacy = msg.version !== 2;
        if (this.progress.legacy) this.progress.direction = 'both';
        this.setPhase(this.host || this.progress.legacy ? 'choose' : 'waiting', msg.device);
        break;
      }
      case 'direction': {
        if (this.progress.phase !== 'waiting' || !['send', 'receive', 'both'].includes(msg.value)) return;
        const local = msg.value === 'send' ? 'receive' : msg.value === 'receive' ? 'send' : 'both';
        if (this.host) {
          if (local !== this.progress.direction) throw new Error('Direction mismatch');
          this.start();
        } else {
          this.progress.direction = local;
          this.setPhase('choose');
        }
        break;
      }
      case 'manifest': {
        await this.request(msg.ids);
        break;
      }
      case 'want': {
        if (this.gotWant || (this.progress.direction === 'receive' && msg.ids.length) || msg.ids.some(id => !this.records.has(id))) throw new Error('Invalid request');
        this.gotWant = true;
        this.progress.sending = msg.ids.length;
        this.progress.sent = 0;
        this.setPhase('transferring');
        void this.sendRequested(msg.ids).catch(() => this.fail());
        break;
      }
      case 'records': {
        for (const r of msg.items) {
          if (!this.requested.has(r.id) || this.incoming.has(r.id)) throw new Error('Unexpected record');
          this.incoming.set(r.id, r);
        }
        break;
      }
      case 'audio-head': {
        if (!this.incoming.has(msg.id) || this.audioRx.has(msg.id)) throw new Error('Unexpected audio');
        this.audioRx.set(msg.id, { bytes: msg.bytes, mime: msg.mime, chunks: [], seq: 0 });
        break;
      }
      case 'audio-chunk': {
        const slot = this.audioRx.get(msg.id);
        if (!slot || slot.seq++ !== msg.seq) throw new Error('Unexpected chunk');
        slot.chunks[msg.seq] = base64ToArrayBuffer(msg.data);
        break;
      }
      case 'done': {
        if (this.received || !this.gotManifest || (this.progress.legacy && !msg.added && this.progress.total)) return;
        if (this.incoming.size !== this.progress.total) throw new Error('Missing records');
        await this.persistIncoming();
        if (!this.dc) return;
        this.received = true;
        if (!this.progress.legacy) this.send({ type: 'ack' });
        this.checkDone();
        break;
      }
      case 'ack': {
        if (!this.sent) throw new Error('Early acknowledgement');
        this.acknowledged = true;
        this.checkDone();
        break;
      }
    }
  }

  private async sendRequested(ids: string[]): Promise<void> {
    const drain = async () => {
      while (this.dc && this.dc.bufferedAmount > 1024 * 1024) await new Promise(resolve => setTimeout(resolve, 25));
    };
    const current = new Map((ids.length ? await this.getRecords() : []).map(r => [r.id, r]));
    if (ids.some(id => !current.has(id))) throw new Error('History changed');
    for (let i = 0; i < ids.length; i += MAX_RECORDS_PER_FRAME) {
      const items = ids.slice(i, i + MAX_RECORDS_PER_FRAME).map(id => current.get(id)!);
      await drain();
      this.send({ type: 'records', items });
    }
    for (const id of ids) {
      const blob = await this.getAudio(id);
      if (blob) {
        this.send({ type: 'audio-head', id, bytes: blob.size, mime: blob.type || 'audio/webm' });
        const b64 = arrayBufferToBase64(await blob.arrayBuffer());
        for (let off = 0, seq = 0; off < b64.length; off += AUDIO_CHUNK, seq++) {
          await drain();
          this.send({ type: 'audio-chunk', id, seq, data: b64.slice(off, off + AUDIO_CHUNK) });
        }
      }
      this.progress.sent = (this.progress.sent ?? 0) + 1;
      this.setPhase('transferring');
    }
    this.send({ type: 'done', added: ids.length });
    this.sent = true;
    this.checkDone();
  }

  private async persistIncoming(): Promise<void> {
    // 元数据与音频一起提交，避免覆盖传输期间恢复的本地数据。
    for (const [id, record] of this.incoming) {
      if (!this.dc) return;
      const slot = this.audioRx.get(id);
      let blob: Blob | undefined;
      if (slot) {
        blob = new Blob(slot.chunks, { type: slot.mime });
        if (blob.size !== slot.bytes) throw new Error('Incomplete audio');
        this.audioRx.delete(id);
      }
      await this.receiveMissing(record, blob, this.cancellation.signal);
      if (!this.dc) return;
      this.progress.transferred++;
      this.setPhase('transferring');
    }
    this.incoming.clear();
  }

  close(): void {
    this.cancellation.abort();
    if (this.dc) this.dc.onclose = this.dc.onerror = this.dc.onmessage = this.dc.onopen = null;
    this.dc?.close();
    this.pc?.close();
    this.dc = null;
    this.pc = null;
    this.records.clear();
    this.audioRx.clear();
    this.incoming.clear();
  }
}

/* ------------------------------ base64（音频走 JSON 文本通道） ------------------------------ */

export function arrayBufferToBase64(buf: ArrayBuffer): string {  const bytes = new Uint8Array(buf);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
