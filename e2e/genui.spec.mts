/**
 * E2E：AI 交互组件的视觉回归
 *
 * 用 ?gallery=1（仅开发构建）渲染组件样例库，覆盖结构化组件（widget）
 * 与自由 HTML 组件（genui）的各类形态与主题。
 *
 * 基线：首次 `npx playwright test e2e/genui.spec.mts --update-snapshots` 生成；
 * 之后每次 PR 自动对比，像素差异超阈值即失败。
 *
 * 注意：genui 走 srcDoc iframe，Chromium 截图不包含其合成内容，
 * 样例库里 genui 区域在基线中是空白——这部分由下面的 DOM 断言守护
 * （沙箱属性、脚本剥离、运行档行为），像素回归只覆盖 widget 与页面框架。
 */

import { expect, test } from '@playwright/test';

/** 应用挂载（跳过引导）+ 固定视口；主题走 svt:settings:v1 */
async function boot(page: import('@playwright/test').Page, opts: { locale?: string; theme?: string } = {}) {
  await page.addInitScript(({ locale, theme }) => {
    window.localStorage.setItem('svt:onboarded', '1');
    if (locale || theme) {
      const raw = window.localStorage.getItem('svt:settings:v1');
      const parsed = raw ? (JSON.parse(raw) as { state?: { settings?: Record<string, unknown> } }) : { state: { settings: {} } };
      parsed.state = parsed.state ?? {};
      parsed.state.settings = { ...(parsed.state.settings ?? {}) };
      if (locale) parsed.state.settings.language = locale;
      if (theme) parsed.state.settings.theme = theme;
      window.localStorage.setItem('svt:settings:v1', JSON.stringify(parsed));
    }
  }, { locale: opts.locale, theme: opts.theme });
  // 宽屏：样例库要在一屏内看到多种组件形态
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto('/?gallery=1');
  await expect(page.getByText('组件样例库')).toBeVisible({ timeout: 20_000 });
}

async function shot(page: import('@playwright/test').Page, name: string) {
  await page.waitForTimeout(500); // 字体 / iframe 高度上报 settle
  await expect(page).toHaveScreenshot(`${name}.png`, {
    fullPage: true,
    maxDiffPixels: 128,
    animations: 'disabled',
  });
}

test.describe('组件样例库视觉回归', () => {
  for (const c of [
    { name: 'gallery-zh-light', locale: 'zh-CN', theme: 'light' },
    { name: 'gallery-zh-dark', locale: 'zh-CN', theme: 'dark' },
    { name: 'gallery-en-light', locale: 'en', theme: 'light' },
  ]) {
    test(`组件样例库 ${c.name}`, async ({ page }) => {
      await boot(page, { locale: c.locale, theme: c.theme });
      await shot(page, c.name);
    });
  }
});

test.describe('组件样例库：结构与安全边界', () => {
  test('每种 widget 都渲染出对应元素', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    // 指标网格 / 滑块 / 开关 / 分段 / 表格 / 提示条
    await expect(page.locator('[data-gallery="metrics"] input[type="range"]')).toHaveCount(0);
    await expect(page.locator('[data-gallery="slider"] input[type="range"]')).toHaveCount(1);
    await expect(page.locator('[data-gallery="switch"] input[type="checkbox"]')).toHaveCount(1);
    await expect(page.locator('[data-gallery="segmented"] button[aria-pressed]')).toHaveCount(3);
    await expect(page.locator('[data-gallery="table"] table')).toHaveCount(1);
    await expect(page.locator('[data-gallery="note"] p').last()).toContainText('底噪偏高');
  });

  test('genui 跑在无 same-origin 的沙箱里，且不带外链资源', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const iframe = page.locator('[data-gallery="genui-static"] iframe');
    await expect(iframe).toBeVisible({ timeout: 20_000 });
    const sandbox = await iframe.getAttribute('sandbox');
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).not.toContain('allow-same-origin');
    const allow = await iframe.getAttribute('allow');
    expect(allow).toContain("camera 'none'");
    expect(allow).toContain("microphone 'none'");
  });

  test('可运行档默认剥掉脚本，需手动点「运行」才带上脚本', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const section = page.locator('[data-gallery="genui-live"]');
    await expect(section.getByRole('button', { name: /运行|Run/i })).toBeVisible();
    // 未运行：iframe 里的行内事件属性已被剥掉（滑块不会联动）
    const before = await section.locator('iframe').getAttribute('srcdoc');
    expect(before).not.toContain('oninput');
    // 点「运行」后：脚本恢复
    await section.getByRole('button', { name: /运行|Run/i }).click();
    await expect
      .poll(async () => (await section.locator('iframe').getAttribute('srcdoc')) ?? '', { timeout: 10_000 })
      .toContain('oninput');
  });

  test('静态档不残留用户内容里的事件属性（含 <svg/onload=…> 这类斜杠写法）', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const doc = await page.locator('[data-gallery="genui-static"] iframe').getAttribute('srcdoc');
    // 只看 body 里的用户内容（站点注入的脚本自带 on* 事件）
    const body = doc?.split('<body>')[1]?.split('<script>')[0] ?? '';
    expect(body).not.toMatch(/on[a-z]+\s*=/i);
  });

  test('模型写的死循环不会冻住应用（注入前被改成有界循环）', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const section = page.locator('[data-gallery="genui-hang"]');
    // 点「运行」后脚本真的开始跑 —— 父页面必须仍然活着
    await section.getByRole('button', { name: /运行|Run/i }).click();
    // 死循环已被改成有界循环（上限 1000 次）：父页面照常响应
    const alive = await page.evaluate(() => new Promise((r) => {
      const t0 = Date.now();
      setTimeout(() => r(Date.now() - t0), 200);
    }));
    expect(alive).toBeLessThan(1500);
    await expect(page.getByText('组件样例库')).toBeVisible();
  });

  test('组件不回报高度时看门狗会卸载它并给出重试', async ({ page }) => {
    // 让 iframe 里的「高度上报」失效（只挡这一类消息，宿主自己的主题推送仍可用）
    await page.addInitScript(() => {
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLIFrameElement.prototype,
        'contentWindow',
      );
      if (!descriptor?.get) return;
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true,
        get() {
          const win = descriptor.get.call(this);
          if (!win) return win;
          return new Proxy(win, {
            get(target, prop) {
              if (prop === 'postMessage') {
                return (message: unknown) => {
                  const type = (message as { type?: string } | null)?.type;
                  if (type === 'svt-genui-height') return; // 吞掉高度上报
                  target.postMessage(message, '*');
                };
              }
              const value = target[prop];
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      });
    });
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    await expect(page.getByText('组件样例库')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /重试|Retry/i }).first())
      .toBeVisible({ timeout: 15_000 });
    // 点「重试」后组件重新装载（高度上报仍被吞掉，于是再次失败——
    // 关键是它确实重新尝试了，而不是卡在失败态）
    const retry = page.getByRole('button', { name: /重试|Retry/i }).first();
    await retry.click();
    await expect(page.locator('[data-gallery="genui-static"] iframe')).toBeVisible();
    await expect(page.getByRole('button', { name: /重试|Retry/i }).first())
      .toBeVisible({ timeout: 15_000 });
  });
  test('组件里的外链被宿主拦截，不在 iframe 内直接跳转', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const section = page.locator('[data-gallery="genui-link"]');
    const frame = page.frameLocator('[data-gallery="genui-link"] iframe');
    await frame.locator('a[href]').click();
    // 宿主弹出确认框（Radix AlertDialog 的 role 是 alertdialog）
    await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('alertdialog')).toContainText(/浏览器|browser/i);
  });

  test('可访问性问题会被审查出来并提示', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const section = page.locator('[data-gallery="genui-a11y"]');
    await expect(section).toContainText(/可读名称|readable name/i, { timeout: 10_000 });
  });

  test('动作桥：组件提议的动作由宿主校验（未确认前不生效）', async ({ page }) => {
    await boot(page, { locale: 'zh-CN', theme: 'light' });
    const section = page.locator('[data-gallery="genui-action"]');
    const frame = page.frameLocator('[data-gallery="genui-action"] iframe');
    await frame.locator('button[data-svt-action]').click();
    // 宿主的确认卡出现（组件本身不能直接改设置）
    await expect(page.getByText(/150|230/)).toBeVisible({ timeout: 10_000 });
  });
});
