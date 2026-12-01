/**
 * genui 动作桥
 *
 * 沙箱里的组件不能直接改应用状态，但可以「提议」一个动作：
 * iframe 通过 postMessage 提交意图，宿主校验后转成受控的 AssistantAction，
 * 复用现��的 ActionCard 确认流程——用户点确认后才真正执行。
 *
 * 白名单：只有 setTarget / setBaseline / open 三种，且参数由宿主重新校验。
 * iframe 拿不到存储，也不能绕过确认流程。
 *
 * 纯字符串层（意图解析）可单测；不依赖 window / React。
 */

/** iframe → 宿主的消息类型 */
export const GENUI_ACTION_MESSAGE = 'svt-genui-action';

/** 允许的意图类型（与 AssistantActionKind 的安全子集一致） */
export type GenUiActionKind = 'setTarget' | 'setBaseline' | 'open';

export interface GenUiActionIntent {
  kind: GenUiActionKind;
  args: Record<string, unknown>;
}

const ALLOWED: GenUiActionKind[] = ['setTarget', 'setBaseline', 'open'];

/** 意图消息的解析：只接受已知 kind + 扁平参数对象 */
export function parseGenUiActionIntent(raw: unknown): GenUiActionIntent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const kind = typeof o.kind === 'string' ? (o.kind as GenUiActionKind) : null;
  if (!kind || !ALLOWED.includes(kind)) return null;
  const argsRaw = o.args && typeof o.args === 'object' && !Array.isArray(o.args)
    ? (o.args as Record<string, unknown>)
    : {};
  // 只保留原始值（数字 / 字符串 / 布尔），不递归拷贝嵌套对象
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(argsRaw)) {
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      args[key] = value;
    }
  }
  return { kind, args };
}
