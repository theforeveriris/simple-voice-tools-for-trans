/**
 * 第二 PIN（duress / decoy）解锁后的独立界面。
 *
 * 刻意不挂载主应用的任何页面或 store：这里没有真实记录、设置、AI Key 或音频，
 * 只有一份内存里的演示数据。它属于界面层安全模式，不是加密；
 * 真实数据仍在 IndexedDB 里，拿得到设备与开发者工具的人仍可能提取。
 *
 * 外观由「设置 → 安全 → 伪装空间」配置（模板 / 应用名 / 副标题 / 示例条目），
 * 只随安全配置存本机，不参与导出、云备份与局域网同步。
 * 模板：语音练习 / 备忘录 / 待办 / 记账——所有行文与数字都是本地演示数据。
 */

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Check, LockKeyhole, Mic, Square } from 'lucide-react';
import { t } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import { useSecurity } from '@/lib/security/hook';
import {
  DEFAULT_DECOY_LOOK,
  buildDecoyDocument,
  decoyDefaultSubtitle,
  decoyDefaultTitle,
  decoyFakeDate,
  decoyFeed,
  decoyLedgerAmount,
  decoyThemeVars,
  formatDecoyMoney,
  hasDecoyCode,
} from '@/lib/security/decoy';
import { lockNowSafely } from '@/lib/security/manualLock';
import { readDecoySession, saveDecoyDone, saveDecoyRecords } from '@/lib/security/decoySession';
import { createDemoRecord } from '@/lib/audio/demo';
import type { AnalysisRecord } from '@/types';
import { cn } from '@/lib/utils';

function formatClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * 长按 1.2 秒触发（隐藏锁定按钮时的退出方式）。
 * 位移超过 12px 视为滑动/滚动，取消触发。
 */
function useLongPress(onTrigger: () => void, ms = 1200) {
  const timer = useRef<number | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const clear = () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };
  useEffect(() => clear, []);
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      origin.current = { x: e.clientX, y: e.clientY };
      clear();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        onTrigger();
      }, ms);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (timer.current == null) return;
      if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 12) clear();
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (e: ReactMouseEvent) => e.preventDefault(),
  };
}

/* ------------------------------ 语音练习模板 ------------------------------ */

function VoiceBody({
  tab,
  onTab,
  records,
  recording,
  seconds,
  onToggle,
}: {
  tab: 'test' | 'history';
  onTab: (tab: 'test' | 'history') => void;
  records: AnalysisRecord[];
  recording: boolean;
  seconds: number;
  onToggle: () => void;
}) {
  return (
    <>
      <div className="flex gap-1.5">
        {(['test', 'history'] as const).map((item) => (
          <button
            key={item}
            onClick={() => onTab(item)}
            className={cn(
              'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
              tab === item ? 'bg-accent text-on-accent' : 'bg-card text-ink-2',
            )}
          >
            {t(item === 'test' ? 'nav.test' : 'nav.history')}
          </button>
        ))}
      </div>

      {tab === 'test' ? (
        <div className="card-surface flex flex-col items-center gap-4 px-5 py-8 text-center">
          {records.length === 0 ? (
            <>
              <p className="text-sm font-semibold text-ink">{t('history.emptyTitle')}</p>
              <p className="max-w-xs text-xs leading-relaxed text-ink-2">{t('decoy.emptyHint')}</p>
            </>
          ) : (
            <p className="text-sm font-semibold text-ink">{t('decoy.readyTitle')}</p>
          )}
          <button
            onClick={onToggle}
            aria-label={t(recording ? 'nav.recordStopAria' : 'nav.recordStartAria')}
            className="relative grid size-24 place-items-center rounded-full bg-accent text-on-accent shadow-[0_12px_34px_rgba(28,25,45,0.18)] transition-transform active:scale-95"
          >
            {recording ? <Square size={26} fill="currentColor" /> : <Mic size={30} />}
          </button>
          <p className="text-xs tabular-nums text-ink-2">
            {recording ? t('assistant.voiceRecording', { time: formatClock(seconds) }) : t('decoy.startHint')}
          </p>
        </div>
      ) : records.length === 0 ? (
        <div className="card-surface flex flex-col items-center gap-2 px-5 py-10 text-center">
          <p className="text-sm font-semibold text-ink">{t('history.emptyTitle')}</p>
          <p className="max-w-xs text-xs leading-relaxed text-ink-2">{t('decoy.emptyHint')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {records.map((record) => (
            <div key={record.id} className="card-surface flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-ink">
                  {new Date(record.createdAt).toLocaleString(undefined, {
                    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                  })}
                </p>
                <p className="text-[11px] text-ink-2">
                  {t('mode.reading')} · {record.durationSec.toFixed(1)} s
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold tabular-nums text-ink">
                  {record.stats.avgF0 != null ? `${Math.round(record.stats.avgF0)} Hz` : '—'}
                </p>
                <p className="text-[10px] text-ink-2">{t('analysis.avgF0')}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/* ------------------------------- 备忘录模板 ------------------------------- */

function NotesBody({ items }: { items: string[] }) {
  return (
    <div className="flex flex-col gap-2">
      {items.map((text, index) => (
        <div key={`${index}-${text}`} className="card-surface p-4">
          <p className="text-sm font-medium text-ink">{text}</p>
          <p className="mt-1 text-[11px] tabular-nums text-ink-2">{decoyFakeDate(index)}</p>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- 待办模板 -------------------------------- */

function TasksBody({
  items,
  done,
  onToggle,
}: {
  items: string[];
  done: ReadonlySet<number>;
  onToggle: (index: number) => void;
}) {
  return (
    <div className="card-surface px-4">
      {items.map((text, index) => {
        const checked = done.has(index);
        return (
          <button
            key={`${index}-${text}`}
            type="button"
            onClick={() => onToggle(index)}
            aria-pressed={checked}
            className="flex w-full items-center gap-3 border-t border-black/[0.04] py-3 text-left first:border-t-0"
          >
            <span
              className={cn(
                'grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors',
                checked ? 'border-accent bg-accent' : 'border-black/20',
              )}
            >
              {checked && <Check size={12} strokeWidth={3} className="text-on-accent" />}
            </span>
            <span className={cn('text-sm', checked ? 'text-ink-2 line-through' : 'text-ink')}>
              {text}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------- 记账模板 -------------------------------- */

function LedgerBody({ items }: { items: string[] }) {
  const rows = items.map((text, index) => ({ text, amount: decoyLedgerAmount(text, index) }));
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="card-surface p-4">
        <p className="text-[11px] text-ink-2">{t('decoy.ledgerTotal')}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{formatDecoyMoney(total)}</p>
      </div>
      <div className="card-surface px-4">
        {rows.map(({ text, amount }, index) => (
          <div
            key={`${index}-${text}`}
            className="flex items-center justify-between gap-3 border-t border-black/[0.04] py-3 first:border-t-0"
          >
            <span className="truncate text-sm text-ink">{text}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">
              {formatDecoyMoney(amount)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------- 主界面 --------------------------------- */

export function DecoyApp() {
  useI18n();
  const security = useSecurity();
  const look = security.decoyLook ?? DEFAULT_DECOY_LOOK;
  const customReady = look.template === 'custom' && hasDecoyCode(look.code);
  // 自定义模板但还没写代码：回退到默认的语音练习界面
  const template = look.template === 'custom' && !customReady ? 'voice' : look.template;
  const title = look.title || decoyDefaultTitle(template);
  const subtitle = look.subtitle || decoyDefaultSubtitle(template);
  // 列表模板：未自定义条目时用默认池补足 26 条（跨月伪日期），更像「用过的 app」
  const items = decoyFeed(template === 'custom' ? 'voice' : template, look.items);

  // 语音模板的演示状态（内存；会话内跨锁定保留，真实解锁 / 刷新即清）
  const [tab, setTab] = useState<'test' | 'history'>('test');
  const [records, setRecords] = useState<AnalysisRecord[]>(
    () => [...readDecoySession().records],
  );
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  // 待办模板的勾选：会话内有留存则沿用，否则按模板默认的确定性初始值
  const [done, setDone] = useState<Set<number>>(() => {
    const saved = readDecoySession().done;
    if (saved) return new Set(saved);
    return new Set(items.map((_, index) => index).filter((index) => index % 4 === 2));
  });

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const toggleDone = (index: number) => {
    const next = new Set(done);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setDone(next);
    saveDecoyDone(next);
  };

  const toggleRecording = () => {
    if (!recording) {
      setSeconds(0);
      setRecording(true);
      return;
    }
    setRecording(false);
    const record = createDemoRecord();
    record.id = crypto.randomUUID?.() ?? `demo-${Date.now()}`;
    record.createdAt = Date.now();
    const next = [record, ...records];
    setRecords(next);
    saveDecoyRecords(next);
    setTab('history');
  };

  const lock = () => {
    // 诱饵录音只存在于内存，锁定前停掉，避免 lockNowSafely 把它当作真实录音落库
    if (recording) setRecording(false);
    void lockNowSafely();
  };

  // 隐藏按钮时的退出方式：长按标题（自定义代码：长按右上角）
  const longPress = useLongPress(lock);

  if (customReady) {
    // 自定义代码：独立沙箱 iframe（无 same-origin，拿不到应用存储与 DOM），
    // CSP 断网；逃生锁由应用本体渲染，不可被用户代码移除。
    return (
      <div className="fixed inset-0 bg-surface">
        <iframe
          title={t('security.decoyTemplateCustom')}
          sandbox="allow-scripts"
          // 权限策略：显式禁用摄像头 / 麦克风 / 定位 / 屏幕捕获 / 剪贴板写入
          allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-write 'none'"
          referrerPolicy="no-referrer"
          srcDoc={buildDecoyDocument(look.code, decoyThemeVars())}
          className="absolute inset-0 h-full w-full border-0 bg-surface"
        />
        {look.hideLock ? (
          <div
            {...longPress}
            role="button"
            tabIndex={-1}
            aria-label={t('decoy.lock')}
            className="fixed right-0 top-0 z-10 size-16 select-none"
          />
        ) : (
          <button
            onClick={lock}
            aria-label={t('decoy.lock')}
            className="fixed right-4 top-[max(env(safe-area-inset-top),1rem)] z-10 grid size-10 place-items-center rounded-full bg-card/95 text-ink-2 shadow-[0_2px_14px_rgba(28,25,45,0.14)] backdrop-blur transition-transform active:scale-90"
          >
            <LockKeyhole size={17} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-surface text-ink">
      <div className="mx-auto flex w-full max-w-lg flex-col gap-5 px-5 pt-8 pb-10">
        <header className="flex items-center justify-between gap-3">
          <div className={cn('min-w-0', look.hideLock && 'select-none')} {...(look.hideLock ? longPress : {})}>
            <p className="truncate text-base font-semibold">{title}</p>
            <p className="truncate text-[11px] text-ink-2">{subtitle}</p>
          </div>
          {!look.hideLock && (
            <button
              onClick={lock}
              aria-label={t('decoy.lock')}
              className="grid size-10 shrink-0 place-items-center rounded-full bg-card text-ink-2 shadow-[0_2px_14px_rgba(28,25,45,0.05)] transition-transform active:scale-90"
            >
              <LockKeyhole size={17} />
            </button>
          )}
        </header>

        {template === 'voice' && (
          <VoiceBody
            tab={tab}
            onTab={setTab}
            records={records}
            recording={recording}
            seconds={seconds}
            onToggle={toggleRecording}
          />
        )}
        {template === 'notes' && <NotesBody items={items} />}
        {template === 'tasks' && (
          <TasksBody
            items={items}
            done={done}
            onToggle={toggleDone}
          />
        )}
        {template === 'ledger' && <LedgerBody items={items} />}

        <p className="mt-auto text-center text-[10px] leading-relaxed text-ink-2/70">
          {template === 'voice' ? t('decoy.aboutText') : t('decoy.footerLocal')}
        </p>
      </div>
    </div>
  );
}
