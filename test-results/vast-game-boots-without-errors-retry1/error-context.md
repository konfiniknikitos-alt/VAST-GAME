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
    - generic: "[15:58:52.643] модели рук/оружия…"
    - generic: "[15:58:52.732] progress 0KB pine_tree.glb"
    - generic: "[15:58:52.801] progress 0KB ak47_biohazard.glb"
    - generic: "[15:58:52.856] progress 0KB c64cce70-e06a-453d-89d8-46cc87035a1b"
    - generic: "[15:58:52.904] progress 0KB b418d841-fe34-485e-8259-5f5b6aca8b1a"
    - generic: "[15:58:52.905] progress 0KB 5a45171c-1d29-4b03-b864-efc203a88103"
    - generic: "[15:58:52.906] progress 0KB pine_tree.glb"
    - generic: "[15:58:52.936] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[15:58:52.977] progress 0KB 00695aef-413e-4652-9b13-64ca2362a22b"
    - generic: "[15:58:53.011] progress 0KB 1659452e-7fda-4a1a-bb95-e0b86e6d4c46"
    - generic: "[15:58:53.036] progress 0KB 402862ed-6f28-4156-aa71-260089767bf1"
    - generic: "[15:58:53.056] progress 0KB a08be75a-9775-422d-8d20-bbf35f8667ac"
    - generic: "[15:58:53.073] progress 0KB 2061b938-8a39-4a70-9f5e-2c5c638618a5"
    - generic: "[15:58:53.085] progress 0KB 05e13179-bc3a-441a-a24c-e958be286e7f"
    - generic: "[15:58:53.102] progress 0KB 92e82924-a6ea-4c58-b068-c2b3dded4b35"
    - generic: "[15:58:53.115] progress 0KB 79be3ce5-bc35-4f11-9d74-84bad66f447f"
    - generic: "[15:58:53.127] progress 0KB efdc9626-feee-4d37-9c7c-b2c266e0b1c5"
    - generic: "[15:58:53.141] progress 0KB aa89e674-42cf-4717-9127-e88ef4962a75"
    - generic: "[15:58:53.144] progress 0KB be7a63fa-2f05-4bff-aaa5-a6e48a065857"
    - generic: "[15:58:53.148] progress 0KB 6531a8f8-2861-46f3-9005-4bd395d54a38"
    - generic: "[15:58:53.177] progress 0KB c45ad7f7-6c11-4ca3-9898-c27b51253c7e"
    - generic: "[15:58:53.193] progress 0KB dcd69ce7-bfd1-452c-9fbc-0d370b40274a"
    - generic: "[15:58:53.216] progress 0KB 33480d0f-15b9-49f6-8bbd-133d875bcd9e"
    - generic: "[15:58:53.217] progress 0KB ak47_biohazard.glb"
    - generic: "[15:58:53.226] progress 0KB 4bcfa931-6fc3-4681-af5d-18abc99f8352"
    - generic: "[15:58:53.231] progress 0KB pine_tree 2.glb"
    - generic: "[15:58:53.260] progress 0KB efc8ebf5-f703-4464-889f-c84c323cea6b"
    - generic: "[15:58:53.265] progress 0KB 6ddb8981-5599-4994-b8de-c3e93a7f6983"
    - generic: "[15:58:53.274] progress 0KB ebf5e185-c07c-4910-947c-498f8bc202c6"
    - generic: "[15:58:53.287] progress 0KB 705b85d8-6661-40cb-9af0-2900a09b34bf"
    - generic: "[15:58:53.305] progress 0KB a0fa4cce-19d5-445a-9dc2-b7057d5a4d75"
    - generic: "[15:58:53.308] progress 0KB b55537a6-2983-480b-b1c3-975fb72e668c"
    - generic: "[15:58:53.312] progress 0KB b046f0ac-429d-460e-8c19-1a7c9936499d"
    - generic: "[15:58:53.312] progress 0KB pine_tree 2.glb"
    - generic: "[15:58:53.329] progress 0KB 742089fc-582d-4eac-82eb-d1accbb6889f"
    - generic: "[15:58:53.330] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[15:58:53.330] модель оружия подключена"
    - generic: "[15:58:53.452] progress 0KB realtime_grass.glb"
    - generic: "[15:58:53.475] progress 0KB 4aa3538e-d684-4de7-b91f-1fd897cb5aa1"
    - generic: "[15:58:53.483] progress 0KB 5aec854c-c85a-4c3f-917d-ba5766d47773"
    - generic: "[15:58:53.489] progress 0KB f6fcf496-2877-4d2a-b059-3403febf8640"
    - generic: "[15:58:53.553] progress 0KB 90cf5771-6b0a-4222-b393-58b9a0b389cf"
    - generic: "[15:58:53.557] progress 0KB realtime_grass.glb"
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