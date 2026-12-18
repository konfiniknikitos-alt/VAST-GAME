# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: vast.spec.js >> game boots without errors
- Location: tests/e2e/vast.spec.js:24:1

# Error details

```
TimeoutError: page.waitForFunction: Timeout 150000ms exceeded.
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic:
    - generic:
      - heading "VAST" [level=1]
      - generic: загрузка realtime_grass.glb…
```

# Test source

```ts
  1  | import { test, expect } from '@playwright/test';
  2  | 
  3  | /**
  4  |  * VAST smoke + screenshot suite.
  5  |  * Produces screenshots/world.png, fp.png, vm.png, vm-combat.png
  6  |  * (consumed by tools/gpt-reviewer.mjs in CI).
  7  |  */
  8  | 
  9  | const SHOTS = 'screenshots';
  10 | 
  11 | async function boot(page) {
  12 |   const errors = [];
  13 |   page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  14 |   page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  15 |   await page.goto('/');
> 16 |   await page.waitForFunction(() => window.VAST?.ready === true, null, { timeout: 150_000 });
     |              ^ TimeoutError: page.waitForFunction: Timeout 150000ms exceeded.
  17 |   return errors;
  18 | }
  19 | 
  20 | test.describe.configure({ mode: 'serial' });
  21 | 
  22 | let errors = [];
  23 | 
  24 | test('game boots without errors', async ({ page }) => {
  25 |   errors = await boot(page);
  26 |   const stats = await page.evaluate(() => window.VAST.stats());
  27 |   expect(stats.drawCalls).toBeGreaterThan(0);
  28 |   expect(stats.triangles).toBeGreaterThan(1000);
  29 |   // Let a couple of frames render before reporting errors.
  30 |   await page.waitForTimeout(1200);
  31 |   expect(errors, errors.join('\n')).toEqual([]);
  32 | });
  33 | 
  34 | test('world overview screenshot', async ({ page }) => {
  35 |   await boot(page);
  36 |   await page.waitForTimeout(1500);
  37 |   await page.screenshot({ path: `${SHOTS}/world.png` });
  38 | });
  39 | 
  40 | test('first-person gameplay screenshot', async ({ page }) => {
  41 |   await boot(page);
  42 |   await page.evaluate(() => {
  43 |     window.VAST.teleport(9, -7, 35);
  44 |     window.VAST.setAim(false);
  45 |   });
  46 |   await page.waitForTimeout(1200);
  47 |   await page.screenshot({ path: `${SHOTS}/fp.png` });
  48 | });
  49 | 
  50 | test('viewmodel lab screenshot (arms + weapon)', async ({ page }) => {
  51 |   await boot(page);
  52 |   await page.evaluate(() => window.VAST.setMode('lab'));
  53 |   await page.waitForTimeout(800);
  54 |   await page.screenshot({ path: `${SHOTS}/vm.png` });
  55 | });
  56 | 
  57 | test('viewmodel combat + aim screenshot', async ({ page }) => {
  58 |   await boot(page);
  59 |   await page.evaluate(() => {
  60 |     window.VAST.setMode('game');
  61 |     window.VAST.setAim(true);
  62 |     window.VAST.fire(3);
  63 |   });
  64 |   await page.waitForTimeout(700);
  65 |   await page.screenshot({ path: `${SHOTS}/vm-combat.png` });
  66 |   const stats = await page.evaluate(() => window.VAST.stats());
  67 |   expect(stats.drawCalls).toBeGreaterThan(0);
  68 |   expect(errors, errors.join('\n')).toEqual([]);
  69 | });
  70 | 
```