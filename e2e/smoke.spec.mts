/**
 * E2E 冒烟：核心链路（录音 → 分析 → 历史 → 导出）
 * 假麦克风（Chromium --use-fake-device-for-media-capture，默认 440Hz 音频源），
 * 数据全部落本机 IndexedDB；每条用例独立 storageState（不共享）。
 * 断言面向用户可见行为（页签文案、图表画布渲染、统计数字出现），
 * 不探内部实现，保证重构安全网属性。
 */

import { expect, test } from '@playwright/test';

/** 等待应用挂载完成（底栏圆球出现）；首次打开会弹引导页，先标记已完成跳过 */
async function waitApp(page: import('@playwright/test').Page) {
  await page.addInitScript(() => window.localStorage.setItem('svt:onboarded', '1'));
  await page.goto('/');
  await expect(page.getByRole('button', { name: /record|錄音|录音/i }).first()).toBeVisible({ timeout: 15_000 });
}

test('首次启动：语言页进入主题页并完成引导，重启后保留完成状态', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const wizard = page.locator('.onboarding');
  const next = wizard.getByRole('button', { name: 'Next' });
  await wizard.getByText('Feminization (MtF)').click();
  await next.click();
  await wizard.getByText('Adult', { exact: true }).click();
  await next.click();
  await expect(wizard.getByText('Pick a language')).toBeVisible();
  await next.click();
  await expect(wizard.getByText('Pick a theme')).toBeVisible();
  await wizard.getByRole('button', { name: 'Get started' }).click();
  await expect(wizard).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: /record/i }).first()).toBeVisible();
  await expect(wizard).toHaveCount(0);
});

async function configureAssistant(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const moduleUrl = '/src/lib/llmProfiles.ts';
    const { profilesReady, addProfile } = await import(moduleUrl);
    await profilesReady();
    const config = { baseUrl: 'https://example.invalid', apiKey: 'test', modelId: 'model-a' };
    const ids = [addProfile('Alpha', config), addProfile('Beta', { ...config, modelId: 'model-b' })];
    const storeUrl = '/src/store/useStore.ts';
    const { useStore } = await import(storeUrl);
    useStore.getState().updateSettings({ llmActiveProfileId: ids[0] });
    return ids;
  });
}

test('窄屏悬浮胶囊可进入 AI，键盘收放后助手随可视区域恢复', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 720 });
  await waitApp(page);
  await configureAssistant(page);
  const ai = page.getByRole('button', { name: 'AI', exact: true });
  await expect(ai).toBeInViewport({ ratio: 1 });
  await ai.click();
  const title = page.getByText('AI Assistant', { exact: true }).first();
  await expect(title).toBeVisible();
  const shell = title.locator('xpath=ancestor::div[contains(@class,"fixed")][1]');
  const resize = (height: number) => page.evaluate(h => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, 'height', { configurable: true, value: h });
    vv.dispatchEvent(new Event('resize'));
  }, height);
  const composer = shell.locator('textarea').first();
  await composer.fill('draft');
  await resize(420);
  await expect(shell).toHaveCSS('bottom', '300px');
  const rect = await composer.boundingBox();
  expect(rect!.y).toBeGreaterThanOrEqual(0);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(420);
  await resize(720);
  await expect(shell).toHaveCSS('bottom', '0px');
});

test('助手可停止录音，保存后仍保留聊天草稿', async ({ page }) => {
  test.setTimeout(120_000);
  await waitApp(page);
  await configureAssistant(page);
  await page.evaluate(async () => {
    const storeUrl = '/src/store/useStore.ts';
    const { useStore } = await import(storeUrl);
    useStore.getState().updateSettings({ autoEnterAnalysis: true, autoReplay: true });
  });
  await page.getByRole('button', { name: /Start recording/i }).first().click();
  await expect(page.getByRole('button', { name: 'Stop recording' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  const draft = page.locator('textarea').first();
  await draft.fill('keep me');
  await page.waitForTimeout(2500);
  await page.locator('[data-theme-part="topbar"]').getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByText('Test complete — analysis report ready')).toBeVisible();
  await expect(draft).toHaveValue('keep me');
  expect(await page.evaluate(async () => {
    const storeUrl = '/src/store/useStore.ts';
    return (await import(storeUrl)).useStore.getState().pendingAutoReplay;
  })).toBe(false);
});

test('助手顶栏切换活动档案，保留输入草稿并持久化选择', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 760 });
  await waitApp(page);
  const ids = await configureAssistant(page);
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  const picker = page.getByRole('combobox', { name: 'API profiles' });
  await picker.selectOption(ids[0]);
  const draft = page.locator('textarea').first();
  await draft.fill('draft');
  await picker.selectOption(ids[1]);
  await expect(draft).toHaveValue('draft');
  await expect(picker).toHaveValue(ids[1]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('svt:settings:v1')!).state.settings.llmActiveProfileId)).toBe(ids[1]);
});

test('demo 模式：无麦克风也可浏览分析与历史', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('svt:onboarded', '1'));
  await page.goto('/?demo=1');
  // demo 落到分析页：概览卡显示平均基频数字
  await expect(page.getByText(/Hz/).first()).toBeVisible({ timeout: 15_000 });
  // 历史页有一条记录
  await page.getByRole('button', { name: /history|歷史|历史/i }).first().click();
  await expect(page.getByText(/Hz/).first()).toBeVisible();
});

test('录音 → 自动进入分析页（假麦克风）', async ({ page }) => {
  await waitApp(page);
  // 测试页应有图表画布
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 10_000 });
  // 短按圆球开始录音（aria-label 由语言决定，取按钮角色 + 名称匹配）
  const orb = page.getByRole('button', { name: /record|錄音|录音/i }).first();
  await orb.click();
  // 录音中：圆球变为停止（同一按钮的 aria-label 切换），等自动时长上限前手动停
  await page.waitForTimeout(2500);
  await orb.click();
  // 停止后自动进入分析页：出现统计表格与图表
  await expect(page.getByText(/Hz/).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('canvas').first()).toBeVisible();
});

test('录音 → 历史页出现新记录，对比入口存在', async ({ page }) => {
  await waitApp(page);
  const orb = page.getByRole('button', { name: /record|錄音|录音/i }).first();
  await orb.click();
  await page.waitForTimeout(2500);
  await orb.click();
  await expect(page.getByText(/Hz/).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /history|歷史|历史/i }).first().click();
  // 列表出现记录卡（含 Hz 数字）
  await expect(page.getByText(/Hz/).first()).toBeVisible();
});

test('设置子页面可达：数据管理面板渲染', async ({ page }) => {
  await waitApp(page);
  await page.getByRole('button', { name: /settings|設置|设置/i }).first().click();
  // 设置主视图有「数据」入口卡片
  await page.getByText(/data|資料|数据/i).first().click();
  await expect(page.getByText(/backup|備份|备份/i).first()).toBeVisible({ timeout: 10_000 });
});

test('回收站入口可打开并显示空状态', async ({ page }) => {
  await waitApp(page);
  await page.getByRole('button', { name: /history|歷史|历史/i }).first().click();
  await page.getByRole('button', { name: /trash|回收站|垃圾箱/i }).click();
  await expect(page.getByText(/Trash is empty|回收站是空的|回收站是空的|ゴミ箱は空です/i)).toBeVisible();
});

test('崩溃草稿：启动提示恢复，放弃后不再出现', async ({ page }) => {
  await waitApp(page);
  // 直接写入一份「未完成录音」草稿（启动扫描不依赖音频能否解码）
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('svt');
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['kv', 'records'], 'readwrite');
        tx.objectStore('kv').put(
          {
            id: 'e2e-draft',
            startedAt: Date.now(),
            mode: 'reading',
            mimeType: 'audio/webm',
            chunkCount: 1,
            totalBytes: 4,
            targetRange: null,
          },
          'recording:draft:meta',
        );
        tx.objectStore('kv').put(
          new Blob(['test'], { type: 'audio/webm' }),
          'recording:draft:chunk:e2e-draft:0',
        );
        // 同时放一条真实记录：放弃草稿不能把它一起清掉
        tx.objectStore('records').put({
          id: 'e2e-real',
          createdAt: Date.now(),
          durationSec: 1,
          sampleHz: 30,
          series: { t: [0], f0: [120], rmsDb: [-30], f1: [500], f2: [1500] },
          stats: {},
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  });

  await page.reload();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  // 放弃需要二次确认：同一个按钮点两次
  const discardButton = dialog.getByRole('button').first();
  await discardButton.click();
  await discardButton.click();
  await expect(dialog).toBeHidden();

  // 草稿已清理：再次启动不应再弹
  await page.reload();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 10_000 });

  // 真实记录没有被草稿清理误删
  const kept = await page.evaluate(async () => new Promise<boolean>((resolve) => {
    const req = indexedDB.open('svt');
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction('records', 'readonly').objectStore('records').get('e2e-real');
      get.onsuccess = () => {
        resolve(Boolean(get.result));
        db.close();
      };
      get.onerror = () => resolve(false);
    };
    req.onerror = () => resolve(false);
  }));
  expect(kept).toBe(true);
});
