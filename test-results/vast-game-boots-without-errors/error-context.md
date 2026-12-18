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
    - generic: "[16:03:36.335] модели рук/оружия…"
    - generic: "[16:03:36.415] progress 0KB pine_tree.glb"
    - generic: "[16:03:36.480] progress 0KB ak47_biohazard.glb"
    - generic: "[16:03:36.576] progress 0KB 133bc113-9bfc-4d42-9bac-3fe90221b84c"
    - generic: "[16:03:36.583] progress 0KB 331a6a02-f0c7-4deb-8c82-942defc193a6"
    - generic: "[16:03:36.591] progress 0KB 07495d04-1ab3-46fe-9a39-54d27d2cccdd"
    - generic: "[16:03:36.593] progress 0KB pine_tree.glb"
    - generic: "[16:03:36.675] progress 0KB cd341d54-dce4-4390-a876-050d34e262b6"
    - generic: "[16:03:36.689] progress 0KB f8ee2167-c781-4fed-a23a-807428261ad5"
    - generic: "[16:03:36.701] progress 0KB 47f52794-d40a-4725-a1d6-a1780daa9266"
    - generic: "[16:03:36.713] progress 0KB c26ecede-9011-42b4-8e21-2c0f7d1d2310"
    - generic: "[16:03:36.733] progress 0KB 6da99304-148e-484c-993f-ebe70eea0a1b"
    - generic: "[16:03:36.747] progress 0KB a84f0016-331c-4c5f-ad39-34d1404b125e"
    - generic: "[16:03:36.763] progress 0KB 4582814f-f523-4ffb-b57f-a72757d46b10"
    - generic: "[16:03:36.807] progress 0KB c0b1b574-81cf-443c-9749-16d231516b6a"
    - generic: "[16:03:36.815] progress 0KB 39d7a0e4-f3f8-46e5-8744-507d88ce839a"
    - generic: "[16:03:36.828] progress 0KB f7a9570e-2ad1-45b4-a711-2ca0876d3a36"
    - generic: "[16:03:36.838] progress 0KB 9d91fdc0-95ee-468d-a898-7e8c8d57d803"
    - generic: "[16:03:36.849] progress 0KB e9d4a965-b368-42a6-ad76-9dbde7a8858f"
    - generic: "[16:03:36.849] progress 0KB ak47_biohazard.glb"
    - generic: "[16:03:36.864] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[16:03:36.920] progress 0KB 85b5bfbc-ac9f-42d8-9bf8-4ddb2b483dd2"
    - generic: "[16:03:36.922] progress 0KB 9464e524-4527-4820-b72c-fa7592784b6e"
    - generic: "[16:03:36.927] progress 0KB pine_tree 2.glb"
    - generic: "[16:03:36.950] progress 0KB 280a3ff0-1440-4846-9367-3aa2f2b55527"
    - generic: "[16:03:36.954] progress 0KB 7558e6af-eec1-4dd3-b883-aa9b02824456"
    - generic: "[16:03:36.974] progress 0KB ef894842-eb7e-41b9-851c-c70bfdf4f566"
    - generic: "[16:03:36.975] progress 0KB 80a58590-5c13-4307-bf7a-3cf440548ff9"
    - generic: "[16:03:36.980] progress 0KB 679af305-3deb-42a0-8d00-f4b3c1f85b97"
    - generic: "[16:03:36.987] progress 0KB a24e5817-a465-4bf8-be0f-68090ef971d7"
    - generic: "[16:03:36.999] progress 0KB f2b6df76-fd46-48b8-9eac-7fe9cda1e9b5"
    - generic: "[16:03:37.002] progress 0KB 5c50d256-6c30-4aae-8ebf-83e66c2ad720"
    - generic: "[16:03:37.002] progress 0KB pine_tree 2.glb"
    - generic: "[16:03:37.044] progress 0KB ecad09be-f1b3-4608-9947-5b1104d793f5"
    - generic: "[16:03:37.066] progress 0KB b2eec7ef-3a73-489b-a018-bc42c19ea84a"
    - generic: "[16:03:37.068] progress 0KB free_fps_arms_gameready_-_rigged.glb"
    - generic: "[16:03:37.068] модель оружия подключена"
    - generic: "[16:03:37.161] progress 0KB realtime_grass.glb"
    - generic: "[16:03:37.227] progress 0KB 0eb46cb8-3a3a-4870-8a7c-c436771081fc"
    - generic: "[16:03:37.234] progress 0KB e54350d9-c5a5-4170-b1bb-4669cb9589fd"
    - generic: "[16:03:37.239] progress 0KB 9928ea55-d22c-4886-a889-47b6519415b4"
    - generic: "[16:03:37.254] progress 0KB 8fde48a7-70b5-43a2-b166-cedab524c510"
    - generic: "[16:03:37.257] progress 0KB realtime_grass.glb"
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