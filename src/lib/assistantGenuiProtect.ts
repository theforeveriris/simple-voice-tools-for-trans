/**
 * genui 围栏的保护 / 还原
 *
 * 回答的数字校验会把整条回复交给模型重写；如果整条回复里混着 genui 的
 * HTML/CSS/JS，模型很可能把组件代码改坏（改标签、改数值、甚至重排结构）。
 *
 * 做法：把 genui 围栏整块替换成占位符，只让模型改正文；
 * 校验结束后再把原始代码块放回去——组件内容永远不经过模型。
 *
 * 纯字符串层，可单测；不依赖 window / React。
 */

/** 占位符：正文里不会出现，且模型改写时不容易删掉 */
const PLACEHOLDER_PREFIX = '⟪GENUI';
const PLACEHOLDER_SUFFIX = '⟫';

const GENUI_FENCE = /```genui(-live)?[ \t]*\r?\n([\s\S]*?)```/gi;

/** 未闭合围栏（流式中）：同样要保护，模型改写不能破坏半截组件 */
const GENUI_OPEN = /```genui(-live)?[ \t]*\r?\n/i;

export interface ProtectedGenui {
  /** 只含正文的文本（围栏已替换为占位符） */
  text: string;
  /** 被抽出的围栏原文（按出现顺序），用于还原 */
  blocks: string[];
}

/**
 * 把 genui 围栏抽出来换成占位符。
 *
 * 占位符本身不含数字（模型看到的是「没有依据的数字」列表，
 * 正文里的占位符不会被当成声明数字）。
 */
export function protectGenuiBlocks(text: string): ProtectedGenui {
  const blocks: string[] = [];
  const replace = (raw: string): string => {
    const index = blocks.length;
    blocks.push(raw);
    return `${PLACEHOLDER_PREFIX}${index}${PLACEHOLDER_SUFFIX}`;
  };

  // 先处理已闭合的围栏
  let out = text.replace(new RegExp(GENUI_FENCE.source, 'gi'), (whole) => replace(whole));
  // 再处理未闭合的围栏（到文末为止）
  const open = out.search(GENUI_OPEN);
  if (open >= 0) {
    out = out.slice(0, open) + replace(out.slice(open));
  }
  return { text: out, blocks };
}

/** 把占位符换回原始围栏内容；占位符被模型改动时按顺序兜底还原 */
export function restoreGenuiBlocks(text: string, blocks: string[]): string {
  if (blocks.length === 0) return text;
  let out = text;
  blocks.forEach((block, index) => {
    const token = `${PLACEHOLDER_PREFIX}${index}${PLACEHOLDER_SUFFIX}`;
    if (out.includes(token)) {
      out = out.split(token).join(block);
    }
  });
  // 占位符被模型删改时：把没还原的块按顺序追加到末尾，避免组件彻底丢失
  const missing = blocks.filter((block, index) => {
    const token = `${PLACEHOLDER_PREFIX}${index}${PLACEHOLDER_SUFFIX}`;
    return !text.includes(token) && !out.includes(block);
  });
  if (missing.length > 0) {
    out = `${out}\n\n${missing.join('\n\n')}`;
  }
  return out;
}