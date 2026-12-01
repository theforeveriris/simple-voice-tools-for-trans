/**
 * 开发者模式判定
 *
 * 用于「只在调试时可见」的界面元素（组件可访问性提示、样例库入口等）：
 * 用户看到的是干净的成品，开发时又能看到诊断信息。
 *
 * 判定条件（任一成立即算开发模式）：
 * - 开发构建（import.meta.env.DEV）
 * - URL 带 ?debug=1
 * - URL 带 ?gallery=1（组件样例库）
 */

/** 当前是否处于开发 / 调试模式 */
export function isDevMode(): boolean {
  if (import.meta.env.DEV) return true;
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('debug') === '1' || params.get('gallery') === '1';
  } catch {
    return false;
  }
}
