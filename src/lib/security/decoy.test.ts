import { describe, expect, it, beforeEach } from 'vitest';
import {
  DECOY_CODE_SAMPLE,
  MAX_DECOY_CODE,
  MAX_DECOY_ITEMS,
  MAX_DECOY_ITEM_CHARS,
  buildDecoyDocument,
  decoyDefaultItems,
  decoyFeed,
  decoyLedgerAmount,
  hasDecoyCode,
  normalizeDecoyLook,
  stableHash,
} from './decoy';
import {
  readDecoySession,
  resetDecoySession,
  saveDecoyDone,
  saveDecoyRecords,
} from './decoySession';

describe('normalizeDecoyLook', () => {
  it('非对象返回 null（按未配置处理）', () => {
    expect(normalizeDecoyLook(null)).toBeNull();
    expect(normalizeDecoyLook(undefined)).toBeNull();
    expect(normalizeDecoyLook('x')).toBeNull();
  });

  it('未知模板回退 voice，文本裁剪、条目去空并过滤非字符串', () => {
    const look = normalizeDecoyLook({
      template: 'hack',
      title: `  ${'x'.repeat(80)}  `,
      subtitle: 'y'.repeat(80),
      items: ['  a  ', '', 42, 'b'],
    });
    expect(look?.template).toBe('voice');
    expect(look?.title.length).toBe(40);
    expect(look?.subtitle.length).toBe(60);
    expect(look?.items).toEqual(['a', 'b']);
  });

  it('条目限制数量与单条长度', () => {
    const look = normalizeDecoyLook({
      template: 'notes',
      items: Array.from({ length: 20 }, (_, i) => `item-${i}-${'z'.repeat(100)}`),
    });
    expect(look?.items.length).toBe(MAX_DECOY_ITEMS);
    expect(look?.items.every((item) => item.length === MAX_DECOY_ITEM_CHARS)).toBe(true);
  });

  it('保留合法模板与自定义文案', () => {
    const look = normalizeDecoyLook({
      template: 'ledger',
      title: '账本',
      subtitle: '本月',
      items: ['咖啡'],
    });
    expect(look).toEqual({
      template: 'ledger',
      title: '账本',
      subtitle: '本月',
      items: ['咖啡'],
      code: { html: '', css: '', js: '' },
      hideLock: false,
    });
  });

  it('hideLock 仅在显式 true 时开启', () => {
    expect(normalizeDecoyLook({ template: 'notes' })?.hideLock).toBe(false);
    expect(normalizeDecoyLook({ template: 'notes', hideLock: 'yes' })?.hideLock).toBe(false);
    expect(normalizeDecoyLook({ template: 'notes', hideLock: true })?.hideLock).toBe(true);
  });

  it('自定义代码按上限截断且不 trim', () => {
    const look = normalizeDecoyLook({
      template: 'custom',
      code: {
        html: `  ${'h'.repeat(MAX_DECOY_CODE.html + 10)}`,
        css: 'c'.repeat(MAX_DECOY_CODE.css + 10),
        js: 'j'.repeat(MAX_DECOY_CODE.js + 10),
      },
    });
    expect(look?.template).toBe('custom');
    expect(look?.code.html.length).toBe(MAX_DECOY_CODE.html);
    expect(look?.code.html.startsWith('  h')).toBe(true);
    expect(look?.code.css.length).toBe(MAX_DECOY_CODE.css);
    expect(look?.code.js.length).toBe(MAX_DECOY_CODE.js);
  });
});

describe('buildDecoyDocument', () => {
  it('包含断网 CSP 与用户内容', () => {
    const doc = buildDecoyDocument({ html: '<h1>Hi</h1>', css: 'body{color:red}', js: 'console.log(1)' });
    expect(doc).toContain('Content-Security-Policy');
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain("form-action 'none'");
    expect(doc).toContain('<h1>Hi</h1>');
    expect(doc).toContain('body{color:red}');
    expect(doc).toContain('console.log(1)');
  });

  it('转义 </script> 与 </style>，避免提前闭合标签', () => {
    const doc = buildDecoyDocument({
      html: '',
      css: 'x</style><b>leak</b>',
      js: 'const s = "</script><b>leak</b>";',
    });
    // 用户内容里的闭合标签被转义，不会再出现第二个真实的 </script> / </style>
    expect(doc.split('</script>').length - 1).toBe(1);
    expect(doc.split('</style>').length - 1).toBe(1);
  });

  it('注入主题变量（自定义页可跟随深浅色）', () => {
    const doc = buildDecoyDocument(
      { html: '', css: '', js: '' },
      '--c-surface-rgb: 250 247 242; --c-ink-rgb: 44 39 55;',
    );
    expect(doc).toContain('--c-surface-rgb: 250 247 242');
    expect(doc).toContain('--c-ink-rgb: 44 39 55');
  });

  it('示例代码三段都非空且不含外链', () => {
    expect(DECOY_CODE_SAMPLE.html.length).toBeGreaterThan(0);
    expect(DECOY_CODE_SAMPLE.css.length).toBeGreaterThan(0);
    expect(DECOY_CODE_SAMPLE.js.length).toBeGreaterThan(0);
    const all = DECOY_CODE_SAMPLE.html + DECOY_CODE_SAMPLE.css + DECOY_CODE_SAMPLE.js;
    expect(all).not.toMatch(/https?:\/\//);
  });
});

describe('hasDecoyCode', () => {
  it('全空才算没有代码（含仅空白）', () => {
    expect(hasDecoyCode({ html: '', css: '', js: '' })).toBe(false);
    expect(hasDecoyCode({ html: '   ', css: '\n', js: '\t' })).toBe(false);
    expect(hasDecoyCode({ html: '<p>x</p>', css: '', js: '' })).toBe(true);
    expect(hasDecoyCode({ html: '', css: '', js: '1' })).toBe(true);
  });
});

describe('decoySession', () => {
  beforeEach(() => resetDecoySession());

  it('默认空态', () => {
    const session = readDecoySession();
    expect(session.done).toBeNull();
    expect(session.records).toEqual([]);
  });

  it('读写勾选与演示录音，重置后清空', () => {
    saveDecoyDone(new Set([1, 3]));
    saveDecoyRecords([{ id: 'demo-1' } as never]);
    expect(readDecoySession().done).toEqual([1, 3]);
    expect(readDecoySession().records).toHaveLength(1);
    resetDecoySession();
    expect(readDecoySession().done).toBeNull();
    expect(readDecoySession().records).toEqual([]);
  });
});

describe('decoy 伪数据', () => {
  it('stableHash 对同一文本稳定', () => {
    expect(stableHash('咖啡')).toBe(stableHash('咖啡'));
    expect(stableHash('咖啡')).not.toBe(stableHash('地铁'));
  });

  it('伪金额落在合理区间且按文本稳定', () => {
    for (const text of ['早餐', '地铁', '超市', 'coffee', '']) {
      const amount = decoyLedgerAmount(text);
      expect(amount).toBeGreaterThanOrEqual(8);
      expect(amount).toBeLessThan(300);
      expect(decoyLedgerAmount(text)).toBe(amount);
    }
  });

  it('模板默认条目非空（依赖 zh-CN 词典）', () => {
    expect(decoyDefaultItems('notes').length).toBeGreaterThan(0);
    expect(decoyDefaultItems('tasks').length).toBeGreaterThan(0);
    expect(decoyDefaultItems('ledger').length).toBeGreaterThan(0);
    expect(decoyDefaultItems('voice')).toEqual([]);
  });

  it('decoyFeed：自定义条目原样返回，未自定义时用默认池补足 26 条', () => {
    expect(decoyFeed('notes', ['a', 'b'])).toEqual(['a', 'b']);
    const feed = decoyFeed('notes', []);
    expect(feed.length).toBe(26);
    expect(new Set(feed).size).toBe(decoyDefaultItems('notes').length);
    expect(decoyFeed('voice', [])).toEqual([]);
  });

  it('同一文本不同序号的伪金额不同（同店多次消费看起来自然）', () => {
    expect(decoyLedgerAmount('咖啡', 0)).not.toBe(decoyLedgerAmount('咖啡', 7));
  });
});
