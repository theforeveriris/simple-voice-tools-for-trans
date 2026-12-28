import { test, expect, type Page } from '@playwright/test';
import type { AnalysisRecord } from '../src/types';

test('LAN 界面：无效应答提示，粘贴有效应答可连接', async ({ context, page: host }) => {
  test.setTimeout(120_000);
  const openData = async (page: Page) => {
    await page.addInitScript(() => localStorage.setItem('svt:onboarded', '1'));
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByText('Data', { exact: true }).first().click();
  };

  await openData(host);
  await host.getByRole('button', { name: 'Create invite', exact: true }).click();
  const offer = await host.locator('textarea[readonly]').inputValue();
  const connect = host.getByRole('button', { name: 'Connect', exact: true });
  const hostInput = host.getByPlaceholder('Paste connection text…');
  await expect(connect).toBeDisabled();
  await hostInput.fill(offer);
  await expect(connect).toBeDisabled();
  await expect(host.getByText('Invalid or incomplete connection text', { exact: false })).toBeVisible();

  const guest = await context.newPage();
  await openData(guest);
  await guest.getByRole('button', { name: 'Join', exact: true }).click();
  await guest.getByPlaceholder('Paste connection text…').fill(offer);
  await guest.getByRole('button', { name: 'Generate answer', exact: true }).click();
  const answer = await guest.locator('textarea[readonly]').inputValue();
  await hostInput.fill(`\n${answer}\n`);
  await expect(connect).toBeEnabled();
  await connect.click();
  await host.getByRole('button', { name: 'Sync both ways' }).click();
  await guest.getByRole('button', { name: 'Sync both ways' }).click();
  for (const page of [host, guest]) {
    await expect(page.getByRole('status').filter({ hasText: 'Sync complete' })).toBeVisible();
  }
});

for (const scenario of ['send', 'receive', 'both', 'reset'] as const) {
  test(`LAN ${scenario}: ${scenario === 'reset' ? '音频写入时重置，不再写记录' : '保留确认期间导入的记录，等待音频落库'}`, async ({ page }) => {
    await page.goto('/src/lib/sync/lanSync.ts');
    const result = await page.evaluate(async scenario => {
      const direction = scenario === 'reset' ? 'send' : scenario;
      const path = '/src/lib/sync/lanSync.ts';
      const { LanSyncSession, validSignal }: typeof import('../src/lib/sync/lanSync') = await import(path);
      const written: string[] = [];
      const done: string[] = [];
      const bytes = new Uint8Array(1500000).fill(42);
      let imported = false;
      const pair = ['a', 'b'].map(name => {
        let phase = 'idle';
        const session = new LanSyncSession({
          deviceName: name,
          onProgress(p) {
            phase = p.phase;
            if (phase === 'done') done.push(name);
          },
          getRecords: async () => [name, ...(name === 'a' || imported ? ['shared'] : [])].map(id => ({ id })) as AnalysisRecord[],
          getAudio: async () => new Blob([bytes]),
          putRecord: async r => { written.push(`${name}:${r.id}`); },
          putAudio: async (id, blob) => {
            if (scenario === 'reset') session.close();
            await new Promise(resolve => setTimeout(resolve, 50));
            written.push(`${name}:${id}:${blob.size}:${done.length}`);
          },
        });
        return { session, phase: () => phase };
      });
      const [a, b] = pair;
      const until = async (ready: () => boolean) => {
        const limit = Date.now() + 10000;
        while (!ready()) {
          if (Date.now() > limit || (scenario !== 'reset' && pair.some(p => p.phase() === 'error'))) throw Error(pair.map(p => p.phase()).join('/'));
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      };
      try {
        const offer = await a.session.createOffer();
        if (validSignal(offer, 'answer') || validSignal('{', 'offer')) throw Error('invalid signal accepted');
        await a.session.acceptAnswer(await b.session.acceptOffer(offer));
        await until(() => a.phase() === 'choose');
        a.session.choose(direction);
        await until(() => b.phase() === 'choose');
        if (written.length) throw Error('transfer before confirmation');
        imported = true;
        b.session.choose(direction === 'send' ? 'receive' : direction === 'receive' ? 'send' : 'both');
        await until(() => scenario === 'reset' ? written.length > 0 : done.length === 2);
        return written.sort();
      } finally {
        pair.forEach(p => p.session.close());
      }
    }, scenario);
    if (scenario === 'reset') {
      expect(result).toEqual(['b:a:1500000:0']);
      return;
    }
    expect(result).toEqual([
      ...(scenario !== 'send' ? ['a:b', 'a:b:1500000:0'] : []),
      ...(scenario !== 'receive' ? ['b:a', 'b:a:1500000:0'] : []),
    ]);
  });
}
