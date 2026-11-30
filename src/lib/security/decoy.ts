/**
 * 伪装空间（第二 PIN）的模板默认值与确定性伪数据。
 *
 * 这里只产出展示文本，不接触真实记录：颜色/金额/时间都是渲染期的
 * 确定性换算，保证同一份配置每次打开看起来一致（不会「每次都变」）。
 */

import { localeTag, t } from '@/i18n';
import type { DecoyAppearance, DecoyTemplate } from './types';

/** 默认外观（未配置时用于渲染与编辑器占位） */
export const DEFAULT_DECOY_LOOK: DecoyAppearance = {
  template: 'voice',
  title: '',
  subtitle: '',
  items: [],
};

export const DECOY_TEMPLATE_OPTIONS: DecoyTemplate[] = ['voice', 'notes', 'tasks', 'ledger'];
export const MAX_DECOY_ITEMS = 8;
export const MAX_DECOY_ITEM_CHARS = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 规范化伪装空间外观（读取旧配置 / 保存前都走这里）：
 * 模板枚举兜底 voice，文本裁剪长度，条目去空、限长、限条数。
 * 返回 null 表示「未配置」，渲染时按模板默认文案。
 */
export function normalizeDecoyLook(value: unknown): DecoyAppearance | null {
  if (!isRecord(value)) return null;
  const template = DECOY_TEMPLATE_OPTIONS.includes(value.template as DecoyTemplate)
    ? (value.template as DecoyTemplate)
    : 'voice';
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 40) : '';
  const subtitle = typeof value.subtitle === 'string' ? value.subtitle.trim().slice(0, 60) : '';
  const items = Array.isArray(value.items)
    ? value.items
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().slice(0, MAX_DECOY_ITEM_CHARS))
      .filter(Boolean)
      .slice(0, MAX_DECOY_ITEMS)
    : [];
  return { template, title, subtitle, items };
}

/** FNV-1a：同一文本永远得到同一个数（伪金额 / 伪勾选） */
export function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 记账模板的伪金额：8.00–298.00（按文本稳定派生，不涉及真实数据） */
export function decoyLedgerAmount(text: string): number {
  return Math.round((8 + (stableHash(text) % 29000) / 100) * 10) / 10;
}

/** 按语言挑一个合理的货币（只影响展示） */
function decoyCurrency(): string {
  const lang = localeTag().toLowerCase();
  if (lang.startsWith('zh')) return 'CNY';
  if (lang.startsWith('ja')) return 'JPY';
  if (lang.startsWith('fr') || lang.startsWith('es')) return 'EUR';
  return 'USD';
}

/** 金额格式化（跟随界面语言） */
export function formatDecoyMoney(value: number): string {
  try {
    return new Intl.NumberFormat(localeTag(), { style: 'currency', currency: decoyCurrency() }).format(value);
  } catch {
    return value.toFixed(2);
  }
}

/** 模板默认标题（空配置时展示） */
export function decoyDefaultTitle(template: DecoyTemplate): string {
  switch (template) {
    case 'notes':
      return t('decoy.notesTitle');
    case 'tasks':
      return t('decoy.tasksTitle');
    case 'ledger':
      return t('decoy.ledgerTitle');
    default:
      return 'Simple Voice Tool';
  }
}

/** 模板默认副标题 */
export function decoyDefaultSubtitle(template: DecoyTemplate): string {
  switch (template) {
    case 'notes':
      return t('decoy.notesSubtitle');
    case 'tasks':
      return t('decoy.tasksSubtitle');
    case 'ledger':
      return t('decoy.ledgerSubtitle');
    default:
      return t('decoy.subtitle');
  }
}

/** 模板默认示例条目（换行分隔的词典词条 → 数组） */
export function decoyDefaultItems(template: DecoyTemplate): string[] {
  const raw = template === 'notes'
    ? t('decoy.notesItems')
    : template === 'tasks'
      ? t('decoy.tasksItems')
      : template === 'ledger'
        ? t('decoy.ledgerItems')
        : '';
  return raw.split('\n').map((line) => line.trim()).filter(Boolean);
}

/** 条目 + 渲染期伪日期（比现在早 N 小时，确定性） */
export function decoyFakeDate(index: number): string {
  const d = new Date(Date.now() - (index + 1) * 26 * 3600_000);
  try {
    return d.toLocaleString(localeTag(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}
