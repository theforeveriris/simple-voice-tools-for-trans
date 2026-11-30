/**
 * 伪装空间安全边界回归测试。
 *
 * 自定义伪装代码必须跑在「无 same-origin」的沙箱 iframe 里，且断网；
 * 锁定入口由应用本体渲染在 iframe 之外。任何一条被未来重构悄悄放开，
 * 都会在这里失败——这是「诱饵不碰真实数据」的机器契约。
 */

import { expect, test } from '@playwright/test';

const CUSTOM_HTML = '<h1 id="title">Decoy</h1><p id="probe">probing…</p>';
const CUSTOM_JS = `
(async () => {
  const out = [];
  try { void parent.document.body; out.push('parent:open'); } catch { out.push('parent:blocked'); }
  try { void localStorage.length; out.push('storage:open'); } catch { out.push('storage:blocked'); }
  try { await fetch('https://example.com', { mode: 'no-cors' }); out.push('network:open'); } catch { out.push('network:blocked'); }
  document.getElementById('probe').textContent = out.join(',');
})();
`;

test('decoy space: custom code is sandboxed, offline and lockable from the app shell', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    window.localStorage.setItem('svt:onboarded', '1');
    window.localStorage.setItem(
      'svt:settings:v1',
      JSON.stringify({ state: { settings: { language: 'en' } }, version: 0 }),
    );
  });
  await page.goto('/?demo=1', { waitUntil: 'domcontentloaded' });

  // 直接注入锁配置（比走五步 UI 快且稳定）：真实 PIN 123456 / 第二 PIN 111111
  await page.evaluate(async ({ html, js }) => {
    const { hashSecret } = await import('/src/lib/security/crypto.ts');
    const { saveSecurityConfig } = await import('/src/lib/security/store.ts');
    await saveSecurityConfig({
      version: 1,
      enabled: true,
      pin: await hashSecret('123456'),
      recovery: null,
      biometric: { android: 'none', web: false, windows: false },
      privacy: { backgroundMask: true, secureScreen: false },
      discreet: { preset: 'normal' },
      duress: { pin: await hashSecret('111111'), wipe: false },
      decoyLook: {
        template: 'custom',
        title: '',
        subtitle: '',
        items: [],
        code: { html, css: 'body{background:#faf7f2;color:#222;padding:24px}', js },
        hideLock: false,
      },
      updatedAt: Date.now(),
    });
  }, { html: CUSTOM_HTML, js: CUSTOM_JS });

  await page.reload();
  for (const digit of ['1', '1', '1', '1', '1', '1']) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }

  const iframe = page.locator('iframe[sandbox]');
  await expect(iframe).toBeVisible({ timeout: 20_000 });

  // 沙箱：只允许脚本，不允许同源（否则能读父页 IndexedDB / localStorage）
  const sandbox = await iframe.getAttribute('sandbox');
  expect(sandbox).toContain('allow-scripts');
  expect(sandbox).not.toContain('allow-same-origin');

  const frame = page.frameLocator('iframe[sandbox]');
  await expect(frame.locator('#title')).toHaveText('Decoy');

  // 探针：父页 DOM / 存储 / 网络全部不可用
  await expect(frame.locator('#probe')).toHaveText(
    'parent:blocked,storage:blocked,network:blocked',
    { timeout: 15_000 },
  );

  // 锁定入口在 iframe 之外（应用本体），用户代码删不掉
  await expect(page.getByRole('button', { name: 'Lock app' })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Lock app' })).toHaveCount(0);
});