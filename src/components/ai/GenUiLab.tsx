/**
 * 交互组件生命周期实验室（仅开发构建）
 *
 * 给 e2e 一个可以自由改参数的 GenUiBlock：改 HTML、切静态 / 可运行档、
 * 切懒挂载。样例库里的组件都是静态的，覆盖不了「组件的生命周期」：
 * - 授权失效：改内容 / 换档位后，之前的「运行」授权不该复活；
 * - 离屏重挂：离屏超过看门狗时限后再回到视口，组件不该卡在失败态；
 * - 离屏超过时限的组件不该在离屏期间被判失败。
 *
 * 入口：`/?lab=1`（仅开发构建；生产构建不挂载）。
 */
import { useState } from 'react';
import { GenUiBlock } from '@/lib/assistantGenui';

const DEFAULT_HTML = '<div class="svt-card"><p class="svt-title">实验室</p></div>';

/**
 * 静默组件：报就绪但不报高度 —— 触发 ready 阶段的看门狗。
 *
 * 与样例库里的 genui-silent 同一套手法：抢在站点的高度脚本之前，
 * 把它的三条上报路径（load 事件 / 50ms 延时 / ResizeObserver）都掐掉。
 */
const SILENT_HTML = `<div class="svt-card"><p class="svt-title">静默组件</p></div>
<script>
  window.addEventListener('load', function (e) { e.stopImmediatePropagation(); }, true);
  const __svtSetTimeout = window.setTimeout;
  window.setTimeout = function (fn, delay) {
    if (delay === 50) return 0;
    return __svtSetTimeout(fn, delay);
  };
  window.ResizeObserver = function () { this.observe = function () {}; this.disconnect = function () {}; };
</script>`;

/** 带脚本的组件：用来验证授权失效（静态档剥脚本，可运行档保留） */
const SCRIPTED_HTML = `<div class="svt-card"><p class="svt-title">带脚本</p></div>
<script>window.__svtRan = true;</script>`;

export function GenUiLab() {
  const [html, setHtml] = useState(DEFAULT_HTML);
  const [live, setLive] = useState(true);
  // 默认懒挂载：组件落在首屏之外（下面有 1200px 占位），
  // 这样「离屏」用例测的是**从没挂载过**的组件，而不是已经挂载过又被卸载的。
  // 需要看静态预览的用例可以取消勾选。
  const [lazy, setLazy] = useState(true);

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-16 pt-6">
      <h1 className="text-base font-semibold text-ink">组件生命周期实验室</h1>

      <div className="mt-4 space-y-3 rounded-2xl bg-card p-3 text-[11px] text-ink">
        <label className="block">
          <span className="mb-1 block text-ink-2">组件 HTML</span>
          <textarea
            data-lab="html"
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            rows={5}
            className="w-full rounded-xl bg-surface-hi p-2 font-mono text-[10px] text-ink"
          />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5">
            <input
              data-lab="live"
              type="checkbox"
              checked={live}
              onChange={(e) => setLive(e.target.checked)}
            />
            <span>可运行档</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input
              data-lab="lazy"
              type="checkbox"
              checked={lazy}
              onChange={(e) => setLazy(e.target.checked)}
            />
            <span>懒挂载</span>
          </label>
          <button
            type="button"
            data-lab="preset-silent"
            onClick={() => setHtml(SILENT_HTML)}
            className="rounded-full bg-surface-hi px-2 py-1"
          >
            静默（不报高度）
          </button>
          <button
            type="button"
            data-lab="preset-scripted"
            onClick={() => setHtml(SCRIPTED_HTML)}
            className="rounded-full bg-surface-hi px-2 py-1"
          >
            带脚本
          </button>
        </div>
      </div>

      {/* 撑高页面：懒挂载时让组件落在首屏之外，便于测试离屏行为 */}
      <div aria-hidden className="h-[1200px]" />

      <section data-lab="block" className="rounded-2xl">
        <GenUiBlock html={html} live={live} lazy={lazy} />
      </section>
    </div>
  );
}
