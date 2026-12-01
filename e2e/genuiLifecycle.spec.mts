/**
 * E2E：交互组件的生命周期
 *
 * 样例库（?gallery=1）里的组件都是静态的，覆盖不到「组件会变」的情况。
 * 实验室（?lab=1）能自由改组件的 HTML、档位与懒挂载开关，
 * 这里守护三件事：
 *
 * 1. 运行授权绑定到「用户点运行时的那份内容」：改内容 / 换档位后，
 *    旧授权不该复活（否则模型改了内容，脚本未经新的确认就又跑了）；
 * 2. 离屏的组件不该被判失败——看门狗只在可见时计时；
 * 3. 离屏再回到视口时，组件能重新挂载（不能卡在失败态）。
 */

import { expect, test } from '@playwright/test';

/**
 * 打开实验室（跳过引导）+ 固定视口。
 *
 * 同时记录 iframe → 宿主的 postMessage 类型，按 [data-lab="block"] 归因：
 * 要断言「点运行后组件到底报了什么」，光看界面上的按钮不够。
 */
async function bootLab(page: import('@playwright/test').Page, theme = 'light') {
  await page.addInitScript((t) => {
    window.localStorage.setItem('svt:onboarded', '1');
    const raw = window.localStorage.getItem('svt:settings:v1');
    const parsed = raw
      ? (JSON.parse(raw) as { state?: { settings?: Record<string, unknown> } })
      : { state: { settings: {} } };
    parsed.state = parsed.state ?? {};
    parsed.state.settings = { ...(parsed.state.settings ?? {}) };
    parsed.state.settings.language = 'zh-CN';
    parsed.state.settings.theme = t;
    window.localStorage.setItem('svt:settings:v1', JSON.stringify(parsed));

    const w = window as unknown as { __svtMessages?: string[] };
    w.__svtMessages = [];
    window.addEventListener('message', (e) => {
      const type = (e.data as { type?: string } | null)?.type;
      if (typeof type !== 'string' || !type.startsWith('svt-genui-')) return;
      const frame = Array.from(document.querySelectorAll('iframe'))
        .find((el) => el.contentWindow === e.source);
      if (!frame?.closest('[data-lab="block"]')) return;
      w.__svtMessages?.push(type);
    });
  }, theme);
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto('/?lab=1');
  await expect(page.getByText('组件生命周期实验室')).toBeVisible({ timeout: 20_000 });
}

/** 清空上报记录（静态预览阶段站点脚本已经在报了） */
async function resetMessages(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __svtMessages?: string[] };
    w.__svtMessages = [];
  });
}

/** 实验室组件上报过的消息类型 */
async function reportedMessages(page: import('@playwright/test').Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __svtMessages?: string[] };
    return w.__svtMessages ?? [];
  });
}

/** 改组件 HTML（触发内容变化 → 授权失效） */
async function setHtml(page: import('@playwright/test').Page, html: string): Promise<void> {
  await page.locator('[data-lab="html"]').fill(html);
}

/** 切换可运行档 / 懒挂载 */
async function setToggle(
  page: import('@playwright/test').Page,
  name: 'live' | 'lazy',
  checked: boolean,
): Promise<void> {
  const box = page.locator(`[data-lab="${name}"]`);
  if ((await box.isChecked()) !== checked) await box.click();
}

test.describe('交互组件生命周期', () => {
  test('改内容后运行授权失效：必须重新点「运行」', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    // 点「运行」：组件进入运行档
    await block.getByRole('button', { name: /运行|Run/i }).click();
    await expect(block.getByText(/运行中|Running/i)).toBeVisible({ timeout: 10_000 });

    // 改内容：授权必须失效——回到「待运行」状态，需要再点一次
    await setHtml(page, '<div class="svt-card"><p class="svt-title">改过的内容</p></div>');
    await expect(block.getByRole('button', { name: /运行|Run/i }))
      .toBeVisible({ timeout: 10_000 });
    // 运行档的提示消失
    await expect(block.getByText(/运行中|Running/i)).toHaveCount(0);
  });

  test('切到静态档再切回可运行档：旧授权不复活', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    await block.getByRole('button', { name: /运行|Run/i }).click();
    await expect(block.getByText(/运行中|Running/i)).toBeVisible({ timeout: 10_000 });

    // 切到静态档：运行档提示消失
    await setToggle(page, 'live', false);
    await expect(block.getByText(/运行中|Running/i)).toHaveCount(0);

    // 切回可运行档：必须重新确认，不能沿用切走之前那次授权
    await setToggle(page, 'live', true);
    await expect(block.getByRole('button', { name: /运行|Run/i }))
      .toBeVisible({ timeout: 10_000 });
    await expect(block.getByText(/运行中|Running/i)).toHaveCount(0);
  });

  test('离屏超过看门狗时限也不判失败，回到视口后能正常装载', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    // 懒挂载：组件在首屏之外（实验室页面里有一块 1200px 的占位）
    await setToggle(page, 'lazy', true);
    // 组件离屏：没有 iframe，也没有失败提示
    await expect(block.locator('iframe')).toHaveCount(0);
    await expect(block.getByRole('button', { name: /重试|Retry/i })).toHaveCount(0);

    // 等过看门狗时限（5s）再多等一会儿
    await page.waitForTimeout(7000);
    // 仍然没有失败提示：离屏期间看门狗不计时
    await expect(block.getByRole('button', { name: /重试|Retry/i })).toHaveCount(0);

    // 滚到组件所在位置：进入视口后正常装载（而不是卡在失败态）
    await block.scrollIntoViewIfNeeded();
    await expect(block.locator('iframe')).toBeVisible({ timeout: 15_000 });
    await expect(block.getByRole('button', { name: /重试|Retry/i })).toHaveCount(0);
  });

  test('点「运行」后组件才真的带脚本', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    // 用「带脚本」预设：脚本会设置 window.__svtRan
    await page.locator('[data-lab="preset-scripted"]').click();
    await resetMessages(page);

    // 未运行：脚本被剥掉，iframe 里的窗口没有 __svtRan
    await expect(block.locator('iframe')).toBeVisible({ timeout: 10_000 });
    const before = await page.frameLocator('[data-lab="block"] iframe')
      .locator('body')
      .evaluate((el) => (el.ownerDocument.defaultView as unknown as { __svtRan?: boolean }).__svtRan);
    expect(before).toBeUndefined();

    // 点「运行」：授权生效，脚本被注入并执行
    await block.getByRole('button', { name: /运行|Run/i }).click();
    await expect.poll(async () => {
      const ran = await page.frameLocator('[data-lab="block"] iframe')
        .locator('body')
        .evaluate((el) => (el.ownerDocument.defaultView as unknown as { __svtRan?: boolean }).__svtRan);
      return ran === true;
    }, { timeout: 15_000 }).toBe(true);
    expect(await reportedMessages(page)).toContain('svt-genui-ready');
  });

  test('静默组件（报就绪但不报高度）在可运行档触发 ready 阶段看门狗', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    await page.locator('[data-lab="preset-silent"]').click();
    await resetMessages(page);

    await block.getByRole('button', { name: /运行|Run/i }).click();
    // 确实报了就绪（否则测到的可能是 loading 阶段超时）
    await expect.poll(async () => (await reportedMessages(page)).includes('svt-genui-ready'))
      .toBe(true, { timeout: 10_000 });
    // 高度确实没报
    expect(await reportedMessages(page)).not.toContain('svt-genui-height');
    // ready 阶段超时 → 卸载并给出重试
    await expect(block.getByRole('button', { name: /重试|Retry/i }))
      .toBeVisible({ timeout: 15_000 });
    await expect(block.locator('iframe')).toHaveCount(0);
  });
});
