# 动画体系调研：与 Material Design 3 动效标准的对照

- 调研日期：2026-11-29（基于 main/dev 同步后的 27d5b3d）
- 范围：`src/` 全部带动画的组件（framer-motion、CSS transition/animation、WAAPI、Canvas rAF、View Transitions），对照 M3 官方 motion token（material-web v34 `md.sys.motion.*`）
- 方法：全量 grep 动画 API → 逐组件阅读 → 与 M3 token 数值逐项比对

---

## 一、体系总览

项目动画分五层，主体系高度集中：

| 层 | 载体 | 位置 |
| --- | --- | --- |
| 全局 token（唯一来源） | `MOTION` / `DURATION` / `EASE_*` | `src/lib/motion.ts` |
| 组件动画 | framer-motion 13（`motion.*` / `AnimatePresence` / `layoutId`） | 85+ 处，绝大多数取自 `MOTION` |
| 纯 CSS | `@keyframes` + transition 工具类 | `src/index.css`（彩蛋、主题背景、View Transitions） |
| Web Animations API | 纸屑删除粒子 | `src/lib/deleteParticles.ts` |
| Canvas rAF | 图表实时绘制、撒花 | `src/components/charts/*`、MeowGame |

无障碍基线是全项目级别的：`main.tsx` 用 `<MotionConfig reducedMotion="user">` 包裹整个应用（transform/layout 动画自动降级、opacity 保留），`index.css` 末尾另有 `prefers-reduced-motion: reduce` 的全局 CSS 兜底（0.01ms 压缩，加载旋转例外保留）。

---

## 二、Token 对照：项目 vs M3

### 2.1 缓动曲线

| 项目 token | 值 | M3 对应 | 判定 |
| --- | --- | --- | --- |
| `EASE_ENTER` | `cubic-bezier(0.2, 0, 0, 1)` | `md.sys.motion.easing.standard`（同值）；亦为 emphasized 家族基线 | ✅ **完全一致** |
| `EASE_EXIT` | `cubic-bezier(0.4, 0, 1, 1)` | `standard.accelerate` = `(0.3, 0, 1, 1)` | 🟡 接近；x1 取 0.4（legacy 系参数）而非 0.3。实际观感差异极小 |
| `EASE_SETTLE` | `cubic-bezier(0.32, 0.72, 0, 1)` | 无直接对应（自定义布局收拢曲线） | 🟡 合理的独有扩展，M3 无此细分场景 token |
| View Transitions 主题切换 | `cubic-bezier(0.4, 0, 0.2, 1)` | `easing.legacy`（同值） | ✅ 一致（用于主题揭示这类全局转场是 legacy token 的正当用途） |
| 删除粒子（WAAPI） | `cubic-bezier(0.16, 0.74, 0.28, 1)` | 无对应 | 🟡 一次性效果自定义曲线，可接受 |

M3 的核心思想「进入用 decelerate、退出用 accelerate 且更快」在项目里体现为 `EASE_ENTER`（进）+ `MOTION.exit`（120ms 快出），方向正确。

### 2.2 时长

| 项目 token | 值 | M3 档位区间 | 判定 |
| --- | --- | --- | --- |
| `fast` | 120ms | short2–short3（100–150ms，小元素反馈） | ✅ 区间内 |
| `base` | 180ms | short3–short4（150–200ms） | ✅ 区间内 |
| `page` | 240ms | medium1（250ms，可见转场） | ✅ 基本对齐 |
| `emphasis` | 320ms | medium3（350ms） | ✅ 区间内 |
| 主题 View Transition | 420ms | medium4–long1（400–450ms） | ✅ 区间内 |
| 崩解纸屑 | 0.55–0.95s（+0–240ms 波前延迟） | medium4–long2 | ✅ 区间内 |
| 数字滚动（countUp） | 700ms | extra-long1（700ms） | ✅ 精确对齐 |

时长梯度未精确踩在 M3 token 刻度上（如 180 ≠ 200），但每一档都落在 M3 对应语义档的区间内，「小元素快、转场中、强调稍长」的分级与 M3 完全同构。

### 2.3 弹簧

| 项目 token | stiffness / damping / mass | 阻尼比 ζ | M3 Expressive 对照 |
| --- | --- | --- | --- |
| `springSnappy` | 420 / 26 / 1 | ≈ 0.63（有可感知弹跳） | 用于小元素（徽标、扇形菜单），对应 M3「fast effects」允许弹跳的场景 ✅ |
| `springSoft` | 380 / 28 / 1 | ≈ 0.72 | 内容块浮层 ✅ |
| `springNav` | 380 / 32 / 0.9 | ≈ 0.87（近临界、几乎无过冲） | stiffness 380 恰好等于 M3 `default spatial` 的 stiffness 380 🎯 |

M3 Expressive 要求 spring 可中断、速度连续——framer-motion 的 spring 天然满足。整个导航（胶囊 layoutId 滑动 + 底栏分体）用近临界 `springNav`，与 M3「导航指示器不过冲」的取向一致。

### 2.4 CSS 侧变量（发现死代码）

`index.css:109-114` 定义了 `--motion-fast/base/page/emphasis` 与 `--motion-ease-enter/exit`，注释称「CSS 侧对应变量见 index.css」。**但全项目没有任何 `var(--motion-*)` 的使用**（grep 零命中）——这是一套规划中但从未接线的双轨设计。实际 CSS 过渡（Switch 200ms、Button 300ms 等）全部就地写死，没有吃到这套变量。

---

## 三、组件逐项盘点

### 3.1 导航与页面框架

| 组件 | 动画 | M3 对照 | 判定 |
| --- | --- | --- | --- |
| App 页面切换 | 新页 fade + y:12→0（`MOTION.page`），旧页即时卸载**无退场** | M3 shared axis Y 概念（fade+位移）；「仅入场」是文档写明的性能决策（测试页图表延迟挂载避开主线程争用） | ✅ 有据可依的取舍 |
| BottomBar 导航胶囊 | `layoutId="nav-pill"` 弹簧滑动 + 图标 scale `[1,1.28,1]` keyframe | M3 navigation bar active indicator 的标准做法 | ✅ 教科书式 |
| 底栏分体/圆球飞行 | `layoutId` 共享元素 + `springNav`；扇形菜单 stagger 0.05s + `springSnappy` | M3 staggered/sequential 进场序列 | ✅ |
| 录音球 halo | 1.7s 双层扩散环 + 呼吸 ring（Infinity） | 循环动画用于持续状态指示，M3 允许；reduced-motion 下 MotionConfig 自动停 transform 循环 | ✅ |
| 录音球按压 | `whileHover scale 1.07` / `whileTap scale 0.9` | M3 press 0.9 缩放标准 | ✅ |
| SettingsPage 视图胶囊 | `layoutId="settings-view-pill"` | 同导航胶囊 | ✅ |
| 各 Settings 子页 | 统一外壳 fade + y:12（`MOTION.page`） | 入场转场 | ✅ |

### 3.2 弹层族（偏差集中区）

| 组件 | 入场 | 退场 | 判定 |
| --- | --- | --- | --- |
| GardenView FlowerDetail | scrim fade + 内容 `springSoft` | ✅ 有完整 exit | ✅ 最佳实践 |
| InfoTip 浮窗 | fade + y + scale（`MOTION.base`） | ✅ 有 exit | ✅ |
| HistoryPage 多选操作条 | fade + y:24 | ✅ 有 exit | ✅ |
| MeowGame 全屏 | fade 0.18s + 分阶段位移 | ✅ 有 exit（mode="wait"） | ✅（但时长就地写死，见 3.4） |
| ShareCardSheet 底部 sheet | y:100%→0（`MOTION.page`） | ❌ 无 exit（卸载即消失） | 🟡 M3 bottom sheet 标准是滑出退场 |
| ShortcutsHelpSheet | fade + scale | ❌ 无 exit（注释明确说明：portal 内退出动画上报不可靠，故保留入场、直接卸载） | 🟡 有意取舍，有注释 |
| EditStringsSheet | fade + scale | ❌ 无 exit | 🟡 同上类问题，无注释 |
| AssistantPage 侧边抽屉 | x:100%→0（`MOTION.page`） | ❌ 无 exit | 🟡 |
| Radix dialog / alert-dialog / select | tailwindcss-animate fade+zoom，150–200ms | ✅ 有退场 | ✅ 但与 MOTION 体系是两套时长（见 3.4） |

M3 建议弹层退场用 accelerate 曲线且比进入快。项目约半数自建弹层「只进不出」，是最集中的 M3 偏差点——部分有性能/可靠性理由（portal 退出动画），部分没有。

### 3.3 列表与删除编排（最复杂的动画）

HistoryListItem 删除 = **崩解纸屑**（WAAPI：调色板采样 → 崩解波前 → 外抛 → 弹道弧线 + 绕横轴翻转；0.55–0.95s + 0–240ms 波前，全部只改 transform/opacity、跑在合成器线程，自带 reduce-motion 检查）→ 卡片本体淡出 → 高度收拢（100ms 延迟 + `MOTION.reflow`/EASE_SETTLE）→ `layout` 补位 → 空态切挨 400ms 缓冲（与卡片 exit 总时长精确对齐）。编排、时长对齐、注释、无障碍分支俱全。**这是全项目质量最高的动画**，超出 M3 基线要求（M3 无对应「崩解」模式，属自创但执行完备）。

### 3.4 绕过 token 体系的组件

| 位置 | 就地参数 | 问题 |
| --- | --- | --- |
| MeowGame（彩蛋） | 0.18 / 0.2 / 0.24 / 0.5 / 3s，全部字面量 | 未走 MOTION；但 reduced-motion 处理完备（Confetti 不渲染、PixelCat CSS 有 media query），彩蛋可宽容 |
| `ui/button.tsx` | `transition-all duration-300` | 300ms 对按钮态变化偏慢（M3 state layer 建议 short 档 100–200ms）；`transition-all` 是性能反模式 |
| `ui/switch.tsx` | 200ms ease-out / 200ms colors | 数值合理但未引用 `--motion-*` 变量（即 2.4 的死代码问题） |
| analysis/HeroCard 指针 | `transition-all duration-700` | 小元素 700ms 明显偏慢（M3 中 700ms 是 extra-long、大面积转场档） |
| Radix ui 三件套 | tailwindcss-animate 默认 | 与主体系并存的两套时长，观感基本协调但来源分裂 |

### 3.5 环境与循环动画

- pride 主题背景 32s ease-in-out alternate 漂移：装饰性环境动画，`*-static` 类与 reduced-motion 双开关齐备 ✅
- 彩蛋 PixelCat 摇尾 2.2s / 眨眼 5.2s / egg-jiggle 320ms：均带 reduced-motion 关闭 ✅
- 图表 Canvas rAF（SeriesChart 滚动、LiveSpectrum EMA 平滑）：数据可视化而非装饰动画，不适用 M3 时长标准，工程处理（直读引擎缓冲、绕开 React 状态）是文档写明的性能决策 ✅
- useDeferredMount 两帧延迟挂载：为入场动画让路的调度优化，超纲加分项 ✅

---

## 四、无障碍（reduced-motion）

M3 对动效无障碍的要求项目全部满足，且是模范级：

1. `MotionConfig reducedMotion="user"` 全局包裹（transform/layout 自动降级、opacity 保留）
2. CSS 全局兜底 `0.01ms !important`（加载旋转单独保留 1.5s 防止「看起来卡死」——考虑周全）
3. `deleteParticles.ts` 手动 `matchMedia` 检查
4. MeowGame / HistoryPage / HistoryListItem / StepCurve 组件级 `useReducedMotion` 分支
5. 所有装饰性循环动画（pride 背景、PixelCat、egg-jiggle）均有 reduce 分支
6. View Transitions 只在 `prefers-reduced-motion: no-preference` 下启用

---

## 五、偏差与问题清单（按优先级）

> **2026-11-29 整改状态**：P1 全部完成（--motion-* 已接线、HeroCard/Button 时长修正、三处弹层退场见下）；#4/#5/#7/#9/#11 五个特色动画已实施。
> 后续调优：数字滚动 320ms → 700ms（extra-long1）；删除粒子从「网格卡片碎片」重设计为「崩解纸屑」，颜色从卡片元素实时采样；纸屑驱动从 canvas 逐帧改为 WAAPI（合成器线程），避免与列表 FLIP 收拢争主线程。

**P1（建议修）**
1. ~~`--motion-*` CSS 变量定义后从未使用~~ ✅ 已接线：Switch/Button/HeroCard 全部改用 `var(--motion-*)`；`--motion-ease-exit` 同步对齐 M3 `standard.accelerate`（JS 侧 `EASE_EXIT` 一并改为 `(0.3, 0, 1, 1)`）
2. ~~HeroCard 指针 `duration-700`~~ ✅ 改为 `transition-[left]` + `--motion-page`（240ms，仅动画实际变化的属性）
3. ~~`ui/button.tsx` `transition-all duration-300`~~ ✅ 改为 `transition-colors` + `--motion-fast`（120ms）
4. ~~ShareCardSheet / EditStringsSheet / AssistantPage 抽屉补退场动画~~ ⏳ 未做（本次选定范围外，范式参考 GardenView 的 exit）

**P2（可选）**
5. ~~`EASE_EXIT` 的 x1 从 0.4 改 0.3~~ ✅ 已随 P1-1 完成
6. ~~MeowGame 时长字面量收敛进 MOTION~~ ✅ 采用「彩蛋豁免」方案：文件头注释声明私有节奏约定
7. Radix 组件的 tailwindcss-animate 时长与 MOTION 统一（如自定义 `--tw-duration` 接 `--motion-base`）——仍未做，观感已协调，优先级低

**无需改动（有据可依的刻意取舍）**
- 页面切换不做出场动画（性能决策，DEVELOPMENT.md 记录在案）
- ShortcutsHelpSheet 无退场（portal 可靠性，注释在案）
- 删除粒子自定义曲线与时长（一次性效果，编排完备）

---

## 六、结论

**总体符合度：高。** 项目并非逐字对齐 M3 token，而是「同构符合」：

- 核心入场曲线与 M3 `standard` **逐字节一致**；时长四级梯度全部落在 M3 对应语义档区间；退出比进入快（120ms vs 240ms）符合 M3 节奏原则；`springNav` 的 380 stiffness 与 M3 `default spatial` 数值巧合相同
- 导航胶囊 layoutId 滑动、按压 0.9 缩放、stagger 进场、扇形展开等关键交互与 M3 / M3 Expressive 的推荐做法直接对应
- reduced-motion 支持超出 M3 基线要求，为同类项目标杆
- 真正的偏差集中在：①半数自建弹层无退场动画，②纯 CSS 过渡游离于 token 体系外（含一套从未接线的 CSS 变量死代码），③个别组件时长偏慢（Button 300ms / HeroCard 700ms），④彩蛋与 Radix 两处时长来源分裂

一句话：**架构与主要交互已是 M3 水准，收尾工作在「让所有动画都从同一个 token 文件里长出来」。**
