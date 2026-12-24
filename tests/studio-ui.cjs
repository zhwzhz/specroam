const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const { createServer } = require('node:net');
const assert = require('node:assert/strict');
async function main() {
  const root = resolve('reports');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'ui-test-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const base = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, ['dist/packages/studio/server.js'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, SPECROAM_STUDIO_PORT: String(port), SPECROAM_STUDIO_DIR: dir },
  });
  let browser;
  try {
    await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    const denied = await fetch(base + '/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(denied.status, 403);
    browser = await chromium.launch({
      channel: process.env.SPECROAM_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chromium'),
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
      if (r.status() >= 400 && !(r.url().endsWith('/api/flows/check') && r.status() === 400))
        errors.push([r.url(), r.status()]);
    });
    await page.goto(base);
    assert.match(await page.title(), /SpecRoam Studio.*漫测/);
    assert.equal(await page.locator('.brand strong').textContent(), 'SpecRoam');
    await require('./editor-ui.cjs')(page);
    await require('./agent-ui.cjs')(page);
    const state = async () => await (await fetch(base + '/api/state')).json();
    const click = (a, scope = '') =>
      page
        .locator(scope + ' [data-do="' + a + '"]')
        .first()
        .click();
    const wait = async (action) => {
      const selector = 'dialog[open] [data-do="' + action + '"]';
      try {
        await page.waitForSelector(selector, { timeout: 60000 });
      } catch (e) {
        console.log((await state()).activity);
        throw e;
      }
    };
    const record = async (layout) => {
      await click('record');
      await page.selectOption('#layout', layout);
      await page.selectOption('#model', 'mock');
      await click('start');
      await wait('verify');
    };
    const approve = async () => {
      await click('verify', 'dialog');
      await wait('confirm-approve');
      // An order mismatch on its own does not prove that the other fields were correct.
      const candidate = (await state()).revisions[0];
      const path = join(dir, candidate.check.negative, 'result.json');
      const backup = readFileSync(path);
      const edited = JSON.parse(backup);
      edited.events.find((e) => e.kind === 'assert.observed').payload.shop.currency = 'USD';
      writeFileSync(path, JSON.stringify(edited));
      try {
        const token = await page.locator('meta[name=specroam-session]').getAttribute('content');
        const response = await fetch(base + '/api/review', {
          method: 'POST',
          headers: { origin: base, 'content-type': 'application/json', 'x-specroam-session': token },
          body: JSON.stringify({ id: candidate.id, action: 'approve', expected: candidate.parent }),
        });
        assert.equal(response.status, 400);
        assert.equal((await response.json()).error, 'EVIDENCE_INCOMPLETE');
      } finally {
        writeFileSync(path, backup);
      }
      await click('confirm-approve', 'dialog');
      await click('apply', 'dialog');
      await page.waitForSelector('dialog[open]', { state: 'hidden' });
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('批准'));
    };
    await record('renamed');
    await approve();
    const release = (await state()).revisions[0];
    assert.equal(release.active, true);
    assert.equal(release.bindings.locate.key, 'review-v2');
    await click('replay', 'main');
    await page.selectOption('#layout', 'moved');
    await click('start');
    await wait('step');
    assert.equal((await state()).runs[0].modelCalls, 0);
    await page.keyboard.press('Escape');
    await click('revision', '.repair');
    await page.locator('dialog .modalfoot [data-do=run]').click();
    await page.waitForSelector('dialog .pin');
    await page.waitForFunction(() => document.querySelector('dialog .frame img')?.naturalWidth > 0);
    await page.keyboard.press('Escape');
    await record('seller-renamed');
    await approve();
    const updated = (await state()).revisions[0];
    assert.equal(updated.parent, release.id);
    assert.notEqual(updated.bindings.shop.key, 'search');
    await page.click('nav [data-id=versions]');
    await page.click('.revision [data-id="' + release.id + '"]');
    await click('confirm-rollback');
    await click('apply', 'dialog');
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('回滚'));
    assert.equal((await state()).revisions.find((r) => r.active).id, release.id);
    await record('renamed');
    await click('confirm-reject');
    await click('apply', 'dialog');
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('驳回'));
    assert.equal((await state()).revisions[0].status, 'rejected');
    await page.click('nav [data-id=runs]');
    await page.fill('#search', release.runId);
    assert.equal(await page.locator('tbody tr').count(), 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await click('menu');
    await page.click('nav [data-id=history]');
    await page.waitForSelector('tbody tr');
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
    assert.deepEqual(errors, []);
    console.log('Studio UI passed. Evidence:', dir);
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
