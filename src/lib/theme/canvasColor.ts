/** Canvas 渐变不一定支持 OKLCH；使用主题的 RGB 副本，频谱还会追加 alpha。 */
export function canvasColor(style: Pick<CSSStyleDeclaration, 'getPropertyValue'>, name: string, fallback: string): string {
  const rgb = style.getPropertyValue(`${name}-rgb`).trim().split(/\s+/).map(Number);
  if (rgb.length !== 3 || !rgb.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return fallback;
  return '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('');
}
