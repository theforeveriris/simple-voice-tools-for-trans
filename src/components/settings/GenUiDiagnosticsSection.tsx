/**
 * AI 交互组件的本机诊断（设置 → 大模型）
 *
 * 只读本机 IndexedDB 的统计：渲染数、失败数、平均体积、主题重建次数。
 * 不联网、不上报、不进设置导出；可一键清空。
 */
import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { toast } from 'sonner';
import {
  averageChars,
  failureRate,
  readGenUiDiagnostics,
  type GenUiDiagnostics,
} from '@/lib/assistantGenuiDiagnostics';
import { idbDeleteKV } from '@/lib/storage/idb';
import { t } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import { SettingsSection, SettingRow } from './rows';
import { InfoTip } from './InfoTip';

export function GenUiDiagnosticsSection() {
  useI18n();
  const [stats, setStats] = useState<GenUiDiagnostics | null>(null);

  useEffect(() => {
    let alive = true;
    void readGenUiDiagnostics().then((s) => {
      if (alive) setStats(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const rendered = stats?.rendered ?? 0;
  const failed = stats?.failed ?? 0;
  const rate = stats ? failureRate(stats) : 0;

  return (
    <SettingsSection icon={Activity} title={t('settings.llmGenuiStats')}>
      <SettingRow
        label={<InfoTip label={t('settings.llmGenuiStats')} text={t('settings.llmGenuiStatsDesc')} />}
        desc={t('settings.llmGenuiStatsSummary', {
          n: rendered,
          f: failed,
          pct: Math.round(rate * 100),
          avg: stats ? averageChars(stats) : 0,
        })}
      >
        <button
          type="button"
          onClick={() => {
            void clearGenUiDiagnostics();
            setStats(null);
            toast.success(t('toast.llmGenuiStatsCleared'));
          }}
          className="shrink-0 rounded-full px-2 py-1.5 text-[11px] font-medium text-ink-2 transition-colors hover:text-accent"
        >
          {t('common.reset')}
        </button>
      </SettingRow>
    </SettingsSection>
  );
}

/** 清空诊断统计 */
async function clearGenUiDiagnostics(): Promise<void> {
  await idbDeleteKV('assistant:genui:diagnostics');
}
