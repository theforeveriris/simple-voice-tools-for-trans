import { describe, expect, it } from 'vitest';
import type { AnalysisRecord, VoiceStats } from '@/types';
import { ASSISTANT_DATA_TOOLS, runAssistantDataTool } from './assistantTools';

function stats(overrides: Partial<VoiceStats> = {}): VoiceStats {
  return {
    durationSec: 30,
    sampleHz: 30,
    totalSamples: 900,
    voicedSamples: 700,
    avgF0: 170,
    medianF0: 168,
    minF0: 120,
    maxF0: 220,
    p10F0: 145,
    p90F0: 195,
    stdF0: 18,
    malePct: 10,
    femalePct: 60,
    transitionPct: 30,
    avgF1: 880,
    avgF2: 1980,
    f2f1GapMedianHz: 1100,
    f1Range: [800, 950],
    f2Range: [1800, 2100],
    avgDb: -20,
    peakDb: -8,
    inTargetPct: 72,
    breathiness: 0.32,
    ...overrides,
  };
}

function record(id: string, createdAt: number, mode: AnalysisRecord['mode'], overrides: Partial<VoiceStats> = {}): AnalysisRecord {
  return {
    id,
    createdAt,
    durationSec: 30,
    sampleHz: 30,
    series: { t: [], f0: [], rmsDb: [], f1: [], f2: [] },
    stats: stats(overrides),
    mode,
  };
}

const ctx = {
  records: [
    record('a', Date.UTC(2026, 10, 1, 10), 'reading', { medianF0: 160, inTargetPct: 60 }),
    record('b', Date.UTC(2026, 10, 3, 10), 'sustained', { medianF0: 175, inTargetPct: 80 }),
    record('c', Date.UTC(2026, 10, 5, 10), 'reading', { medianF0: 180, inTargetPct: 85 }),
  ],
  settings: { targetEnabled: true, targetF0Min: 165, targetF0Max: 255 },
};

describe('runAssistantDataTool', () => {
  it('exposes the shared command tools', () => {
    const names = ASSISTANT_DATA_TOOLS.map((t) => t.name);
    expect(names).toContain('get_stats');
    expect(names).toContain('get_context');
  });
  it('queries records by mode and returns newest first', async () => {
    const out = await runAssistantDataTool('query_records', { mode: 'reading' }, ctx);
    expect(out).not.toBeNull();
    expect(out!.summary).toBe('查询记录：2 条');
    expect(out!.recordIds).toEqual(['c', 'a']);
    expect(out!.text).toContain('id=c');
    expect(out!.text).toContain('id=a');
    expect(out!.text).not.toContain('id=b');
  });

  it('limits results and reports the total', async () => {
    const out = await runAssistantDataTool('query_records', { limit: 1 }, ctx);
    expect(out!.text).toContain('共 3 条');
    expect(out!.recordIds).toEqual(['c']);
    expect(out!.text).toContain('还有 2 条未显示');
  });

  it('returns record details and chart kinds', async () => {
    const out = await runAssistantDataTool('get_record', { id: 'b' }, ctx);
    expect(out!.summary).toBe('读取记录：1 条');
    expect(out!.text).toContain('记录 id=b');
    expect(out!.text).toContain('可用图表：pitch / formant / energy / vowel');
  });

  it('compares two records', async () => {
    const out = await runAssistantDataTool('compare_records', { a: 'a', b: 'b' }, ctx);
    expect(out!.summary).toBe('对比记录：2 条');
    expect(out!.text).toContain('F0 中位：160 → 175 Hz（+15）');
    expect(out!.text).toContain('靶标命中率：60 → 80 %（+20）');
    expect(out!.recordIds).toEqual(['a', 'b']);
  });

  it('marks small deltas as measurement noise', async () => {
    const closeCtx = {
      ...ctx,
      records: [
        record('a', Date.UTC(2026, 10, 1, 10), 'reading', { medianF0: 160 }),
        record('b', Date.UTC(2026, 10, 3, 10), 'reading', { medianF0: 166 }),
      ],
    };
    const out = await runAssistantDataTool('compare_records', { a: 'a', b: 'b' }, closeCtx);
    expect(out!.text).toContain('基本持平，在测量波动范围内');
  });

  it('computes trends with code-side stats', async () => {
    const out = await runAssistantDataTool('get_trends', { metric: 'f0', lastN: 2 }, ctx);
    expect(out!.summary).toBe('趋势：F0 中位 · 2 条');
    expect(out!.text).toContain('均值 177.5 Hz');
    expect(out!.text).toContain('记录 id：b, c');

    const previous = await runAssistantDataTool('get_trends', { metric: 'f0', lastN: 2, compare: 'previous' }, ctx);
    expect(previous!.text).toContain('均值相比上一周期 +17.5 Hz');

    const withBaseline = {
      ...ctx,
      settings: { ...ctx.settings, baselineRecordId: 'a' },
    };
    const baseline = await runAssistantDataTool('get_trends', { metric: 'f0', lastN: 2, compare: 'baseline' }, withBaseline);
    expect(baseline!.text).toContain('均值相比基线 +17.5 Hz');
  });

  it('reports invalid trend metrics', async () => {
    const out = await runAssistantDataTool('get_trends', { metric: 'pitch' }, ctx);
    expect(out!.summary).toBe('趋势：参数无效');
    expect(out!.text).toContain('metric 无效');
  });

  it('searches related conversations and returns chat refs', async () => {
    const withChats = {
      ...ctx,
      chats: [
        {
          id: 'c1',
          title: '六周音高计划',
          createdAt: Date.UTC(2026, 10, 1),
          updatedAt: Date.UTC(2026, 10, 1),
          messages: [
            { role: 'user' as const, content: '上次说的音高练习是什么？' },
            { role: 'assistant' as const, content: '从长音开始。' },
          ],
        },
      ],
      currentChatId: 'current',
    };
    const out = await runAssistantDataTool('search_chats', { query: '音高练习' }, withChats);
    expect(out!.summary).toBe('参考对话：1 个');
    expect(out!.text).toContain('六周音高计划');
    expect(out!.chatRefs?.[0]).toMatchObject({ chatId: 'c1', messageIndex: 0 });
  });

  it('handles unknown ids and empty queries', async () => {
    expect((await runAssistantDataTool('get_record', { id: 'missing' }, ctx))!.summary).toBe('读取记录：未找到');
    expect((await runAssistantDataTool('query_records', { from: '2030-01-01' }, ctx))!.summary).toBe('查询记录：0 条');
    expect((await runAssistantDataTool('search_docs', { query: '  ' }, ctx))!.summary).toBe('读取文档：0 篇');
  });

  it('aggregates local stats through get_stats', async () => {
    const out = await runAssistantDataTool('get_stats', { selector: 'all' }, ctx);
    expect(out!.summary).toBe('统计：3 条 · 平均 170 Hz');
    expect(out!.text).toContain('模式：朗读 2 · 长音 1');
    expect(out!.recordIds).toEqual(['a', 'b', 'c']);
  });

  it('excludes duplicate records from trends by default', async () => {
    // b2 与 b 数据完全一致（同一份录音的副本）
    const dupCtx = {
      ...ctx,
      records: [
        ...ctx.records,
        record('b2', Date.UTC(2026, 10, 3, 11), 'sustained', { medianF0: 175, inTargetPct: 80 }),
      ],
    };
    const out = await runAssistantDataTool('get_trends', { metric: 'f0', lastN: 8 }, dupCtx);
    // 重复的那条被排除，样本仍是 3 条
    expect(out!.summary).toBe('趋势：F0 中位 · 3 条');
    expect(out!.text).toContain('已排除 1 条重复记录');
  });

  it('includes duplicate records when the user explicitly asks', async () => {
    const dupCtx = {
      ...ctx,
      records: [
        ...ctx.records,
        record('b2', Date.UTC(2026, 10, 3, 11), 'sustained', { medianF0: 175, inTargetPct: 80 }),
      ],
    };
    const out = await runAssistantDataTool(
      'get_trends',
      { metric: 'f0', lastN: 8, includeDuplicates: true },
      dupCtx,
    );
    // 4 条都算进去了
    expect(out!.summary).toBe('趋势：F0 中位 · 4 条');
    expect(out!.text).toContain('已按用户要求包含全部记录');
  });

  it('excludes duplicate records from stats by default', async () => {
    const dupCtx = {
      ...ctx,
      records: [
        ...ctx.records,
        record('b2', Date.UTC(2026, 10, 3, 11), 'sustained', { medianF0: 175, inTargetPct: 80 }),
      ],
    };
    const out = await runAssistantDataTool('get_stats', { selector: 'all' }, dupCtx);
    expect(out!.summary).toBe('统计：3 条 · 平均 170 Hz');
    expect(out!.text).toContain('已排除 1 条重复记录');
  });

  it('excludes duplicate records from the record list by default', async () => {
    const dupCtx = {
      ...ctx,
      records: [
        ...ctx.records,
        record('b2', Date.UTC(2026, 10, 3, 11), 'sustained', { medianF0: 175, inTargetPct: 80 }),
      ],
    };
    const out = await runAssistantDataTool('query_records', { limit: 10 }, dupCtx);
    expect(out!.summary).toBe('查询记录：3 条');
    expect(out!.text).toContain('另有 1 条重复记录未列出');

    const withDupes = await runAssistantDataTool(
      'query_records',
      { limit: 10, includeDuplicates: true },
      dupCtx,
    );
    expect(withDupes!.summary).toBe('查询记录：4 条');
  });

  it('finds the baseline even when it is a duplicate copy', async () => {
    // b2 与 b 数据一致 → b2 是副本；基线钉在 b2 上
    const dupCtx = {
      ...ctx,
      records: [
        ...ctx.records,
        record('b2', Date.UTC(2026, 10, 3, 11), 'sustained', { medianF0: 175, inTargetPct: 80 }),
      ],
      settings: { ...ctx.settings, baselineRecordId: 'b2' },
    };
    // 只选 baseline：不能因为副本被排除就返回空
    const out = await runAssistantDataTool('get_stats', { selector: 'baseline' }, dupCtx);
    expect(out!.summary).not.toBe('统计：0 条');
    expect(out!.recordIds).toEqual(['b']);
  });

  it('keeps the in-range copy when the kept record is out of range', async () => {
    // keeper 在 1 月，副本在 11 月：查 11 月时不能因为换成 keeper 就丢掉这条
    const dupCtx = {
      ...ctx,
      records: [
        record('old', Date.UTC(2026, 0, 1, 10), 'reading', { medianF0: 175, inTargetPct: 80 }),
        record('new', Date.UTC(2026, 10, 3, 11), 'reading', { medianF0: 175, inTargetPct: 80 }),
        record('x', Date.UTC(2026, 10, 5, 10), 'reading', { medianF0: 200, inTargetPct: 90 }),
      ],
    };
    const out = await runAssistantDataTool(
      'get_trends',
      { metric: 'f0', from: '2026-11-01', to: '2026-11-30' },
      dupCtx,
    );
    // 范围内的两条都在（old 换成 new 之后 old 本来也不在范围内）
    expect(out!.summary).toBe('趋势：F0 中位 · 2 条');
  });

  it('keeps an out-of-range baseline available for comparison', async () => {
    // 基线是 10 月录的，这次查的是 11 月：基线不在范围内，
    // 但对比仍然要有意义（基线是钉死的那一条）
    const baselineCtx = {
      ...ctx,
      records: [
        record('base', Date.UTC(2026, 9, 1, 10), 'reading', { medianF0: 150 }),
        record('nov', Date.UTC(2026, 10, 5, 10), 'reading', { medianF0: 200 }),
      ],
      settings: { ...ctx.settings, baselineRecordId: 'base' },
    };
    const out = await runAssistantDataTool(
      'get_trends',
      { metric: 'f0', from: '2026-11-01', to: '2026-11-30', compare: 'baseline' },
      baselineCtx,
    );
    // 样本里只有 11 月那一条（基线不进样本）
    expect(out!.summary).toBe('趋势：F0 中位 · 1 条');
    // 但基线对比有结果（均值 200 − 基线 150 = +50）
    expect(out!.text).toContain('均值相比基线 +50.0 Hz');
  });

  it('legacy records without a mode count as reading in the duplicate count', async () => {
    // 旧记录没有 mode 字段：统计的模式过滤按 reading 处理，
    // 重复计数也必须用同一口径，否则会数到不属于本次查询的记录
    const legacy = record('legacy', Date.UTC(2026, 10, 2, 10), undefined, { medianF0: 175 });
    const dupCtx = {
      ...ctx,
      records: [...ctx.records, legacy, record('legacy2', Date.UTC(2026, 10, 2, 11), undefined, { medianF0: 175 })],
    };
    const out = await runAssistantDataTool('query_records', { limit: 10, mode: 'reading' }, dupCtx);
    // 旧记录（按 reading）与它的副本都在 reading 范围内 → 数到 1 条
    expect(out!.text).toContain('另有 1 条重复记录未列出');
  });

  it('reads pinned and page context through get_context', async () => {
    const out = await runAssistantDataTool('get_context', {}, {
      ...ctx,
      pinnedRecordIds: ['a', 'b'],
      currentPage: { tab: 'analysis', recordId: 'a' },
      chatTitle: '训练复盘',
      messageCount: 5,
      privacy: 'normal',
      settings: { ...ctx.settings, baselineRecordId: 'c' },
    });
    expect(out!.text).toContain('对话：训练复盘');
    expect(out!.text).toContain('已引用 2 条记录');
    expect(out!.text).toContain('当前页面：analysis');
    expect(out!.recordIds).toEqual(['a', 'b', 'a', 'c']);
  });

  it('returns null for unknown tools', async () => {
    expect(await runAssistantDataTool('drop_database', {}, ctx)).toBeNull();
  });
});
