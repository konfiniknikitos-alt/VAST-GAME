import fs from 'node:fs';
import { test, expect } from '@playwright/test';

/**
 * VAST smoke + screenshot suite.
 * Produces screenshots/world.png, fp.png, vm.png, vm-combat.png
 * (consumed by tools/gpt-reviewer.mjs in CI).
 */

const SHOTS = 'screenshots';

async function boot(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto('/');
  await page.waitForFunction(() => window.VAST?.ready === true, null, { timeout: 150_000 });
  // Clean frames for screenshots; diagnostics stay available via window log.
  await page.evaluate(() => {
    window.VAST.setBootlogVisible(false);
    window.VAST.setLockVisible(false);
  });
  return errors;
}

test.describe.configure({ mode: 'serial' });

let errors = [];

test('game boots without errors', async ({ page }) => {
  errors = await boot(page);
  const stats = await page.evaluate(() => window.VAST.stats());
  expect(stats.drawCalls).toBeGreaterThan(0);
  expect(stats.triangles).toBeGreaterThan(1000);
  // Let a couple of frames render before reporting errors.
  await page.waitForTimeout(1200);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('world overview screenshot', async ({ page }) => {
  await boot(page);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/world.png` });
});

test('first-person gameplay screenshot', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.VAST.teleport(9, -7, 35);
    window.VAST.setAim(false);
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/fp.png` });
});

test('viewmodel lab screenshot (arms + weapon)', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.VAST.setMode('lab'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/vm.png` });

  // Runtime LBS readback — verify the GPU-side skinning matches expectations.
  const report = await page.evaluate(() => window.VAST.armsGripReport());
  console.log('ARMS REPORT:', JSON.stringify(report, null, 1));
  expect(report.dupNames).toBe(0);
  for (const side of ['L', 'R']) {
    expect(report.chains[side].EW).toBeCloseTo(report.chains[side].l2, 3);
  }
  for (const m of report.meshes) {
    expect(m.diag).toBeGreaterThan(0.2); // no mesh collapse in the render scene
    expect(m.diag).toBeLessThan(1.5);    // and nothing exploded
  }

  // Diagnostic variants to attribute viewmodel defects to a stage:
  // rest pose (no IK, no curl) / IK without finger curl.
  await page.evaluate(() => {
    window.VAST.setLockVisible(false);
    window.VAST.gripConfig({ restPose: true });
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/vm-diag-rest.png` });
  await page.evaluate(() => {
    window.VAST.gripConfig({ restPose: false, ikEnabled: true, fingerCurlScale: 0 });
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/vm-diag-nocurl.png` });
  await page.evaluate(() => window.VAST.gripConfig({ fingerCurlScale: 1 }));

  // Arms render-path diagnosis: flat green basic material reveals GEOMETRY
  // as-is (no textures/lighting); report enumerates materials/textures.
  const dbg = await page.evaluate(() => window.VAST.armDebug('flat'));
  console.log('ARMS DEBUG:', JSON.stringify(dbg, null, 1));
  fs.writeFileSync(`${SHOTS}/arms-debug.json`, JSON.stringify(dbg, null, 2));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/vm-diag-flat.png` });
  await page.evaluate(() => window.VAST.armDebug('restore'));
  const probe = await page.evaluate(() => window.VAST.armDebug('probe'));
  console.log('ARMS PROBE:', JSON.stringify(probe.probe));
  fs.writeFileSync(`${SHOTS}/arms-probe.json`, JSON.stringify(probe.probe, null, 2));
});

test('viewmodel combat + aim screenshot', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.VAST.setMode('game');
    window.VAST.setLockVisible(false); // sticky hide: clicks must not re-show it
    window.VAST.setAim(true);
    window.VAST.fire(3);
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => window.VAST.setLockVisible(false));
  await page.screenshot({ path: `${SHOTS}/vm-combat.png` });
  const stats = await page.evaluate(() => window.VAST.stats());
  expect(stats.drawCalls).toBeGreaterThan(0);
  expect(errors, errors.join('\n')).toEqual([]);
});
