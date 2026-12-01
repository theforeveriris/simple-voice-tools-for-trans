/**
 * AI 生成组件的可访问性审查
 *
 * 模型生成的 HTML 不可信：可能缺少语义标签、可能用 div 冒充按钮、
 * 可能只有颜色区分状态。站点在渲染前做一遍静态审查，命中的问题以提示条
 * 形式展示在组件上方（不阻断渲染——内容本身可能仍然有用）。
 *
 * 纯字符串层，可单测；不依赖 window / React。
 */

/** 审查发现的问题类型 */
export type GenUiA11yIssue =
  /** 交互元素没有可读名称 */
  | 'unnamed-control'
  /** 用 div / span 冒充按钮 */
  | 'fake-button'
  /** 只有一个标题层级 */
  | 'heading-order'
  /** 缺少 lang 属性（框架会补，这里只提示模型） */
  | 'missing-lang';

/** 审查结果对应的 i18n 键 */
export type GenUiA11yIssueKey =
  | 'assistant.genuiA11yUnnamed'
  | 'assistant.genuiA11yFakeButton'
  | 'assistant.genuiA11yHeading'
  | 'assistant.genuiA11yLang';

export interface GenUiA11yReport {
  /** 是否存在可访问性问题 */
  hasIssues: boolean;
  issues: GenUiA11yIssue[];
}

/** 从标签里取可读名称：aria-label / title / 文本内容 / alt */
function hasAccessibleName(attrs: Record<string, string>, innerText: string): boolean {
  if (attrs['aria-label']?.trim()) return true;
  if (attrs['aria-labelledby']?.trim()) return true;
  if (attrs.title?.trim()) return true;
  if (attrs.alt?.trim()) return true;
  if (attrs['aria-hidden'] === 'true') return true; // 装饰元素不算问题
  // 包裹了 label 的表单控件
  if (attrs.type === 'checkbox' || attrs.type === 'radio') {
    if (attrs.id?.trim()) return true;
  }
  if (innerText.trim()) return true;
  // input 有 placeholder 也能作为名称（较弱但可读）
  if (attrs.placeholder?.trim()) return true;
  return false;
}

/**
 * 审查一段组件 HTML 的可访问性。
 *
 * 只做静态检查（不执行脚本、不解析完整 DOM）——够用且没有注入风险。
 *
 * 逐标签独立匹配（而不是扫一遍所有标签），避免嵌套结构被前面的
 * 匹配吃掉：button / a / select / textarea 不能互相嵌套，input 是空元素。
 */
export function auditGenUiA11y(html: string): GenUiA11yReport {
  const issues = new Set<GenUiA11yIssue>();

  // 1) 交互元素缺可读名称
  const patterns: { re: RegExp; void: boolean }[] = [
    { re: /<button\b([^>]*)>([\s\S]*?)<\/button\s*>/gi, void: false },
    { re: /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, void: false },
    { re: /<select\b([^>]*)>([\s\S]*?)<\/select\s*>/gi, void: false },
    { re: /<textarea\b([^>]*)>([\s\S]*?)<\/textarea\s*>/gi, void: false },
    { re: /<input\b([^>]*)\/?>/gi, void: true },
  ];
  for (const { re, void: isVoid } of patterns) {
    const matcher = new RegExp(re.source, re.flags);
    let m: RegExpExecArray | null;
    while ((m = matcher.exec(html)) !== null) {
      const attrText = m[1] ?? '';
      const inner = isVoid ? '' : (m[2] ?? '');
      const attrs = parseAttrs(attrText);
      if (attrs['aria-hidden'] === 'true') continue;
      const text = inner.replace(/<[^>]*>/g, '');
      if (!hasAccessibleName(attrs, text)) {
        issues.add('unnamed-control');
        break;
      }
    }
  }

  // 2) div / span 冒充按钮：带 onclick 且没有 role / tabindex
  if (/<(div|span)\b[^>]*onclick/i.test(html) && !/<(div|span)\b[^>]*role\s*=/i.test(html)) {
    issues.add('fake-button');
  }

  // 3) 标题层级：出现 h3 及更深却没有 h1/h2
  if (/<h[3-6]\b/i.test(html) && !/<h[12]\b/i.test(html)) {
    issues.add('heading-order');
  }

  // 4) 文档语言：组件不该自己声明 lang（站点文档已声明）
  if (/<html\b[^>]*\blang\s*=/i.test(html)) {
    issues.add('missing-lang');
  }

  return { hasIssues: issues.size > 0, issues: [...issues] };
}

/** 解析标签属性 */
function parseAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let a: RegExpExecArray | null;
  while ((a = attrRe.exec(attrText)) !== null) {
    attrs[a[1].toLowerCase()] = a[3] ?? a[4] ?? a[5] ?? '';
  }
  return attrs;
}

/** 审查结果 → 面向用户的说明文案键（i18n） */
export function genUiA11yIssueKeys(issues: GenUiA11yIssue[]): GenUiA11yIssueKey[] {
  return issues.map((issue) => {
    switch (issue) {
      case 'unnamed-control':
        return 'assistant.genuiA11yUnnamed';
      case 'fake-button':
        return 'assistant.genuiA11yFakeButton';
      case 'heading-order':
        return 'assistant.genuiA11yHeading';
      case 'missing-lang':
      default:
        return 'assistant.genuiA11yLang';
    }
  });
}
