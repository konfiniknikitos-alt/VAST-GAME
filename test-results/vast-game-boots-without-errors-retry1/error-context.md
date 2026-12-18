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
    - generic: "[16:06:07.305] модели рук/оружия…"
    - generic: "[16:06:07.378] progress 0KB pine_tree.glb"
    - generic: "[16:06:07.438] progress 0KB ak47_biohazard.glb"
    - generic: "[16:06:07.577] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[16:06:07.601] progress 0KB f374bd5c-fe63-4fc2-89fb-871f0efcb325"
    - generic: "[16:06:07.604] progress 0KB b3f20023-5c65-4591-afbc-6591209fb506"
    - generic: "[16:06:07.605] progress 0KB 52f3751c-7cc6-4426-a8fc-82e190d97e21"
    - generic: "[16:06:07.606] progress 0KB pine_tree.glb"
    - generic: "[16:06:07.661] progress 0KB d0e3d287-8fb8-4698-bd3f-4bd76dfd0d8c"
    - generic: "[16:06:07.675] progress 0KB e712723c-8e45-4888-923e-754be6569a57"
    - generic: "[16:06:07.691] progress 0KB cd2ef6d2-1134-4e25-91e1-49a1ef6e598a"
    - generic: "[16:06:07.705] progress 0KB 42693af0-0343-49fa-9423-e0de7eda34e9"
    - generic: "[16:06:07.716] progress 0KB 1c8aaee9-ab3d-443c-94f6-da175a507106"
    - generic: "[16:06:07.739] progress 0KB 9ea1d2db-e9f4-4057-b177-c58bb9396a6a"
    - generic: "[16:06:07.763] progress 0KB 0fc077d4-5744-4c7e-a28f-a0cb2f5f0c07"
    - generic: "[16:06:07.775] progress 0KB 45045f5b-234e-4c5b-b25d-ecf16f075244"
    - generic: "[16:06:07.795] progress 0KB 244ea215-db5b-4672-a15c-6f84a64d874a"
    - generic: "[16:06:07.808] progress 0KB b0878730-ab9c-4d1e-9120-da98e4af1450"
    - generic: "[16:06:07.812] progress 0KB b904b6e4-6d1c-46b2-9ba5-994fce1671d9"
    - generic: "[16:06:07.820] progress 0KB ef627e0f-f553-46ce-8af6-affb7599bb88"
    - generic: "[16:06:07.832] progress 0KB 423ba291-72a6-416e-a1b8-930fe4f15f07"
    - generic: "[16:06:07.847] progress 0KB 381feb18-96f1-4d10-89bd-789551743a49"
    - generic: "[16:06:07.859] progress 0KB bdabbe67-f4e0-4a9b-9f48-efc7d4996c9f"
    - generic: "[16:06:07.859] progress 0KB ak47_biohazard.glb"
    - generic: "[16:06:07.873] progress 0KB 65cc814d-f4ed-4b87-9577-83ae6c530300"
    - generic: "[16:06:07.913] progress 0KB ab55dd6d-df52-4cdb-b1f8-9d820489417d"
    - generic: "[16:06:07.923] progress 0KB 200aa8bf-fc3d-49c9-b669-f2f31bde32d3"
    - generic: "[16:06:07.926] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[16:06:07.927] модель оружия подключена"
    - generic: "[16:06:07.935] progress 0KB pine_tree 2.glb"
    - generic: "[16:06:07.959] progress 0KB e5c66a56-42a2-4330-9cf7-257871b707df"
    - generic: "[16:06:07.971] progress 0KB 5664f80d-a7ee-49eb-b5c6-1d20c54793bb"
    - generic: "[16:06:07.972] progress 0KB 236bf603-b198-46e4-97b5-39a6e72e1e5d"
    - generic: "[16:06:07.974] progress 0KB 4c151d8f-8d34-4625-8a2b-c67d5599ea8c"
    - generic: "[16:06:07.983] progress 0KB 6b2d6f25-51a7-420d-909b-fda831665a88"
    - generic: "[16:06:07.985] progress 0KB c8edd61c-5f01-40ed-a5a6-c0b02a496e46"
    - generic: "[16:06:07.986] progress 0KB pine_tree 2.glb"
    - generic: "[16:06:08.111] progress 0KB realtime_grass.glb"
    - generic: "[16:06:08.134] progress 0KB 296f8a34-4ad1-4623-9d7b-086bd616201d"
    - generic: "[16:06:08.141] progress 0KB a5e1dd62-1b3a-429c-8b99-e6b10e3ff3f4"
    - generic: "[16:06:08.147] progress 0KB 2cc74211-82ed-40fa-b21f-1ac981978a61"
    - generic: "[16:06:08.216] progress 0KB c5d940b2-46bc-4618-be15-512d4fe33203"
    - generic: "[16:06:08.220] progress 0KB realtime_grass.glb"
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