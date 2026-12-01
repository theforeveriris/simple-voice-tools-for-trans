/**
 * 组件样例数据（视觉回归用）
 *
 * 把 AI 可能生成的各类结构化组件（widget）与自由 HTML 组件（genui）
 * 集中列在一处，供截图回归比对样式与主题是否漂移。
 *
 * 纯数据层，可单测；不依赖 window / React。
 */

/** 样例：结构化组件（覆盖每种 type 与边界情况） */
export const GALLERY_WIDGETS: { name: string; json: string }[] = [
  {
    name: 'metrics',
    json: JSON.stringify({
      type: 'metrics',
      title: '本周概览',
      metrics: [
        { label: '平均 F0', value: '168', unit: 'Hz' },
        { label: '靶标命中', value: '72', unit: '%', emphasis: true },
        { label: '记录数', value: '12' },
        { label: 'CPPS', value: '14.2', unit: 'dB' },
      ],
    }),
  },
  {
    name: 'metrics-empty',
    json: JSON.stringify({
      type: 'metrics',
      title: '只有一项',
      metrics: [{ label: '记录数', value: '1' }],
    }),
  },
  {
    name: 'slider',
    json: JSON.stringify({
      type: 'slider',
      title: '目标音高',
      slider: { min: 120, max: 260, step: 5, value: 180, label: '中心频率', unit: 'Hz' },
    }),
  },
  {
    name: 'switch',
    json: JSON.stringify({
      type: 'switch',
      title: '选项',
      switch: { checked: true, label: '每天提醒练习' },
    }),
  },
  {
    name: 'segmented',
    json: JSON.stringify({
      type: 'segmented',
      title: '区间',
      segmented: {
        options: [{ id: 'week', label: '本周' }, { id: 'month', label: '本月' }, { id: 'all', label: '全部' }],
        value: 'month',
        label: '统计范围',
      },
    }),
  },
  {
    name: 'table',
    json: JSON.stringify({
      type: 'table',
      title: '最近记录',
      table: {
        columns: ['日期', '模式', 'F0 中位', '命中'],
        rows: [
          ['2026-01-12', '朗读', '165 Hz', '78%'],
          ['2026-01-11', '持续', '158 Hz', '61%'],
          ['2026-01-10', '滑音', '172 Hz', '—'],
        ],
      },
    }),
  },
  {
    name: 'note',
    json: JSON.stringify({
      type: 'note',
      note: { text: '这批数据里有 2 条底噪偏高，趋势解读需谨慎。', tone: 'warning' },
    }),
  },
];

/** 样例：自由 HTML 组件（genui）——覆盖静态与可运行两档 */
export const GALLERY_GENUI: { name: string; html: string; live?: boolean }[] = [
  {
    name: 'genui-static',
    html: `<div class="svt-card">
      <div class="svt-row-between"><span class="svt-title">练习小结</span><span class="svt-badge">3 条</span></div>
      <div class="svt-grid">
        <div class="svt-metric"><span class="svt-muted">平均 F0</span><b>168 Hz</b></div>
        <div class="svt-metric"><span class="svt-muted">命中</span><b>72%</b></div>
      </div>
      <p class="svt-muted">句中段稳定在 150–170 Hz。</p>
    </div>`,
  },
  {
    name: 'genui-long',
    html: `<div>
      ${Array.from({ length: 14 }, (_, i) => `<p class="svt-muted">第 ${i + 1} 行：用于检查长内容下的换行、间距与高度自适应。</p>`).join('\n')}
    </div>`,
  },
  {
    name: 'genui-live',
    live: true,
    html: `<div class="svt-card">
      <p class="svt-title">滑块联动</p>
      <input type="range" min="80" max="240" value="160" oninput="this.nextElementSibling.textContent=this.value+' Hz'">
      <p class="svt-muted">当前：<span>160 Hz</span></p>
    </div>`,
  },
  {
    // 死循环脚本（可运行档）：永远不结束，也不上报高度——
    // 注入前会被改成有界循环（上限 1000 次），组件仍能正常结束
    name: 'genui-hang',
    live: true,
    html: `<div class="svt-card"><p class="svt-title">卡死脚本</p></div><script>while(true){}</script>`,
  },
  {
    // 静默组件：只报就绪、不报高度——
    // 用来验证看门狗在「就绪但不报高度」时会卸载组件。
    // 做法：抢在站点的高度脚本之前，把它的三条上报路径都掐掉：
    // ① window.load 的 send（capture 阶段 stopImmediatePropagation）
    // ② setTimeout(send, 50) 的首次上报
    // ③ ResizeObserver（换成空实现）
    // 站点的高度脚本在这段用户脚本之后才注入，因此来得及拦。
    name: 'genui-silent',
    live: true,
    html: `<div class="svt-card"><p class="svt-title">静默组件</p></div>
<script>
  // ① 拦掉 load 事件：站点的 send 挂在 load 上
  window.addEventListener('load', function (e) {
    e.stopImmediatePropagation();
  }, true);
  // ② 拦掉 50ms 延时上报
  const __svtSetTimeout = window.setTimeout;
  window.setTimeout = function (fn, delay) {
    if (delay === 50) return 0;
    return __svtSetTimeout(fn, delay);
  };
  // ③ 掐掉 ResizeObserver：站点用它持续上报高度
  window.ResizeObserver = function () { this.observe = function () {}; this.disconnect = function () {}; };
</script>`,
  },
  {
    // 无声组件：连就绪信号都不发——
    // 用来验证看门狗在「一直不报告就绪」时也会判失败。
    // 做法：屏蔽 parent.postMessage 做不到（跨源），
    // 改为把 window 的 postMessage 换掉——高度与就绪脚本用的是
    // parent.postMessage，而父窗口在 sandbox 下是跨源的，
    // 这里改的是 iframe 自己的 window.postMessage（用于验证无效）；
    // 真正的「不发就绪」通过下面的方式实现：
    // 站点的主题脚本用 parent.postMessage，而 sandbox 下无法拦截，
    // 所以这里换成「就绪脚本也拿不到 parent」的方式——
    // 直接删掉 parent 引用，脚本会抛错，就绪与高度都发不出去。
    name: 'genui-mute',
    live: true,
    html: `<div class="svt-card"><p class="svt-title">无声组件</p></div>
<script>
  // 删掉 parent 引用：站点的就绪 / 高度脚本会抛错，两者都发不出去
  try { Object.defineProperty(window, 'parent', { get() { throw new Error('no parent'); } }); } catch (e) { /* ignore */ }
</script>`,
  },
  {
    // 外链：点击后应由宿主拦截并弹确认框
    name: 'genui-link',
    html: `<div class="svt-card"><a href="https://example.com/should-not-open">点我</a></div>`,
  },
  {
    // 动作桥：点击后宿主应校验并弹确认卡
    name: 'genui-action',
    html: `<div class="svt-card">
      <p class="svt-title">设目标音高</p>
      <button data-svt-action="setTarget" data-min="150" data-max="230">应用到设置</button>
    </div>`,
  },
  {
    // 可访问性问题：空按钮 + div 冒充按钮
    name: 'genui-a11y',
    html: `<div class="svt-card"><button></button><div onclick="void 0">点我</div></div>`,
  },
];
