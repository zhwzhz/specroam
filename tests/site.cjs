const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync, readdirSync } = require('node:fs');
const { createServer } = require('node:http');
const { extname, join } = require('node:path');
const { parse } = require('yaml');

// Mirror the Pages project prefix. Only serve files listed under docs.
async function serve() {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.yaml': 'application/yaml',
  };
  const files = new Map();
  for (const file of readdirSync('docs', { recursive: true })) {
    if (types[extname(file)]) files.set('/specroam/' + file.replaceAll('\\', '/'), file);
  }
  files.set('/specroam/', 'index.html');
  const server = createServer((req, res) => {
    const file = files.get(req.url.split('?')[0]);
    if (!file) return res.writeHead(404).end();
    res.setHeader('content-type', types[extname(file)]);
    res.end(readFileSync(join('docs', file)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function checkDownload(page, selector, file) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  assert.equal(await download.failure(), null);
  assert.deepEqual(readFileSync(await download.path()), readFileSync(join('docs', file)), file);
}

async function main() {
  const remote = process.env.SPECROAM_SITE_URL;
  const server = remote ? null : await serve();
  const base = remote || `http://127.0.0.1:${server.address().port}/specroam/`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge' });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    page.setDefaultTimeout(remote ? 30000 : 8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()]);
    });
    const response = await page.goto(base);
    assert.equal(response.status(), 200);
    assert.equal(await page.getAttribute('html', 'lang'), 'zh-CN');
    assert.match(await page.innerText('h1'), /可复现/);
    const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
    assert.ok((await page.getAttribute('.release', 'href')).endsWith('/tag/v' + version));
    assert.match(await page.innerText('#cli'), /pip install specroam\s+python -m specroam demo/);
    assert.match(await page.innerText('#cli-note'), /npx specroam demo/);
    assert.doesNotMatch(await page.textContent('#start'), /SPECROAM_ROOT|npm (ci|run build)/);
    await page.click('.secondary');
    for (const platform of ['web', 'android']) {
      const file = `demo/${platform}.yaml`;
      const { steps } = parse(readFileSync(join('docs', file), 'utf8'));
      await page.click(`[data-platform="${platform}"]`);
      assert.equal(await page.locator('#steps button').count(), steps.length);
      for (const [i, step] of steps.entries()) {
        await page.locator('#steps button').nth(i).click();
        assert.equal(await page.innerText('#operation'), `${step.op} · ${step.target}`);
        assert.equal(await page.getAttribute('#shot', 'src'), `demo/${platform}-${i + 1}.png`);
        await page.locator('#shot').evaluate((img) => img.decode());
      }
      await page.click('#prev');
      await page.click('#next');
      assert.ok(await page.isDisabled('#next'));
      await checkDownload(page, '#yaml', file);
    }
    for (const id of ['view-step', 'view-studio']) {
      await page.click('#' + id);
      await page.locator('dialog[open] img').evaluate((img) => img.decode());
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog', { state: 'hidden' });
    }
    const installers = {
      python: ['pip install specroam', 'https://pypi.org/project/specroam/'],
      ts: ['npm install @specroam/sdk', 'https://www.npmjs.com/package/@specroam/sdk'],
    };
    async function checkInstaller(name) {
      const [command, source] = installers[name];
      assert.equal(await page.isVisible('#ts-archive'), name === 'ts');
      if (name === 'ts') {
        const archive = await page.getAttribute('#ts-archive a', 'href');
        assert.ok(archive.endsWith('/v' + version + '/specroam-sdk-' + version + '.tgz'));
        for (const doc of ['README.md', 'README.en.md'])
          assert.ok(readFileSync(doc, 'utf8').includes('npm install ' + archive));
      }
      assert.equal(await page.innerText('#install-' + name), command);
      assert.equal(await page.getAttribute('#install-source', 'href'), source);
      assert.ok(await page.isVisible('.reading a[href="' + source + '"]'));
      for (const doc of ['README.md', 'README.en.md']) {
        const text = readFileSync(doc, 'utf8');
        assert.ok(text.includes(command) && text.includes(source), doc + ' must match the website');
      }
      await page.click('#copy-install');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
    }
    for (const name of ['cli', 'python', 'ts']) {
      await page.click(`[data-sample="${name}"]`);
      assert.equal(await page.isVisible('#install'), name !== 'cli');
      if (name !== 'cli') await checkInstaller(name);
      await page.click('#copy');
      const code = await page.textContent('#' + name);
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(copied.replaceAll('\r\n', '\n'), code);
    }
    for (const ext of ['svg', 'png']) {
      const file = 'brand/specroam.' + ext;
      await checkDownload(page, `a[href="${file}"]`, file);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#lang');
    await page.waitForSelector('html[lang=en]');
    assert.match(await page.innerText('h1'), /Replay/);
    await page.click('#menu');
    await page.click('nav a[href="#start"]');
    assert.equal(new URL(page.url()).hash, '#start');
    assert.equal(await page.getAttribute('#menu', 'aria-expanded'), 'false');
    for (const name of Object.keys(installers)) {
      await page.click(`[data-sample="${name}"]`);
      await checkInstaller(name);
    }
    for (const language of ['en', 'zh-CN']) {
      if (language === 'zh-CN') {
        await page.click('#lang');
        await page.waitForSelector('html[lang=zh-CN]');
      }
      await page.evaluate(() =>
        Promise.all([...document.images].filter((img) => img.src).map((img) => img.decode())),
      );
      for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 850 });
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          width,
          language + ' at ' + width,
        );
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      'Site passed. Both languages, 11 steps, downloads, code samples and mobile layout.',
      base,
    );
  } finally {
    await browser?.close();
    server?.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
