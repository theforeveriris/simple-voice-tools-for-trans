/**
 * 声音性别表达参考卡（VFP 风格）
 *
 * 把中位基频与 F2−F1 共鸣间距合成一个 0–100 的连续参考分：
 * 越高越靠近女性化参考，越低越靠近男性化参考，50 附近为中性。
 * 概念取自 inaSpeechSegmenter 的 VFP（Interspeech 2023），但本项目只做
 * 透明的声学近似，不打包其 CNN；卡片文案与文档均明确这一点。
 *
 * 评分实现见 src/lib/voiceExpression.ts（纯函数、可单测）。
 */

import { useMemo } from 'react';
import { Scale } from 'lucide-react';
import { BAND_COLORS } from '@/constants';
import { t, type DictKey } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import {
  computeVoiceExpression,
  type VoiceExpressionFrame,
  type VoiceExpressionZone,
} from '@/lib/voiceExpression';
import type { AnalysisRecord } from '@/types';
import { InfoTip } from '../settings/InfoTip';
import { useStore } from '@/store/useStore';

/** 标记色：中性用中灰（BAND_COLORS.transition 近黑，深色主题下会与卡片融在一起） */
const ZONE_DOT: Record<VoiceExpressionZone, string> = {
  masculine: BAND_COLORS.male,
  neutral: '#8A8794',
  feminine: BAND_COLORS.female,
};

const ZONE_LABEL_KEY: Record<VoiceExpressionZone, DictKey> = {
  masculine: 'analysis.expressionZoneMasculine',
  neutral: 'analysis.expressionZoneNeutral',
  feminine: 'analysis.expressionZoneFeminine',
};

const REFERENCE_ROWS: [VoiceExpressionZone, DictKey][] = [
  ['masculine', 'analysis.expressionMasculineRef'],
  ['neutral', 'analysis.expressionNeutralRef'],
  ['feminine', 'analysis.expressionFeminineRef'],
];

export function VoiceExpressionCard({ record }: { record: AnalysisRecord }) {
  useI18n();
  const goal = useStore((s) => s.settings.userGoal);
  const { stats } = record;
  // 逐帧共振峰（有声帧且 F1/F2 同帧检出）→ 元音归一
  const frames = useMemo(() => {
    const out: VoiceExpressionFrame[] = [];
    const s = record.series;
    const step = s.t.length > 1 ? s.t[1] - s.t[0] : 1 / 30;
    for (let i = 0; i < s.t.length; i++) {
      const f1 = s.f1[i];
      const f2 = s.f2[i];
      if (s.f0[i] == null || f1 == null || f2 == null) continue;
      out.push({ f1, f2, durationSec: step > 0 ? step : 1 / 30 });
    }
    return out;
  }, [record.series]);

  const result = computeVoiceExpression({
    medianF0: stats.medianF0,
    voicedSamples: stats.voicedSamples,
    sampleHz: stats.sampleHz,
    frames,
  });
  if (!result) return null;

  // 训练方向为男性化（FtM）时翻转计分轴：分数越高 = 越接近男性参考。
  // 标尺、子分与提示文案同步翻转，保持「分数高 = 更符合训练方向」的一致读法；
  // 声区徽标仍描述声音本身（男性化参考 / 中性 / 女性化参考），不随方向翻转。
  const mirrored = goal === 'ftm';
  const score = mirrored ? 100 - result.score : result.score;
  const pitchScore = mirrored ? 100 - result.pitchScore : result.pitchScore;
  const resonanceScore = result.resonanceScore == null
    ? null
    : mirrored ? 100 - result.resonanceScore : result.resonanceScore;
  const tipText = [
    t(mirrored ? 'analysis.expressionTipFtm' : 'analysis.expressionTip'),
    t('analysis.expressionNote'),
  ].join('\n\n');

  const zoneLabel = t(ZONE_LABEL_KEY[result.zone]);
  // 短样本保留一位小数，避免 <0.5 秒时显示成「0 秒」
  const voicedLabel = result.voicedSeconds >= 10
    ? result.voicedSeconds.toFixed(0)
    : result.voicedSeconds.toFixed(1);
  const hasNormalized = result.normalizedFrames > 0;
  const resonanceDetail = hasNormalized
    ? t('analysis.expressionNormalizedDetail', { n: result.normalizedFrames })
    : null;

  return (
    <div className="card-surface p-4">
      <div className="mb-2 flex items-center gap-1.5 px-0.5">
        <Scale size={13} className="text-accent" />
        <span className="text-xs font-semibold text-ink">{t('analysis.expressionTitle')}</span>
        <InfoTip
          label=""
          text={tipText}
        />
        <span className="ml-auto rounded-full bg-surface-hi px-2 py-0.5 text-[10px] font-medium text-ink-2">
          {zoneLabel}
        </span>
      </div>

      <div className="flex items-end gap-1.5 px-0.5">
        <span className="text-3xl font-semibold leading-none tabular-nums text-ink">{score}</span>
        <span className="pb-0.5 text-[11px] text-ink-2">/ 100</span>
      </div>

      {/* 双极标尺：默认左男右女，刻度在 33 / 67（与三档边界一致）；
          男性化训练方向时整体镜像（左女右男），让「分数高 = 更男性化」 */}
      <div
        className="mt-3"
        role="img"
        aria-label={`${t('analysis.expressionScore')} ${score}/100 — ${zoneLabel}`}
      >
        <div className="relative h-2.5">
          <div
            className="absolute inset-0 overflow-hidden rounded-full"
            style={{
              background: mirrored
                ? `linear-gradient(90deg, ${BAND_COLORS.female}66 0%, ${BAND_COLORS.transition}33 50%, ${BAND_COLORS.male}66 100%)`
                : `linear-gradient(90deg, ${BAND_COLORS.male}66 0%, ${BAND_COLORS.transition}33 50%, ${BAND_COLORS.female}66 100%)`,
            }}
          >
            <span className="absolute inset-y-0 left-1/3 w-px bg-white/60" />
            <span className="absolute inset-y-0 left-2/3 w-px bg-white/60" />
          </div>
          <span
            className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/80 shadow-sm"
            style={{ left: `${score}%`, background: ZONE_DOT[result.zone] }}
          />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-surface-hi/60 px-3 py-2">
          <p className="text-[10px] text-ink-2">{t('analysis.expressionPitch')}</p>
          <p className="text-sm font-semibold tabular-nums text-ink">{pitchScore}</p>
          <p className="tabular-nums text-[10px] text-ink-2">{Math.round(stats.medianF0)} Hz</p>
        </div>
        <div className="rounded-2xl bg-surface-hi/60 px-3 py-2">
          <p className="text-[10px] text-ink-2">{t('analysis.expressionResonance')}</p>
          <p className="text-sm font-semibold tabular-nums text-ink">{resonanceScore ?? '—'}</p>
          <p className="truncate text-[10px] text-ink-2">
            {resonanceDetail ?? t('analysis.expressionNoResonance')}
          </p>
        </div>
        <div className="rounded-2xl bg-surface-hi/60 px-3 py-2">
          <p className="text-[10px] text-ink-2">{t('analysis.expressionSamples')}</p>
          <p className="text-sm font-semibold tabular-nums text-ink">{voicedLabel} s</p>
          <p className="text-[10px] text-ink-2">{t('analysis.expressionVoiced')}</p>
        </div>
      </div>

      {result.breakdown.length > 0 && record.mode !== 'sustained' && (
        <details className="mt-2 px-0.5">
          <summary className="cursor-pointer text-[10px] text-ink-2">
            {t('analysis.expressionVowelBreakdown')}
          </summary>
          <div className="mt-1 space-y-0.5">
            {result.breakdown.map((b) => (
              <div key={b.code} className="flex items-center gap-1.5 text-[10px] text-ink-2">
                <span className="w-8 shrink-0 font-medium text-ink">{b.code}</span>
                <span className="min-w-0 flex-1 truncate">{b.label}</span>
                <span className="tabular-nums">{b.seconds.toFixed(1)} s</span>
                <span className="tabular-nums">
                  {b.position > 0.15 ? `+${b.position.toFixed(2)}` : b.position.toFixed(2)}
                </span>
              </div>
            ))}
            <p className="pt-0.5 text-[9px] leading-relaxed text-ink-2/70">
              {t('analysis.expressionVowelBreakdownHint')}
            </p>
          </div>
        </details>
      )}

      {result.confidence !== 'high' && (
        <p className="mt-2 px-0.5 text-[10px] leading-relaxed text-[#B0532F]">
          {t('analysis.expressionSampleShort', { n: voicedLabel })}
        </p>
      )}
      {record.mode !== 'reading' && (
        <p className="mt-2 px-0.5 text-[10px] leading-relaxed text-ink-2">
          {t('analysis.expressionModeNote')}
        </p>
      )}

      <div className="mt-3 space-y-1 border-t border-black/[0.04] pt-2.5">
        {REFERENCE_ROWS.map(([zone, key]) => (
          <div key={zone} className="flex items-start gap-2 text-[10px] leading-relaxed text-ink-2">
            <span
              className="mt-[3px] size-1.5 shrink-0 rounded-full"
              style={{ background: ZONE_DOT[zone] }}
            />
            <span>{t(key)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
