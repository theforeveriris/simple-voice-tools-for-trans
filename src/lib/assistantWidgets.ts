/**
 * 结构化交互组件协议（widget）
 *
 * 模型不再手写 HTML 来表达常见交互，而是输出一段 JSON，由宿主用 React
 * 组件渲染。这样主题、可访问性、响应式、国际化与状态都由宿主保证，
 * token 也比一整段 HTML 少得多。
 *
 * 语法：```widget 围栏内放一个 JSON 对象。
 *
 * 支持的 type：
 * - metrics：指标网格（标题 + 若干「标签 / 数值 / 单位」）
 * - slider：滑块（最小 / 最大 / 步长 / 初值）
 * - switch：开关（开 / 关）
 * - segmented：分段选择（若干选项）
 * - table：表格（表头 + 行）
 * - note：提示条（文本 + 语气）
 *
 * 解析层是纯字符串层，可单测；不依赖 window / React。
 */

export type WidgetType = 'metrics' | 'slider' | 'switch' | 'segmented' | 'table' | 'note';

export interface WidgetMetric {
  label: string;
  value: string;
  /** 单位后缀（如 Hz / %） */
  unit?: string;
  /** 强调显示（主指标） */
  emphasis?: boolean;
}

export interface WidgetOption {
  id: string;
  label: string;
}

export interface WidgetTable {
  columns: string[];
  rows: string[][];
}

export interface Widget {
  type: WidgetType;
  /** 组件标题（可空） */
  title?: string;
  /** 说明文字 */
  description?: string;
  metrics?: WidgetMetric[];
  slider?: {
    min: number;
    max: number;
    step?: number;
    value?: number;
    label?: string;
    unit?: string;
  };
  switch?: {
    checked?: boolean;
    label?: string;
  };
  segmented?: {
    options: WidgetOption[];
    value?: string;
    label?: string;
  };
  table?: WidgetTable;
  note?: {
    text: string;
    tone?: 'neutral' | 'info' | 'success' | 'warning' | 'error';
  };
}

/** 各字段的长度上限：模型可能输出很长的串，这里统一裁剪 */
const MAX_TITLE = 60;
const MAX_DESC = 240;
const MAX_LABEL = 60;
const MAX_VALUE = 40;
const MAX_METRICS = 8;
const MAX_OPTIONS = 6;
const MAX_COLUMNS = 6;
const MAX_ROWS = 20;
const MAX_CELL = 80;

/** 数值区间兜底：模型给出离谱的 min/max 时不能让滑块崩掉 */
const MIN_RANGE = -1_000_000;
const MAX_RANGE = 1_000_000;

function str(value: unknown, max = MAX_VALUE): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseMetrics(raw: unknown): WidgetMetric[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WidgetMetric[] = [];
  for (const item of raw.slice(0, MAX_METRICS)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const label = str(o.label, MAX_LABEL);
    const value = str(o.value, MAX_VALUE);
    if (!label && !value) continue;
    out.push({
      label,
      value,
      ...(typeof o.unit === 'string' && o.unit.trim() ? { unit: str(o.unit, 16) } : {}),
      ...(o.emphasis === true ? { emphasis: true } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function parseOptions(raw: unknown): WidgetOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WidgetOption[] = [];
  const seen = new Set<string>();
  for (const [index, item] of raw.slice(0, MAX_OPTIONS).entries()) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const label = str(o.label, MAX_LABEL);
    if (!label) continue;
    let id = str(o.id, 40);
    if (!id || seen.has(id)) id = `opt${index + 1}`;
    seen.add(id);
    out.push({ id, label });
  }
  return out.length > 0 ? out : undefined;
}

function parseTable(raw: unknown): WidgetTable | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const columns = Array.isArray(o.columns)
    ? o.columns.slice(0, MAX_COLUMNS).map((c) => str(c, MAX_LABEL)).filter(Boolean)
    : [];
  if (columns.length === 0) return undefined;
  const rows: string[][] = [];
  if (Array.isArray(o.rows)) {
    for (const row of o.rows.slice(0, MAX_ROWS)) {
      if (!Array.isArray(row)) continue;
      const cells = row.slice(0, columns.length).map((cell) => str(cell, MAX_CELL));
      if (cells.length === 0) continue;
      // 补齐缺列，避免渲染时列数不一致
      while (cells.length < columns.length) cells.push('');
      rows.push(cells);
    }
  }
  return { columns, rows };
}

/**
 * 解析一个 widget JSON 对象。
 *
 * 返回 null 表示不是合法的 widget（调用方应降级处理，例如按普通文本展示）。
 */
export function parseWidget(raw: unknown): Widget | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const type = str(o.type, 24) as WidgetType;
  if (!['metrics', 'slider', 'switch', 'segmented', 'table', 'note'].includes(type)) return null;

  const widget: Widget = { type };

  const title = str(o.title, MAX_TITLE);
  if (title) widget.title = title;
  const description = str(o.description, MAX_DESC);
  if (description) widget.description = description;

  if (type === 'metrics') {
    const metrics = parseMetrics(o.metrics);
    if (!metrics) return null;
    widget.metrics = metrics;
  } else if (type === 'slider') {
    const s = (o.slider && typeof o.slider === 'object' ? o.slider : o) as Record<string, unknown>;
    const min = num(s.min, 0);
    const max = num(s.max, 100);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
    const lo = Math.max(MIN_RANGE, Math.min(min, max));
    const hi = Math.min(MAX_RANGE, Math.max(min, max));
    const step = num(s.step, 1) > 0 ? Math.abs(num(s.step, 1)) : 1;
    const rawValue = num(s.value, lo);
    const value = Math.min(hi, Math.max(lo, rawValue));
    const label = str(s.label, MAX_LABEL);
    widget.slider = {
      min: lo,
      max: hi,
      step,
      value,
      ...(label ? { label } : {}),
      ...(typeof s.unit === 'string' && s.unit.trim() ? { unit: str(s.unit, 16) } : {}),
    };
  } else if (type === 'switch') {
    const s = (o.switch && typeof o.switch === 'object' ? o.switch : o) as Record<string, unknown>;
    const label = str(s.label, MAX_LABEL);
    widget.switch = {
      checked: s.checked === true,
      ...(label ? { label } : {}),
    };
  } else if (type === 'segmented') {
    const s = (o.segmented && typeof o.segmented === 'object' ? o.segmented : o) as Record<string, unknown>;
    const options = parseOptions(s.options ?? o.options);
    if (!options) return null;
    const requested = str(s.value, 40);
    const value = options.some((opt) => opt.id === requested) ? requested : options[0].id;
    const label = str(s.label, MAX_LABEL);
    widget.segmented = {
      options,
      value,
      ...(label ? { label } : {}),
    };
  } else if (type === 'table') {
    const table = parseTable(o.table ?? o);
    if (!table) return null;
    widget.table = table;
  } else {
    const n = (o.note && typeof o.note === 'object' ? o.note : o) as Record<string, unknown>;
    const text = str(n.text, MAX_DESC);
    if (!text) return null;
    const tone = str(n.tone, 16);
    widget.note = {
      text,
      ...(tone === 'info' || tone === 'success' || tone === 'warning' || tone === 'error'
        ? { tone }
        : { tone: 'neutral' as const }),
    };
  }
  return widget;
}

/**
 * 从围栏内容里解析 widget。
 *
 * 先试纯 JSON；失败再从可能带围栏残留的文本里抠出第一段 JSON 对象
 * （模型常在 JSON 前后加说明或漏掉大括号）。
 */
export function parseWidgetText(text: string): Widget | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const widget = parseWidget(parsed);
    if (widget) return widget;
  } catch {
    /* 不是纯 JSON，往下走 */
  }
  // 抠出第一段平衡的 {...}
  const start = trimmed.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(trimmed.slice(start, i + 1)) as unknown;
          return parseWidget(parsed);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
