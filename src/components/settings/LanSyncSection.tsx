/**
 * 局域网点对点同步（数据页区块）
 * 三步引导：创建邀请 / 加入 / 完成同步。信令（SDP 文本）默认扫码搬运：
 * 一端显示二维码，另一端用相机扫描；不支持扫码的浏览器仍可复制粘贴文本。
 * 不需要任何服务器，数据只在两台设备之间流动。双向同步：两端各自对比
 * 对方清单拉取缺失记录（含音频）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Link2, QrCode, ScanLine, Wifi } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import { LanSyncSession, validSignal, type SyncProgress } from '@/lib/sync/lanSync';
import { getRecentPeers, rememberPeer, type LanPeer } from '@/lib/sync/lanPeers';
import { encodeSdpForQr, decodeSdpFromQr } from '@/lib/sync/sdpCodec';
import { idbGetAudio } from '@/lib/storage/idb';
import { useHistoryStore } from '@/store/useHistoryStore';
import { SettingsSection } from './rows';
import { SyncQr } from './SyncQr';
import { QrScannerDialog } from './QrScannerDialog';
import { canScanQr } from '@/lib/sync/qrScan';
import { cn } from '@/lib/utils';

type Step = 'idle' | 'offer-created' | 'answer-created' | 'connected';

export function LanSyncSection() {
  useI18n();
  const [step, setStep] = useState<Step>('idle');
  const [role, setRole] = useState<'host' | 'guest' | null>(null);
  const [sdpOut, setSdpOut] = useState('');
  const [sdpIn, setSdpIn] = useState('');
  const [progress, setProgress] = useState<SyncProgress>({ phase: 'idle', transferred: 0, total: 0 });
  const [peers, setPeers] = useState<LanPeer[]>(() => getRecentPeers());
  const sessionRef = useRef<LanSyncSession | null>(null);
  /** 本次握手识别到的对端设备名（done 时记入最近设备） */
  const peerNameRef = useRef('');
  /** sdpOut 的二维码载荷（压缩后异步生成；sdp 字段用于判断是否过期） */
  const [qrOut, setQrOut] = useState<{ sdp: string; payload: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [acceptingAnswer, setAcceptingAnswer] = useState(false);

  useEffect(() => () => sessionRef.current?.close(), []);

  useEffect(() => {
    if (!sdpOut) return;
    let alive = true;
    void encodeSdpForQr(sdpOut).then((payload) => {
      if (alive) setQrOut({ sdp: sdpOut, payload });
    });
    return () => {
      alive = false;
    };
  }, [sdpOut]);

  /** 载荷对应的二维码文本（sdpOut 已变化时先回退为空，避免闪旧码） */
  const qrPayload = qrOut && qrOut.sdp === sdpOut ? qrOut.payload : '';

  const makeSession = () => new LanSyncSession({
    deviceName: navigator.userAgent.includes('Android') ? 'Android' : navigator.platform || 'device',
    onProgress: (p) => {
      if (p.phase === 'handshake') setStep('connected');
      if (p.detail) peerNameRef.current = p.detail;
      if (p.phase === 'done') {
        rememberPeer(peerNameRef.current);
        setPeers(getRecentPeers());
      }
      setProgress(p);
    },
    getRecords: () => useHistoryStore.getState().getAllRecords(),
    getAudio: idbGetAudio,
    receiveMissing: useHistoryStore.getState().receiveMissing,
  });

  const startHost = async () => {
    const s = makeSession();
    sessionRef.current = s;
    setRole('host');
    try {
      const offer = await s.createOffer();
      if (sessionRef.current !== s) return;
      setSdpOut(offer);
      setStep('offer-created');
    } catch (e) {
      toast.error(String(e));
    }
  };

  const joinAsGuest = async (text?: string) => {
    const sdp = (text ?? sdpIn).trim();
    if (!sdp) return;
    const s = makeSession();
    sessionRef.current = s;
    setRole('guest');
    try {
      const answer = await s.acceptOffer(sdp);
      if (sessionRef.current !== s) return;
      setSdpOut(answer);
      setStep('answer-created');
    } catch {
      toast.error(t('lanSync.badSdp'));
    }
  };

  const hostAcceptAnswer = async (text?: string) => {
    const sdp = (text ?? sdpIn).trim();
    const session = sessionRef.current;
    if (!session || !sdp || acceptingAnswer) return;
    // 创建 offer 后就处于 connecting，只有实际提交 answer 时才禁用按钮。
    setAcceptingAnswer(true);
    try {
      await session.acceptAnswer(sdp);
      if (sessionRef.current === session) setStep('connected');
    } catch {
      if (sessionRef.current === session) toast.error(t('lanSync.badSdp'));
    } finally {
      if (sessionRef.current === session) setAcceptingAnswer(false);
    }
  };

  /** 扫码结果：解压后按当前角色直接完成对应步骤（少一次点击） */
  const onScanned = (text: string) => {
    setScanning(false);
    void (async () => {
      let sdp: string;
      try {
        sdp = await decodeSdpFromQr(text);
      } catch {
        toast.error(t('lanSync.badSdp'));
        return;
      }
      setSdpIn(sdp);
      if (role === 'guest' && step === 'offer-created') void joinAsGuest(sdp);
      else if (role === 'host' && step === 'offer-created') void hostAcceptAnswer(sdp);
    })();
  };

  const copyOut = () => {
    void navigator.clipboard.writeText(sdpOut).then(() => toast.success(t('lanSync.copied')));
  };

  const reset = useCallback(() => {
    sessionRef.current?.close();
    sessionRef.current = null;
    peerNameRef.current = '';
    setAcceptingAnswer(false);
    setStep('idle');
    setRole(null);
    setSdpOut('');
    setSdpIn('');
    setProgress({ phase: 'idle', transferred: 0, total: 0 });
  }, []);

  useEffect(() => useHistoryStore.subscribe((state, previous) => {
    if (state.clearEpoch !== previous.clearEpoch) reset();
  }), [reset]);

  const invalid = !!sdpIn.trim() && !validSignal(sdpIn, role === 'host' ? 'answer' : 'offer');
  const total = progress.total + (progress.sending ?? 0);
  const count = progress.transferred + (progress.sent ?? 0);

  return (
    <SettingsSection icon={Wifi} title={t('lanSync.title')}>
      {step === 'idle' && (
        <div className="flex gap-2 px-0.5">
          <button
            onClick={() => void startHost()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-accent px-3 py-2 text-xs font-medium text-on-accent transition-transform active:scale-95"
          >
            <QrCode size={13} />
            {t('lanSync.host')}
          </button>
          <button
            onClick={() => { setRole('guest'); setStep('offer-created'); }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-black/10 bg-surface-hi px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-accent"
          >
            <Link2 size={13} />
            {t('lanSync.guest')}
          </button>
        </div>
      )}

      {step === 'idle' && peers.length > 0 && (
        <div className="mt-2.5 px-0.5">
          <p className="text-[11px] font-medium text-ink-2">{t('lanSync.recent')}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {peers.map((p) => (
              <button
                key={p.name}
                onClick={() => void startHost()}
                title={t('lanSync.recentHost', { name: p.name })}
                className="rounded-full border border-black/10 bg-surface-hi px-2.5 py-1 text-[11px] text-ink transition-colors hover:border-accent"
              >
                {p.name}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-ink-2">{t('lanSync.recentHint')}</p>
        </div>
      )}

      {(step === 'offer-created' || step === 'answer-created') && (
        <div className="flex flex-col gap-2 px-0.5">
          {step === 'offer-created' && role === 'guest' && (
            <>
              <textarea
                value={sdpIn}
                onChange={(e) => setSdpIn(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder={t('lanSync.pasteHere')}
                className="w-full resize-y rounded-xl border border-black/10 bg-card p-2.5 font-mono text-[10px] leading-relaxed text-ink outline-none focus:border-accent"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void joinAsGuest()}
                  disabled={!sdpIn.trim() || invalid}
                  className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-on-accent transition-transform active:scale-95 disabled:opacity-40"
                >
                  {t('lanSync.generateAnswer')}
                </button>
                {canScanQr() && (
                  <button
                    onClick={() => setScanning(true)}
                    className="flex items-center gap-1.5 rounded-full border border-black/10 bg-surface-hi px-4 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent"
                  >
                    <ScanLine size={12} />
                    {t('lanSync.scanTitle')}
                  </button>
                )}
              </div>
            </>
          )}

          {sdpOut && (
            <>
              {qrPayload && (
                <div className="flex flex-col items-center py-1">
                  <SyncQr value={qrPayload} size={240} />
                </div>
              )}
              <p className="text-[11px] leading-relaxed text-ink-2">
                {role === 'host' ? t('lanSync.copyOffer') : t('lanSync.copyAnswer')}
              </p>
              <textarea
                readOnly
                value={sdpOut}
                rows={4}
                spellCheck={false}
                className="w-full resize-y rounded-xl border border-black/10 bg-surface-hi p-2.5 font-mono text-[10px] leading-relaxed text-ink-2"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                onClick={copyOut}
                className="flex self-start items-center gap-1.5 rounded-full border border-black/10 bg-surface-hi px-4 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent"
              >
                <Copy size={12} />
                {t('lanSync.copy')}
              </button>
            </>
          )}

          {step === 'offer-created' && role === 'host' && (
            <>
              <textarea
                value={sdpIn}
                onChange={(e) => setSdpIn(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder={t('lanSync.pasteHere')}
                className="w-full resize-y rounded-xl border border-black/10 bg-card p-2.5 font-mono text-[10px] leading-relaxed text-ink outline-none focus:border-accent"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void hostAcceptAnswer()}
                  disabled={!sdpIn.trim() || invalid || acceptingAnswer}
                  className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-on-accent transition-transform active:scale-95 disabled:opacity-40"
                >
                  {t('lanSync.connect')}
                </button>
                {canScanQr() && (
                  <button
                    disabled={acceptingAnswer}
                    onClick={() => setScanning(true)}
                    className="flex items-center gap-1.5 rounded-full border border-black/10 bg-surface-hi px-4 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent"
                  >
                    <ScanLine size={12} />
                    {t('lanSync.scanTitle')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {step === 'offer-created' && invalid && <p role="alert" className="text-xs text-ink-2">{t('lanSync.badSdp')}</p>}
      {progress.phase !== 'idle' && progress.phase !== 'error' && (
        <div className="mt-1 rounded-2xl bg-surface-hi/60 px-4 py-3">
          <p role="status" className="text-xs font-medium text-ink">
            {progress.phase === 'connecting' && t(step === 'offer-created' ? 'lanSync.awaitAnswer' : 'lanSync.connecting')}
            {progress.phase === 'handshake' && t('lanSync.connecting')}
            {progress.phase === 'waiting' && t('lanSync.waiting')}
            {progress.phase === 'choose' && t('lanSync.choose')}
            {progress.phase === 'done' && t('lanSync.done')}
            {progress.phase === 'transferring' && t('lanSync.syncing')}
            {peerNameRef.current && <span className="ml-1 text-ink-2">{peerNameRef.current}</span>}
          </p>
          {progress.phase === 'choose' && (
            <div className="mt-2 flex flex-wrap gap-2">
              {(['send', 'receive', 'both'] as const).filter(d => !progress.direction || d === progress.direction).map(d => (
                <button key={d} onClick={() => sessionRef.current?.choose(d)} className="rounded-full bg-accent px-3 py-2 text-xs font-medium text-on-accent">
                  {t(`lanSync.${d}`)}
                </button>
              ))}
            </div>
          )}
          {(progress.phase === 'transferring' || progress.phase === 'done') && (
            <p className="mt-1 text-xs tabular-nums text-ink-2">↑ {progress.sent ?? 0}/{progress.sending ?? 0} · ↓ {progress.transferred}/{progress.total}</p>
          )}
          {total > 0 && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${Math.min(progress.phase === 'done' ? 100 : 99, (count / total) * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {progress.phase === 'error' && (
        <p className="px-0.5 text-[11px] text-[#B0532F]">{t('lanSync.error')}{progress.detail ? `：${progress.detail}` : ''}</p>
      )}

      {step !== 'idle' && (
        <button
          onClick={reset}
          className={cn('self-start px-0.5 pt-1 text-xs font-medium text-ink-2 transition-opacity hover:opacity-70')}
        >
          {t('lanSync.reset')}
        </button>
      )}

      {scanning && <QrScannerDialog onResult={onScanned} onClose={() => setScanning(false)} />}
    </SettingsSection>
  );
}
