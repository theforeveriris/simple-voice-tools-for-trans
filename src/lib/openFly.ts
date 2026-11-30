/**
 * 历史卡 → 分析页的「飞行衔接」：点开记录时，把卡片的迷你波形（或移动端
 * 摘要条）克隆成 fixed 覆盖层，从卡片位置飞向分析页英雄区落点（视口上方）
 * 并淡出。页面切换本身不受影响（旧页即时卸载 + 新页仅入场的性能决策保留），
 * 飞行层是独立的单元素 transform/opacity 动画（GPU 合成，不进布局）。
 *
 * 与 deleteParticles.ts 同族：克隆 DOM、WAAPI 驱动、无依赖、
 * prefers-reduced-motion 直接跳过。
 */

const FLY_MS = 260;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 从 source 元素里挑「飞行代表」：桌面端迷你波形，移动端（无内联波形时）
 * 用整卡可视摘要——克隆完整卡片并裁掉按钮列，观感等同「卡片飞上去」。
 */
function pickFlySource(source: HTMLElement): HTMLElement | null {
  const canvases = Array.from(source.querySelectorAll<HTMLCanvasElement>('canvas'));
  // 取第一个真正有布局尺寸的画布：隐藏（如移动端隐藏的桌面迷你曲线）的
  // 画布 rect 为 0，克隆飞行会得到空快照，应当跳过
  const spark = canvases.find((canvas) => {
    const rect = canvas.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (spark) return spark;
  return null;
}

/**
 * 触发飞行。sourceEl = 被点击的历史卡根元素。
 * 到站目标：视口顶部 8% 处、水平居中、宽度收到 60%（朝分析页英雄区去的暗示），
 * 飞行 260ms 内完成位移 + 缩放 + 淡出，随后覆盖层自移除。
 */
export function spawnOpenFly(sourceEl: HTMLElement): void {
  if (prefersReducedMotion()) return;
  const source = pickFlySource(sourceEl);
  if (!source) return;

  const rect = source.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return;

  const canvas = source as HTMLCanvasElement;
  // 画布像素不能被 cloneNode 复制：转成背景图（与 deleteParticles 的做法一致）
  let imageUrl = '';
  try {
    imageUrl = canvas.toDataURL();
  } catch {
    return; // 画布被污染时放弃飞行，不影响页面切换本身
  }

  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:60;`;
  const ghost = document.createElement('div');
  ghost.style.cssText = [
    'position:absolute',
    `left:${rect.left}px`,
    `top:${rect.top}px`,
    `width:${rect.width}px`,
    `height:${rect.height}px`,
    `background-image:url(${imageUrl})`,
    'background-size:100% 100%',
    'background-repeat:no-repeat',
    'border-radius:8px',
    'opacity:0.9',
    'will-change:transform,opacity',
  ].join(';');
  layer.appendChild(ghost);
  document.body.appendChild(layer);

  const targetX = (window.innerWidth - rect.width * 0.6) / 2;
  const targetY = window.innerHeight * 0.08;
  const dx = targetX - rect.left;
  const dy = targetY - rect.top;

  const anim = ghost.animate(
    [
      { transform: 'translate3d(0,0,0) scale(1)', opacity: 0.9, offset: 0 },
      { transform: `translate3d(${dx}px,${dy}px,0) scale(0.6)`, opacity: 0, offset: 1 },
    ],
    {
      duration: FLY_MS,
      easing: 'cubic-bezier(0.3, 0, 1, 1)', // EASE_EXIT：加速离开，与页面切换同向
      fill: 'forwards',
    },
  );
  anim.finished
    .then(() => layer.remove())
    .catch(() => layer.remove());
}
