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
    - generic: "[15:56:21.686] модели рук/оружия…"
    - generic: "[15:56:21.774] progress 0KB pine_tree.glb"
    - generic: "[15:56:21.833] progress 0KB ak47_biohazard.glb"
    - generic: "[15:56:21.875] progress 0KB e030dd88-2f07-48b2-9681-ebfb54c9348b"
    - generic: "[15:56:21.882] progress 0KB ffb49b38-38d1-417d-9816-c9626ae3c8b1"
    - generic: "[15:56:21.884] progress 0KB 80d8b064-06b5-4177-853b-f39c107686d7"
    - generic: "[15:56:21.884] progress 0KB pine_tree.glb"
    - generic: "[15:56:21.948] progress 0KB b4c0d7dd-c586-4dd1-a824-ccafbe5f6d0e"
    - generic: "[15:56:21.965] progress 0KB 046de2e4-b013-4d40-8716-c6e3306dba7f"
    - generic: "[15:56:21.978] progress 0KB 9a56a677-3975-407a-a6c7-bd885f9d6a6b"
    - generic: "[15:56:21.998] progress 0KB 647b6c81-9064-404c-8a86-87afbb8abfc7"
    - generic: "[15:56:22.060] progress 0KB 41cd411e-a4fb-4579-ba6c-41a1f239fe11"
    - generic: "[15:56:22.072] progress 0KB 076fae66-2099-42c4-845f-03effaee00ac"
    - generic: "[15:56:22.084] progress 0KB f21cd813-e220-44a4-9d74-0081fb58eecd"
    - generic: "[15:56:22.096] progress 0KB 6b6df842-6b4e-47cc-a0b6-127e4fb803c3"
    - generic: "[15:56:22.117] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[15:56:22.144] progress 0KB fcf74daf-093f-49c5-b9b1-eb24983ae32e"
    - generic: "[15:56:22.153] progress 0KB 01d8c4c8-0704-4212-96f6-2cd7266ae558"
    - generic: "[15:56:22.163] progress 0KB 557b5dc5-44db-4a5e-a9af-f28cd6cae542"
    - generic: "[15:56:22.172] progress 0KB 194b249f-8bb0-43a7-8d2d-ee075cfaa30c"
    - generic: "[15:56:22.172] progress 0KB ak47_biohazard.glb"
    - generic: "[15:56:22.215] progress 0KB pine_tree 2.glb"
    - generic: "[15:56:22.233] progress 0KB 26ba7104-e18b-4a79-bf04-ec82b74a9ce5"
    - generic: "[15:56:22.238] progress 0KB 686fbc34-7e4b-4f97-9503-32b94de9fe81"
    - generic: "[15:56:22.240] progress 0KB c37eab43-858b-4260-a7e6-158593bf4ded"
    - generic: "[15:56:22.257] progress 0KB 76cdaafa-d4e7-4369-8c10-e64523763e15"
    - generic: "[15:56:22.278] progress 0KB 5c03de44-f594-4992-a145-5028b66f5493"
    - generic: "[15:56:22.282] progress 0KB 443ba9c1-e1f2-4c7c-83df-3efcdfdfa99a"
    - generic: "[15:56:22.300] progress 0KB 58cd489d-0237-4641-bba7-73184a0fbc33"
    - generic: "[15:56:22.303] progress 0KB f904817f-8678-408e-8f6a-6ec3682b91f3"
    - generic: "[15:56:22.307] progress 0KB f99729d1-4e43-4504-aadf-e4746800e4f2"
    - generic: "[15:56:22.313] progress 0KB 429980b8-f939-4891-b574-8da6b9d790bd"
    - generic: "[15:56:22.316] progress 0KB 3ebec5b8-cf94-4d98-82e6-4472fa463bac"
    - generic: "[15:56:22.316] progress 0KB pine_tree 2.glb"
    - generic: "[15:56:22.335] progress 0KB acd8e179-03c0-4605-b716-4075ec337956"
    - generic: "[15:56:22.336] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[15:56:22.336] модель оружия подключена"
    - generic: "[15:56:22.463] progress 0KB realtime_grass.glb"
    - generic: "[15:56:22.485] progress 0KB b73260df-9dc8-45d2-9043-153b66436f11"
    - generic: "[15:56:22.496] progress 0KB e0bed33d-02ce-43e2-ac1a-583706db704e"
    - generic: "[15:56:22.501] progress 0KB 76f78e3c-c28e-4f4f-93f0-272b41411c3c"
    - generic: "[15:56:22.508] progress 0KB b51a1040-0e94-4f3c-bcfd-6c9b8828923a"
    - generic: "[15:56:22.512] progress 0KB realtime_grass.glb"
  - generic:
    - generic:
      - heading "VAST" [level=1]
      - generic: "ошибка загрузки: Cannot read properties of undefined (reading 'updateWorldMatrix')"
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