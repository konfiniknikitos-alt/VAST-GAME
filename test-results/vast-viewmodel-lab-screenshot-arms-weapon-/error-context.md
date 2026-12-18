# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: vast.spec.js >> viewmodel lab screenshot (arms + weapon)
- Location: tests/e2e/vast.spec.js:55:1

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: 0
Received: 3
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic:
    - generic:
      - generic: 30 / 90
      - generic: AK-47
    - generic: WASD движение · SHIFT бег · SPACE прыжок · ЛКМ огонь · ПКМ прицел · R перезарядка · H оружие
```

# Test source

```ts
  1   | import { test, expect } from '@playwright/test';
  2   | 
  3   | /**
  4   |  * VAST smoke + screenshot suite.
  5   |  * Produces screenshots/world.png, fp.png, vm.png, vm-combat.png
  6   |  * (consumed by tools/gpt-reviewer.mjs in CI).
  7   |  */
  8   | 
  9   | const SHOTS = 'screenshots';
  10  | 
  11  | async function boot(page) {
  12  |   const errors = [];
  13  |   page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  14  |   page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  15  |   await page.goto('/');
  16  |   await page.waitForFunction(() => window.VAST?.ready === true, null, { timeout: 150_000 });
  17  |   // Clean frames for screenshots; diagnostics stay available via window log.
  18  |   await page.evaluate(() => {
  19  |     window.VAST.setBootlogVisible(false);
  20  |     window.VAST.setLockVisible(false);
  21  |   });
  22  |   return errors;
  23  | }
  24  | 
  25  | test.describe.configure({ mode: 'serial' });
  26  | 
  27  | let errors = [];
  28  | 
  29  | test('game boots without errors', async ({ page }) => {
  30  |   errors = await boot(page);
  31  |   const stats = await page.evaluate(() => window.VAST.stats());
  32  |   expect(stats.drawCalls).toBeGreaterThan(0);
  33  |   expect(stats.triangles).toBeGreaterThan(1000);
  34  |   // Let a couple of frames render before reporting errors.
  35  |   await page.waitForTimeout(1200);
  36  |   expect(errors, errors.join('\n')).toEqual([]);
  37  | });
  38  | 
  39  | test('world overview screenshot', async ({ page }) => {
  40  |   await boot(page);
  41  |   await page.waitForTimeout(1500);
  42  |   await page.screenshot({ path: `${SHOTS}/world.png` });
  43  | });
  44  | 
  45  | test('first-person gameplay screenshot', async ({ page }) => {
  46  |   await boot(page);
  47  |   await page.evaluate(() => {
  48  |     window.VAST.teleport(9, -7, 35);
  49  |     window.VAST.setAim(false);
  50  |   });
  51  |   await page.waitForTimeout(1200);
  52  |   await page.screenshot({ path: `${SHOTS}/fp.png` });
  53  | });
  54  | 
  55  | test('viewmodel lab screenshot (arms + weapon)', async ({ page }) => {
  56  |   await boot(page);
  57  |   await page.evaluate(() => window.VAST.setMode('lab'));
  58  |   await page.waitForTimeout(800);
  59  |   await page.screenshot({ path: `${SHOTS}/vm.png` });
  60  | 
  61  |   // Runtime LBS readback — verify the GPU-side skinning matches expectations.
  62  |   const report = await page.evaluate(() => window.VAST.armsGripReport());
  63  |   console.log('ARMS REPORT:', JSON.stringify(report, null, 1));
> 64  |   expect(report.dupNames).toBe(0);
      |                           ^ Error: expect(received).toBe(expected) // Object.is equality
  65  |   for (const side of ['L', 'R']) {
  66  |     expect(report.chains[side].EW).toBeCloseTo(report.chains[side].l2, 3);
  67  |   }
  68  |   for (const m of report.meshes) {
  69  |     expect(m.diag).toBeGreaterThan(0.2); // no mesh collapse in the render scene
  70  |     expect(m.diag).toBeLessThan(1.5);    // and nothing exploded
  71  |   }
  72  | 
  73  |   // Diagnostic variants to attribute viewmodel defects to a stage:
  74  |   // rest pose (no IK, no curl) / IK without finger curl.
  75  |   await page.evaluate(() => {
  76  |     window.VAST.setLockVisible(false);
  77  |     window.VAST.gripConfig({ restPose: true });
  78  |   });
  79  |   await page.waitForTimeout(400);
  80  |   await page.screenshot({ path: `${SHOTS}/vm-diag-rest.png` });
  81  |   await page.evaluate(() => {
  82  |     window.VAST.gripConfig({ restPose: false, ikEnabled: true, fingerCurlScale: 0 });
  83  |   });
  84  |   await page.waitForTimeout(400);
  85  |   await page.screenshot({ path: `${SHOTS}/vm-diag-nocurl.png` });
  86  |   await page.evaluate(() => window.VAST.gripConfig({ fingerCurlScale: 1 }));
  87  | });
  88  | 
  89  | test('viewmodel combat + aim screenshot', async ({ page }) => {
  90  |   await boot(page);
  91  |   await page.evaluate(() => {
  92  |     window.VAST.setMode('game');
  93  |     window.VAST.setLockVisible(false); // sticky hide: clicks must not re-show it
  94  |     window.VAST.setAim(true);
  95  |     window.VAST.fire(3);
  96  |   });
  97  |   await page.waitForTimeout(700);
  98  |   await page.evaluate(() => window.VAST.setLockVisible(false));
  99  |   await page.screenshot({ path: `${SHOTS}/vm-combat.png` });
  100 |   const stats = await page.evaluate(() => window.VAST.stats());
  101 |   expect(stats.drawCalls).toBeGreaterThan(0);
  102 |   expect(errors, errors.join('\n')).toEqual([]);
  103 | });
  104 | 
```