import { describe, it, expect, vi } from 'vitest';
import { llmChatStreamMessages } from './llmClient';
import { parseLlmAdviceResult, buildSystemPrompt, extractDataLines, cachedLlmAdvice, normalizeStopReason } from './llm';
import { loadLlmResult } from './llmResultStore';

const BASE = '内置分析标准 ## Analysis standard';

it('发送历史消息时只保留协议字段，不向 Groq 发送本地附件或上下文', async () => {
  const turns = [
    { role: 'user' as const, content: 'clip analysis', attachments: [{ id: 'local' }] },
    { role: 'assistant' as const, content: 'plan', context: { private: true } },
  ];
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })),
  );
  try {
    await llmChatStreamMessages({ baseUrl: 'https://example.test', apiKey: 'test', modelId: 'test' }, turns, { system: 'coach' });
    expect(JSON.parse(String(request.mock.calls[0][1]?.body)).messages).toEqual([
      { role: 'system', content: 'coach' },
      { role: 'user', content: 'clip analysis' },
      { role: 'assistant', content: 'plan' },
    ]);
  } finally {
    request.mockRestore();
  }
});

describe('buildSystemPrompt', () => {
  it('无定制时返回内置标准', () => {
    const p = buildSystemPrompt(BASE);
    expect(p).toBe(BASE);
  });

  it('补充规则追加在标准之后，空行被过滤', () => {
    const p = buildSystemPrompt(BASE, { extraRules: ['  优先评估共鸣  ', '', '   '] });
    expect(p).toContain('## Analysis standard');
    expect(p).toContain('## User rules (follow these too; on conflict they win)');
    expect(p).toContain('1. 优先评估共鸣');
  });

  it('覆写时完全使用覆写内容（规则不再拼接）', () => {
    const p = buildSystemPrompt(BASE, { extraRules: ['规则A'], promptOverride: '完全自定义的提示词' });
    expect(p).toBe('完全自定义的提示词');
  });

  it('显式训练方向 / 年龄段插入「User profile」段，且在补充规则之前', () => {
    const p = buildSystemPrompt(BASE, { goal: 'mtf', ageGroup: 'adolescent', extraRules: ['规则A'] });
    expect(p).toContain('## User profile (explicit, do NOT re-derive from data)');
    expect(p).toContain('Training goal: feminization');
    expect(p).toContain('adolescent');
    const profileIdx = p.indexOf('## User profile');
    const rulesIdx = p.indexOf('## User rules');
    expect(profileIdx).toBeGreaterThan(0);
    expect(rulesIdx).toBeGreaterThan(profileIdx);
  });
});


describe('parseLlmAdviceResult', () => {
  it('解析结构化 JSON（summary + assessments + advice）', () => {
    const content = JSON.stringify({
      summary: '整体平稳，音高接近目标区。',
      assessments: [
        { aspect: '音高', status: 'good', comment: '中位数 180 Hz 落在目标区间内' },
        { aspect: '嗓音质量', status: 'attention', comment: 'Jitter 1.4% 高于 1% 参考上限' },
      ],
      advice: ['降低靶标 5 Hz 练稳', '注意用声休息'],
    });
    const r = parseLlmAdviceResult(content);
    expect(r.summary).toContain('整体平稳');
    expect(r.assessments).toHaveLength(2);
    expect(r.assessments[0]).toEqual({
      aspect: '音高', status: 'good', comment: '中位数 180 Hz 落在目标区间内',
    });
    expect(r.assessments[1].status).toBe('attention');
    expect(r.advice).toHaveLength(2);
  });

  it('剥掉 markdown 代码围栏后仍可解析', () => {
    const content = '```json\n{"summary":"s","assessments":[],"advice":["a1","a2"]}\n```';
    const r = parseLlmAdviceResult(content);
    expect(r.summary).toBe('s');
    expect(r.advice).toEqual(['a1', 'a2']);
  });

  it('非法 status 归为 fair，缺字段与多余条目被过滤/截断', () => {
    const content = JSON.stringify({
      summary: 's',
      assessments: [
        { aspect: 'A', status: 'excellent', comment: 'c1' },
        { aspect: 'B', comment: 'no status' },
        { aspect: 'C', status: 'good' },
        'garbage',
      ],
      advice: ['x'],
    });
    const r = parseLlmAdviceResult(content);
    expect(r.assessments[0].status).toBe('fair');
    expect(r.assessments[1].status).toBe('fair');
    expect(r.assessments).toHaveLength(2);
  });

  it('兼容仅有 advice 数组的旧格式', () => {
    const r = parseLlmAdviceResult('{"advice":["只有建议"]}');
    expect(r.summary).toBeNull();
    expect(r.assessments).toHaveLength(0);
    expect(r.advice).toEqual(['只有建议']);
  });

  it('非 JSON 文本按行拆分兜底（去掉行首序号/符号）', () => {
    const r = parseLlmAdviceResult('1. 第一条建议\n- 第二条建议\n\n第三条建议');
    expect(r.summary).toBeNull();
    expect(r.assessments).toHaveLength(0);
    expect(r.advice).toEqual(['第一条建议', '第二条建议', '第三条建议']);
  });

  it('完全无有效内容时抛错', () => {
    expect(() => parseLlmAdviceResult('   ')).toThrow();
    expect(() => parseLlmAdviceResult('{"unrelated": 1}')).toThrow();
  });
});


describe('extractDataLines', () => {
  it('提取完整的 data 行，忽略注释与空行', () => {
    const r = extractDataLines('data: {"a":1}\n\n: keep-alive\ndata: {"b":2}\n');
    expect(r.payloads).toEqual(['{"a":1}', '{"b":2}']);
    expect(r.rest).toBe('');
  });

  it('末尾半行留在 rest，与下一块拼接后可提取', () => {
    const first = extractDataLines('data: {"a":');
    expect(first.payloads).toEqual([]);
    expect(first.rest).toBe('data: {"a":');
    const joined = extractDataLines(`${first.rest}1}\ndata: [DONE]\n`);
    expect(joined.payloads).toEqual(['{"a":1}', '[DONE]']);
  });

  it('容忍 CRLF 与裸 CR 行分隔', () => {
    expect(extractDataLines('data: a\r\ndata: b\r').payloads).toEqual(['a', 'b']);
  });

  it('无换行的纯半行全部留在 rest', () => {
    const r = extractDataLines('data: {"x"');
    expect(r.payloads).toEqual([]);
    expect(r.rest).toBe('data: {"x"');
  });
});


describe('normalizeStopReason', () => {
  it('OpenAI 的 length 归为截断', () => {
    expect(normalizeStopReason('length')).toBe('length');
  });

  it('Anthropic 的 max_tokens 归为截断', () => {
    expect(normalizeStopReason('max_tokens')).toBe('length');
  });

  it('正常结束归为 stop', () => {
    expect(normalizeStopReason('stop')).toBe('stop');
    expect(normalizeStopReason('end_turn')).toBe('stop');
    expect(normalizeStopReason('stop_sequence')).toBe('stop');
  });

  it('缺失或未知值不误判为截断', () => {
    expect(normalizeStopReason(undefined)).toBe('stop');
    expect(normalizeStopReason(null)).toBe('stop');
    expect(normalizeStopReason('')).toBe('stop');
    expect(normalizeStopReason('content_filter')).toBe('other');
  });
});

describe('cachedLlmAdvice（内存 + 持久化二级缓存）', () => {
  it('同键只调用一次，命中返回同一结果', async () => {
    let calls = 0;
    const run = async () => {
      calls++;
      return { summary: 's1', assessments: [], advice: [] };
    };
    const [a, b] = await Promise.all([
      cachedLlmAdvice('cache-test-1', run),
      cachedLlmAdvice('cache-test-1', run),
    ]);
    expect(calls).toBe(1);
    expect(a.summary).toBe('s1');
    expect(b.summary).toBe('s1');
  });

  it('成功结果进入持久化存储（单测环境退化为内存），可跨“会话”命中', async () => {
    await cachedLlmAdvice('cache-test-2', async () => ({ summary: 's2', assessments: [], advice: [] }));
    const stored = await loadLlmResult('cache-test-2');
    expect(stored?.summary).toBe('s2');
  });

  it('失败不缓存：同键重试会再次调用', async () => {
    let calls = 0;
    const failing = async () => {
      calls++;
      throw new Error('boom');
    };
    await expect(cachedLlmAdvice('cache-test-3', failing)).rejects.toThrow('boom');
    await expect(cachedLlmAdvice('cache-test-3', failing)).rejects.toThrow('boom');
    expect(calls).toBe(2);
  });
});
