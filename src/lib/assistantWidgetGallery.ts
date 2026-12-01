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
    // 静默组件：脚本跑完但不上报高度（只留就绪信号）——
    // 用来验证看门狗在「就绪但不报高度」时会卸载组件
    name: 'genui-silent',
    live: true,
    html: `<div class="svt-card"><p class="svt-title">静默组件</p></div>
<script>
  // 拦截高度上报（保留就绪信号）：验证看门狗的 ready 阶段
  const __svtOrig = parent.postMessage.bind(parent);
  parent.postMessage = function (msg, target) {
    if (msg && msg.type === 'svt-genui-height') return;
    return __svtOrig(msg, target);
  };
</script>`,
  },
  {
    // 无声组件：连就绪信号都不发——
    // 用来验证看门狗在「一直不报告就绪」时也会判失败
    name: 'genui-mute',
    live: true,
    html: `<div class="svt-card"><p class="svt-title">无声组件</p></div>
<script>
  // 拦截全部上报（连就绪信号也不发）：验证看门狗的 loading 阶段
  const __svtOrig = parent.postMessage.bind(parent);
  parent.postMessage = function () {};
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
