// Temporary: pictures of the new screens, to look at them.
import { expect, test } from '@playwright/test';
import type { Employee, Snapshot } from '@agentverse/shared';

test('pictures', async ({ browser }) => {
  test.setTimeout(900_000);
  const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  await context.addInitScript(() => {
    if (window.top === window && !localStorage.getItem('agentverse.prefs')) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality: 'medium', adaptive: false, introSeen: 0, speak: false }));
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  const shot = async (name: string) => {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `e2e/shots/${name}.png` });
  };
  const tryStep = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      problems.push(`${name}: ${String(e).slice(0, 600)}`);
      await page.screenshot({ path: `e2e/shots/failed-${name}.png` });
    }
  };
  const lit = () => page.waitForFunction(() => document.documentElement.dataset.scene === 'ready', null, { timeout: 120_000 });
  const state = async (): Promise<Snapshot> => (await context.request.get('/api/state')).json();
  const leads = async (): Promise<Employee[]> => (await state()).employees.filter((e) => e.role === 'lead');

  await page.goto('/');
  await page.getByLabel('Your name').fill('Robin');
  await page.getByLabel('Company name').fill('Northwind Labs');
  await page.getByLabel('User name').fill('robin');
  await page.getByLabel('Password').fill('correct horse battery');
  await shot('01-gate');
  await page.getByRole('button', { name: 'Open the office' }).click();
  await lit();
  await expect(page.getByRole('region', { name: 'How to move' })).toBeVisible();
  await page.waitForTimeout(8000);
  await shot('02-welcome');
  await page.getByRole('button', { name: 'Look around' }).click();
  await shot('03-office');
  console.log('leads', JSON.stringify((await leads()).map((e) => [e.name, e.provider])));

  await tryStep('front-desk', async () => {
    const lead = (await leads()).find((e) => e.provider === 'gemini')!;
    await page.getByRole('region', { name: 'Employees' }).getByRole('button', { name: new RegExp(`^${lead.name}`) }).click();
    await page.getByRole('dialog', { name: `${lead.name}'s file`, exact: true }).getByRole('button', { name: 'Close', exact: true }).click();
    await shot('04-front-desk');
    await page.keyboard.press('KeyM');
    await shot('05-overview');
    await page.keyboard.press('KeyM');
  });

  await tryStep('chat', async () => {
    const lead = (await leads()).find((e) => e.provider === 'openai')!;
    await page.getByRole('region', { name: 'Employees' }).getByRole('button', { name: new RegExp(`^${lead.name}`) }).click();
    const box = page.getByLabel(`Message to ${lead.name}`, { exact: true });
    await box.fill('How should we roll this out?');
    await box.press('Enter');
    await expect(page.getByRole('dialog', { name: `${lead.name}'s file`, exact: true }).getByRole('log')).toContainText('pilot', { timeout: 60_000 });
    await shot('06-chat-openai');
    await box.fill('/');
    await shot('07-slash-commands');
    await box.fill('');
    await page.getByRole('dialog', { name: `${lead.name}'s file`, exact: true }).getByRole('button', { name: 'Close', exact: true }).click();
  });

  await tryStep('council', async () => {
    await page.goto('/desk/meetings');
    await page.getByRole('button', { name: 'Ask a council' }).click();
    const form = page.getByRole('dialog').filter({ hasText: 'Council' }).last();
    await form.getByRole('textbox').first().fill('Should we ship the new checkout this week?');
    await shot('08-council-form');
    await page.keyboard.press('Control+Enter');
    await form.getByRole('button', { name: /Ask|Start|Call/ }).last().click();
    await page.waitForTimeout(12_000);
    await shot('09-council-answers');
  });

  for (const [name, url] of [['10-floor', '/desk/floor'], ['11-sessions', '/desk/sessions'], ['12-settings', '/desk/settings'], ['13-usage', '/desk/usage']] as const) {
    await tryStep(name, async () => {
      await page.goto(url);
      await shot(name);
    });
  }
  await tryStep('search', async () => {
    await page.goto('/desk/sessions');
    await page.getByLabel('Find a session').fill('roll this out');
    await page.waitForTimeout(1500);
    await shot('14-search');
  });
  await tryStep('portraits', async () => {
    await page.goto('/desk/floor');
    await page.screenshot({ path: 'e2e/shots/15-floor-full.png', fullPage: true });
  });
  console.log('problems', JSON.stringify(problems, null, 1));
  await context.close();
});
