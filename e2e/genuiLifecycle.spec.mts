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
 * 同时记录 iframe → 宿主的 postMessage 类型，按 [data-lab="block"] 归因，
 * 并按「档位」分开：iframe 上的 data-genui-tier 标明这条消息来自静态预览
 * 还是运行档。不分档位的话，静态预览阶段的上报会盖掉运行阶段的结果
 * （静态预览本来就会正常报高度与就绪）。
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

    const w = window as unknown as { __svtMessages?: Record<string, string[]> };
    w.__svtMessages = { static: [], live: [] };
    window.addEventListener('message', (e) => {
      const type = (e.data as { type?: string } | null)?.type;
      if (typeof type !== 'string' || !type.startsWith('svt-genui-')) return;
      const frame = Array.from(document.querySelectorAll('iframe'))
        .find((el) => el.contentWindow === e.source);
      if (!frame?.closest('[data-lab="block"]')) return;
      // 档位与文档 id 都取自消息本身（发送那一刻的快照）：
      // 宿主读 DOM 属性会读到「现在」的档位，iframe 又是复用的，
      // 旧文档排队中的消息会在换档之后才到。
      const payload = e.data as { tier?: string; doc?: string } | null;
      const tier = payload?.tier === 'live' ? 'live' : 'static';
      w.__svtMessages?.[tier].push(`${payload?.doc ?? '?'}:${type}`);
    });
  }, theme);
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto('/?lab=1');
  await expect(page.getByText('组件生命周期实验室')).toBeVisible({ timeout: 20_000 });
}

/**
 * 等静态预览完成首次上报，然后清空记录。
 *
 * 静态预览与运行档用的是两份文档，各自会报一次高度与就绪。
 * 要断言「点运行之后组件报了什么」，必须先等静态预览报完再清空——
 * 否则静态阶段那条 30ms 延时上报会落在清空之后，被算成运行档的。
 */
async function resetMessages(page: import('@playwright/test').Page): Promise<void> {
  // 预览会报两次就绪（load 事件 + 30ms 延时）。等两次都到齐再清空，
  // 否则延时那条会落在清空之后，被算成运行档的上报。
  await expect.poll(async () => {
    const count = await page.evaluate(() => {
      const w = window as unknown as { __svtMessages?: Record<string, string[]> };
      return (w.__svtMessages?.static ?? [])
        .filter((entry) => entry.endsWith('svt-genui-ready')).length;
    });
    return count;
  }, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  await page.evaluate(() => {
    const w = window as unknown as { __svtMessages?: Record<string, string[]> };
    w.__svtMessages = { static: [], live: [] };
  });
}

/** 实验室组件在某个档位上报过的消息类型 */
async function reportedMessages(
  page: import('@playwright/test').Page,
  tier: 'static' | 'live',
): Promise<string[]> {
  return page.evaluate((t) => {
    const w = window as unknown as { __svtMessages?: Record<string, string[]> };
    // 记录里是「文档 id:消息类型」，这里只取消息类型
    return (w.__svtMessages?.[t] ?? []).map((entry) => entry.slice(entry.indexOf(':') + 1));
  }, tier);
}

/** 改组件 HTML（触发内容变化 → 授权失效） */
async function setHtml(page: import('@playwright/test').Page, html: string): Promise<void> {
  await page.locator('[data-lab="html"]').fill(html);
}

/**
 * 实验室里「带脚本」预设的内容。
 *
 * 脚本设置 window.__svtRan——用来判断脚本到底有没有执行。
 * 必须与 src/components/ai/GenUiLab.tsx 里的 SCRIPTED_HTML 一致。
 */
const SCRIPTED_HTML = `<div class="svt-card"><p class="svt-title">带脚本</p></div>
<script>window.__svtRan = true;</script>`;

/**
 * 组件里的脚本有没有执行过。
 *
 * undefined = 没执行；**'no-frame'** = iframe 根本不在（离屏卸载了）——
 * 两者必须分开：把「没检查到」当成「没执行」，测试就成了空转，
 * 回归（静态档意外执行了脚本）也测不出来。
 */
async function scriptRan(page: import('@playwright/test').Page): Promise<boolean | undefined | 'no-frame'> {
  const frame = page.frameLocator('[data-lab="block"] iframe');
  try {
    const ran = await frame
      .locator('body')
      .evaluate((el) => (el.ownerDocument.defaultView as unknown as { __svtRan?: boolean }).__svtRan);
    return ran === true ? true : undefined;
  } catch {
    return 'no-frame';
  }
}

/** 断言脚本没有执行（iframe 必须在场，否则这个断言没有意义） */
async function expectScriptNotRan(page: import('@playwright/test').Page): Promise<void> {
  const ran = await scriptRan(page);
  expect(ran).not.toBe('no-frame');
  expect(ran).toBeUndefined();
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
    // 实验室默认懒挂载，组件在首屏之外：先滚进来
    await block.scrollIntoViewIfNeeded();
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

  test('改回之前批准过的内容：旧授权也不复活，旧脚本不执行', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    // 用「带脚本」预设：脚本会设置 window.__svtRan
    await page.locator('[data-lab="preset-scripted"]').click();
    await block.scrollIntoViewIfNeeded();
    await block.getByRole('button', { name: /运行|Run/i }).click();
    await expect(block.getByText(/运行中|Running/i)).toBeVisible({ timeout: 10_000 });
    // 脚本确实跑过了
    await expect.poll(async () => scriptRan(page), { timeout: 15_000 }).toBe(true);

    // 改掉内容：授权失效
    await setHtml(page, '<div class="svt-card"><p class="svt-title">改过的内容</p></div>');
    await expect(block.getByRole('button', { name: /运行|Run/i }))
      .toBeVisible({ timeout: 10_000 });

    // 改回原来那份内容：授权**不能**复活——授权被清掉了，
    // 不是「内容对不上」而已。脚本未经新的确认不该再跑。
    await setHtml(page, SCRIPTED_HTML);
    await expect(block.getByRole('button', { name: /运行|Run/i }))
      .toBeVisible({ timeout: 10_000 });
    await expect(block.getByText(/运行中|Running/i)).toHaveCount(0);
    // 静态档：脚本被剥掉，没有跑。
    // 先确认 iframe 在场——不在场的话这个断言等于没检查。
    await expect(block.locator('iframe')).toHaveCount(1, { timeout: 10_000 });
    await expectScriptNotRan(page);
  });

  test('离屏期间改了内容再回来：脚本未经新的确认不执行', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    // 先用「带脚本」预设跑起来
    await page.locator('[data-lab="preset-scripted"]').click();
    await block.scrollIntoViewIfNeeded();
    await block.getByRole('button', { name: /运行|Run/i }).click();
    await expect(block.getByText(/运行中|Running/i)).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => scriptRan(page), { timeout: 15_000 }).toBe(true);

    // 懒挂载 + 滚离视口：iframe 被卸载
    await setToggle(page, 'lazy', true);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(block.locator('iframe')).toHaveCount(0);

    // 离屏期间改内容（授权失效）
    await setHtml(page, '<div class="svt-card"><p class="svt-title">离屏时改的</p></div>');

    // 回到视口：重新挂载的是**静态预览**（脚本被剥掉），
    // 没有旧的授权能让它直接跑起来
    await block.scrollIntoViewIfNeeded();
    await expect(block.locator('iframe')).toBeVisible({ timeout: 15_000 });
    await expect(block.getByRole('button', { name: /运行|Run/i }))
      .toBeVisible({ timeout: 10_000 });
    await expect(block.getByText(/运行中|Running/i)).toHaveCount(0);
    // 新内容未经确认，脚本没跑。
    // 先确认 iframe 在场——不在场的话这个断言等于没检查。
    await expect(block.locator('iframe')).toHaveCount(1, { timeout: 10_000 });
    await expectScriptNotRan(page);
  });

  test('切到静态档再切回可运行档：旧授权不复活', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    await block.scrollIntoViewIfNeeded();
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
    // 实验室默认就是懒挂载：组件在首屏之外（页面里有一块 1200px 的占位），
    // 从没挂载过——测的是「压根没装载的组件不该被判失败」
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
    await block.scrollIntoViewIfNeeded();
    await resetMessages(page);

    // 未运行：脚本被剥掉，iframe 里的窗口没有 __svtRan
    await expect(block.locator('iframe')).toBeVisible({ timeout: 10_000 });
    await expectScriptNotRan(page);

    // 点「运行」：授权生效，脚本被注入并执行
    await block.getByRole('button', { name: /运行|Run/i }).click();
    await expect.poll(async () => scriptRan(page), { timeout: 15_000 }).toBe(true);
    expect(await reportedMessages(page, 'live')).toContain('svt-genui-ready');
  });

  test('静默组件（报就绪但不报高度）在可运行档触发 ready 阶段看门狗', async ({ page }) => {
    await bootLab(page);
    const block = page.locator('[data-lab="block"]');
    await page.locator('[data-lab="preset-silent"]').click();
    await block.scrollIntoViewIfNeeded();
    await resetMessages(page);

    await block.getByRole('button', { name: /运行|Run/i }).click();
    // 确实报了就绪（否则测到的可能是 loading 阶段超时）——
    // 只看运行档的消息，静态预览的就绪不算数
    await expect.poll(
      async () => (await reportedMessages(page, 'live')).includes('svt-genui-ready'),
      { timeout: 10_000 },
    ).toBe(true);
    // 宿主确实进了 ready 态（两个阶段的看门狗都显示 Retry 按钮，
    // 只看按钮分不出是哪一步超时）
    await expect(block.locator('[data-genui-state="ready"]')).toHaveCount(1, { timeout: 10_000 });
    // 高度确实没报
    expect(await reportedMessages(page, 'live')).not.toContain('svt-genui-height');
    // ready 阶段超时 → 卸载并给出重试
    await expect(block.getByRole('button', { name: /重试|Retry/i }))
      .toBeVisible({ timeout: 15_000 });
    await expect(block.locator('iframe')).toHaveCount(0);
  });
});
