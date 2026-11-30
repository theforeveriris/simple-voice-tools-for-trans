/**
 * 删除记录的「崩解为纸屑」效果
 *
 * 从卡片实际元素采样配色，生成上百片 3–6px 的小纸屑，用 Web Animations API
 * 做「外抛 → 重力坠落」的弹道弧线 + 绕横轴翻转，视觉上等同「这张卡被撕成
 * 一把纸屑」。
 *
 * 性能关键：所有动画只改 transform / opacity（+ translate3d 提升合成层），
 * 由合成器线程执行，主线程零逐帧工作。删除时列表同时在跑 framer-motion 的
 * FLIP 高度收拢，纸屑不会再和它抢主线程（canvas 逐帧重绘版本会互相拖慢）。
 * prefers-reduced-motion 时完全跳过。
 */

/** 崩解波前扫过全卡的时长（秒）：离中心越远越晚散开 */
const WAVEFRONT_S = 0.18;
/** 单片纸屑动画时长范围（秒） */
const DURATION_MIN = 0.55;
const DURATION_MAX = 0.95;
/** 图层兜底清理（毫秒）：最坏情况 = 波前 240 + 时长 950 + 缓冲 */
const CLEANUP_MS = 1800;

/** 纸屑密度：每多少 px² 卡片面积产一片（窄卡降载，上限保护） */
const CELL_AREA = 260;
const CELL_AREA_MOBILE = 420;
const MAX_PIECES = 200;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** rgb/rgba 字符串 → [r,g,b]；解析失败返回 null */
function parseRgb(color: string): [number, number, number] | null {
  const m = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** 明度抖动：同色纸屑有层次，不显呆板 */
function jitter(color: [number, number, number]): string {
  const k = 0.88 + Math.random() * 0.24;
  const c = color.map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/**
 * 从卡片实际元素采样配色。
 * 权重按面积直觉分配：卡片底最多、文字其次、强调色点缀，
 * 让纸屑整体仍读作「这张卡」，而不是随机彩纸。
 */
function samplePalette(el: HTMLElement): [number, number, number][] {
  const styles = getComputedStyle(el);
  const bg = parseRgb(styles.backgroundColor || 'rgb(255,255,255)')
    ?? [255, 255, 255] as [number, number, number];
  const ink = parseRgb(styles.color || 'rgb(28,25,45)')
    ?? [28, 25, 45] as [number, number, number];

  const pick = (selector: string, prop: 'color' | 'backgroundColor'): [number, number, number] | null => {
    const node = el.querySelector<HTMLElement>(selector);
    if (!node) return null;
    return parseRgb(getComputedStyle(node)[prop]);
  };

  const accent = pick('.text-accent', 'color');
  const accentSoft = pick('.bg-accent-soft', 'backgroundColor')
    ?? pick('.bg-accent-soft\\/70', 'backgroundColor');

  const palette: [number, number, number][] = [];
  const push = (c: [number, number, number] | null, n: number) => {
    if (!c) return;
    for (let i = 0; i < n; i += 1) palette.push(c);
  };
  push(bg, 6);
  push(ink, 3);
  push(accent, 3);
  push(accentSoft, 2);
  return palette;
}

export function spawnDeleteParticles(
  el: HTMLElement,
  opts?: {
    /** 仅供预览 / 测试：把动画定格在 elapsed 秒处（暂停各动画并定位时间轴）。 */
    freezeAt?: number;
  },
): void {
  if (prefersReducedMotion()) return;

  const rect = el.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return;

  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  const palette = samplePalette(el);
  if (palette.length === 0) return;

  // 粒子密度：面积 / 单格；窄卡（移动端）更稀疏，上限保护
  const cellArea = w < 500 ? CELL_AREA_MOBILE : CELL_AREA;
  const count = Math.min(MAX_PIECES, Math.max(60, Math.round((w * h) / cellArea)));

  // 覆盖层：fixed 定位在卡片原位，纸屑可飞出边界（overflow: visible）
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('inert', '');
  layer.style.cssText = [
    'position:fixed',
    `left:${rect.left}px`,
    `top:${rect.top}px`,
    `width:${w}px`,
    `height:${h}px`,
    'pointer-events:none',
    'z-index:80',
    'overflow:visible',
  ].join(';');

  const cx = w / 2;
  const cy = h / 2;
  const maxRadius = Math.hypot(cx, cy);
  const animations: Animation[] = [];

  for (let i = 0; i < count; i += 1) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    // 碎片宽 3–6.5px；长宽比 1.2–1.8（长方形纸屑，非方块）
    const pw = 3 + Math.random() * 3.5;
    const ph = pw * (1.2 + Math.random() * 0.6);

    // 崩解波前：离中心越远越晚散开
    const radius = Math.hypot(x - cx, y - cy) / (maxRadius || 1);
    const delay = radius * WAVEFRONT_S * 1000 + Math.random() * 60;

    // 弹道：径向向外抛出，40% 处到最高点，末尾坠到卡片下方
    const angle = Math.atan2(y - cy, x - cx) + (Math.random() - 0.5) * 0.9;
    const distance = 26 + Math.random() * 66 + radius * 42;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance * 0.55;
    const rise = 14 + Math.random() * 34;
    const fall = 44 + Math.random() * 64;
    const spin = (Math.random() - 0.5) * 2 * (200 + Math.random() * 240);
    // 部分纸屑带 3D 翻面（rotateX），更像纸片而不是平面点
    const tumble = Math.random() < 0.45;

    const rot = (deg: number, flip: number) => (tumble
      ? `rotate(${deg.toFixed(0)}deg) rotateX(${flip}deg)`
      : `rotate(${deg.toFixed(0)}deg)`);

    const piece = document.createElement('div');
    piece.style.cssText = [
      'position:absolute',
      `left:${x.toFixed(1)}px`,
      `top:${y.toFixed(1)}px`,
      `width:${pw.toFixed(1)}px`,
      `height:${ph.toFixed(1)}px`,
      `background:${jitter(palette[Math.floor(Math.random() * palette.length)])}`,
      'border-radius:1px',
      'will-change:transform,opacity',
    ].join(';');
    layer.appendChild(piece);

    // 三段弹道：先减速爬升（ease-out）→ 再加速坠落（ease-in）。
    // 每段 easing 写在关键帧上，整条动画本身 linear。
    animations.push(piece.animate(
      [
        {
          transform: `translate3d(0,0,0) ${rot(0, 0)}`,
          opacity: 1,
          offset: 0,
          easing: 'cubic-bezier(0.2, 0, 0.4, 1)',
        },
        {
          transform: `translate3d(${(dx * 0.6).toFixed(1)}px, ${(dy * 0.5 - rise).toFixed(1)}px, 0) ${rot(spin * 0.55, 120)}`,
          opacity: 1,
          offset: 0.4,
          easing: 'cubic-bezier(0.45, 0, 0.85, 0.5)',
        },
        {
          transform: `translate3d(${dx.toFixed(1)}px, ${(dy + fall).toFixed(1)}px, 0) ${rot(spin, 200)}`,
          opacity: 0,
          offset: 1,
        },
      ],
      {
        duration: (DURATION_MIN + Math.random() * (DURATION_MAX - DURATION_MIN)) * 1000,
        delay,
        fill: 'forwards',
        easing: 'linear',
      },
    ));
  }

  document.body.appendChild(layer);

  // 预览 / 测试：把每个动画定格在 freezeAt 秒处（含 delay）
  if (opts?.freezeAt != null) {
    const t = opts.freezeAt * 1000;
    for (const anim of animations) {
      anim.pause();
      anim.currentTime = t;
    }
    return;
  }

  // 全部播完后移除图层；兜底定时器防动画事件丢失（后台标签等）
  void Promise.allSettled(animations.map((anim) => anim.finished))
    .then(() => layer.remove());
  window.setTimeout(() => layer.remove(), CLEANUP_MS);
}
