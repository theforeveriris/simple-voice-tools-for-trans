/**
 * 录音崩溃恢复提示
 * 启动时扫描 IndexedDB 中未完成的录音草稿：
 *   - 草稿对应的记录已正常落库：静默清理，不打扰用户；
 *   - 记录不存在：弹窗询问「恢复 / 放弃」，恢复后重新分析并走正常落库。
 * 该组件挂在 LockGate 内，应用锁未解锁时不会显示任何草稿信息。
 */

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui';
import { useHistoryStore } from '@/store/useHistoryStore';
import { useStore } from '@/store/useStore';
import { analyzeAudioFile, importErrorKey } from '@/lib/audio/importAudio';
import { RECORDING_MAX_SEC } from '@/lib/audio/recorder';
import {
  clearRecordingDraft,
  clearRecordingDraftByRecord,
  clearRecordingDraftIfSaved,
  claimRecordingDraft,
  draftRecordExists,
  hasRecordingDraft,
  loadRecordingDraft,
  releaseRecordingDraftClaim,
  saveClaimedDraft,
  type DraftClaim,
  type RecordingDraft,
} from '@/lib/audio/recordingDraft';
import { maybeAutoBackup } from '@/lib/backup/local';
import { t } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import type { TestMode } from '@/types';

const MODES: readonly TestMode[] = ['reading', 'sustained', 'glide'];

/** 启动扫描只执行一次（StrictMode 二次挂载不重复读取草稿） */
let startupScan: Promise<RecordingDraft | null> | null = null;

function scanDraft(): Promise<RecordingDraft | null> {
  if (!startupScan) {
    startupScan = (async () => {
      const draft = await loadRecordingDraft();
      if (!draft) {
        // 元数据还在但没有音频块：清理孤儿草稿，避免设置页一直显示「未完成」
        if (await hasRecordingDraft()) await clearRecordingDraft();
        return null;
      }
      if (await draftRecordExists(draft.meta)) {
        await clearRecordingDraft();
        return null;
      }
      // 已被认领（恢复进行中 / 恢复后未清理完）：不再重复提示，
      // 否则用户可能在同一份音频上恢复出多条记录
      if (draft.meta.claim && Date.now() - draft.meta.claim.at < 10 * 60 * 1000) {
        return null;
      }
      return draft;
    })().catch(() => null);
  }
  return startupScan;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtension(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'm4a';
  return 'webm';
}

export function RecordingRecoveryPrompt() {
  useI18n();
  const [draft, setDraft] = useState<RecordingDraft | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void scanDraft().then((found) => {
      if (!cancelled && found) setDraft(found);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!draft) return null;

  const discard = () => {
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    const id = draft?.meta.id;
    setDraft(null);
    startupScan = Promise.resolve(null);
    // 放弃也要释放认领：否则认领标记会留在 meta 里（草稿虽被删掉，
    // 但同一份 meta 仍可能被扫描看到）
    void releaseRecordingDraftClaim(id ?? '');
    void clearRecordingDraft(id);
    toast.success(t('recover.discarded'));
  };

  /**
   * 释放认领：失败也不能影响「恢复失败」的提示。
   *
   * 释放本身会写 IndexedDB，可能失败（配额满 / 事务中止）。
   * 如果让它抛出去，用户就看不到「恢复失败」的提示了——异常会从
   * 点击处理函数里冒出去变成未处理的 rejection，界面看着像什么都没发生。
   * 这里吞掉释放的异常并记日志，让真正的错误提示照常弹出。
   */
  const releaseClaim = async (draftId: string, claimId: string) => {
    try {
      await releaseRecordingDraftClaim(draftId, claimId);
    } catch (err) {
      // 释放失败不影响本次恢复的结论；认领会在 10 分钟后自动过期
      console.error('释放录音草稿认领失败:', err);
    }
  };

  const restore = async () => {
    if (restoring) return;
    setRestoring(true);
    const { meta, audio } = draft;
    // 先认领草稿：analyzeAudioFile 可能耗时数秒，这期间如果应用被关闭 / 刷新，
    // 草稿仍是「未认领」状态，下次启动会再提示一次 —— 恢复两次就会多出
    // 两条几乎一样的记录。
    let claim: DraftClaim | null = null;
    try {
      claim = await claimRecordingDraft(meta.id);
    } catch (err) {
      // 认领写入失败（IndexedDB 错误）：按恢复失败处理。
      // 不能调 releaseRecordingDraftClaim —— 这次根本没拿到认领，
      // 释放会误删另一次恢复持有的认领。
      console.error('认领录音草稿失败:', err);
      setRestoring(false);
      toast.error(t('recover.failed'));
      return;
    }
    if (!claim) {
      setRestoring(false);
      toast.info(t('recover.alreadyClaimed'));
      return;
    }
    try {
      const file = new File([audio], `recovered-${meta.id}.${fileExtension(meta.mimeType)}`, {
        type: meta.mimeType || 'audio/webm',
      });
      const { record, audio: savedAudio } = await analyzeAudioFile(file, {
        targetRange: meta.targetRange,
        saveAudio: useStore.getState().settings.audioSave,
        // 实时录音上限 10 分钟；恢复时不能按外部导入的 5 分钟截断
        maxSec: RECORDING_MAX_SEC,
      });
      // 恢复的记录不是「导入文件」：去掉文件名备注，并还原录音时间与模式
      delete record.note;
      record.createdAt = meta.startedAt;
      if (MODES.includes(meta.mode)) record.mode = meta.mode;
      // 记录 id 由草稿 id 派生（而不是随机 UUID）：
      // 恢复失败后重试时用的是**同一个 id**，addRecord 会覆盖同 id 的记录，
      // 不会多出一条几乎一样的记录——这正是重复记录的一个来源。
      record.id = `rec_${meta.id}`;

      // 存记录 + 写回草稿，整体在「认领仍属于我」的前提下完成。
      //
      // 认领有 10 分钟有效期，而 analyzeAudioFile 要跑几秒——这期间认领
      // 可能过期、被另一次恢复接管。那时我这次恢复就成了过期的持有者：
      // 再存记录会覆盖别人存的，写回草稿会把 id 指向别人的记录。
      // saveClaimedDraft 把「检查认领 → 存 → 写回」包在一个临界区里
      // （有 Web Locks 时用跨标签页锁），认领被接管时直接放弃。
      const saved = await saveClaimedDraft(
        meta.id,
        claim.id,
        record.id,
        record,
        savedAudio ?? null,
      );
      if (!saved) {
        // 认领已经不属于我了（另一次恢复接管了这份草稿），
        // 或者写库失败。两种情况都不该继续——记录可能已经被别人存过了。
        toast.error(t('recover.failed'));
        return;
      }
      // 记录已经在上面的事务里写进 IndexedDB 了，这里只更新内存视图。
      // 计数要手动加：addRecordToMemory 检查的是「IndexedDB 里有没有这条」，
      // 而它刚刚才写进去——查出来永远是「有」，计数就不会涨。
      useHistoryStore.getState().addRecordToMemory(record, { countAsNew: true });
      setDraft(null);
      // 应用锁切换会卸载/重挂本组件；清掉扫描缓存，避免恢复后再次弹出
      startupScan = Promise.resolve(null);
      useStore.getState().setCurrentAnalysis(record);
      if (useStore.getState().settings.autoEnterAnalysis) useStore.getState().setTab('analysis');
      void maybeAutoBackup('record');
      toast.success(t('recover.restored'));
      // 清理放在最后：前面的步骤任何一处抛错，草稿都还在，
      // 用户可以重试——先清理再抛错就再也恢复不了了。
      //
      // 按已知的记录 id 清理（而不是靠草稿里的 recordId 对账）：
      // 「写回 recordId」这一步失败时草稿里没有 recordId，
      // 对账找不到记录，草稿会留在盘上，认领过期后下次启动
      // 又提示恢复同一份音频。
      //
      // requireAudio 跟着「这次到底存没存音频」走：设置里关掉保存音频时
      // 音频本来就不在库里，要求音频存在就永远清不掉草稿——
      // 草稿会一直留着，下次启动又提示恢复同一份音频。
      //
      // 清理失败也不能释放认领：记录已经落库，释放了会让下次启动
      // 又提示恢复同一份音频。认领会在 10 分钟后自动过期。
      try {
        const needAudio = savedAudio != null;
        const cleared = await clearRecordingDraftByRecord(meta.id, record.id, needAudio);
        if (!cleared) await clearRecordingDraftIfSaved(needAudio);
      } catch (err) {
        console.error('清理录音草稿失败:', err);
      }
    } catch (err) {
      // 记录**没有**存下来：释放认领，让用户可以重试
      await releaseClaim(meta.id, claim.id);
      toast.error(err instanceof Error && 'reason' in err ? t(importErrorKey(err)) : t('recover.failed'));
    } finally {
      setRestoring(false);
    }
  };

  const started = new Date(draft.meta.startedAt);
  const date = `${started.getFullYear()}/${started.getMonth() + 1}/${started.getDate()} ${String(
    started.getHours(),
  ).padStart(2, '0')}:${String(started.getMinutes()).padStart(2, '0')}`;

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent className="rounded-3xl border-0 bg-card sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-ink">{t('recover.title')}</DialogTitle>
        </DialogHeader>
        <p className="text-xs leading-relaxed text-ink-2">
          {t('recover.desc', { date, size: formatSize(draft.meta.totalBytes || draft.audio.size) })}
        </p>
        <div className="mt-2 flex gap-2">
          <button
            onClick={discard}
            disabled={restoring}
            className="flex-1 rounded-full bg-surface-hi py-2.5 text-sm font-medium text-ink transition-opacity hover:opacity-80 disabled:opacity-50"
          >
            {confirmDiscard ? t('recover.discardConfirm') : t('recover.discard')}
          </button>
          <button
            onClick={() => void restore()}
            disabled={restoring}
            className="flex-1 rounded-full bg-accent py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {restoring ? t('recover.restoring') : t('recover.restore')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
