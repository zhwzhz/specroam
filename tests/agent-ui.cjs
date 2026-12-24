const assert = require('node:assert/strict');
module.exports = async function checkAgent(page) {
  const click = (key) =>
    page
      .locator('[data-agent="' + key + '"]')
      .first()
      .click();
  await page.click('nav [data-id=agent]');
  await page.selectOption('[data-spec=planner]', 'heuristic');
  await page.selectOption('[data-spec=profile]', 'demo-catalog-notice');
  await page.fill('[data-spec=goal]', '查找“机械键盘”，打开商品详情，验证价格为“459.00”');
  await click('start');
  await page.waitForSelector('dialog [data-agent=yaml]', { timeout: 50000 });
  assert.match(await page.locator('dialog').innerText(), /459.00/);
  await page.locator('dialog [data-agent=entry]').first().click();
  await page.waitForFunction(() => document.querySelector('#agdetail img')?.naturalWidth > 0);
  const downloaded = page.waitForEvent('download');
  await click('yaml');
  assert.equal((await downloaded).suggestedFilename(), 'regression.yaml');
  await click('open');
  await page.waitForSelector('.flowstep');
  assert.equal(await page.locator('.flowstep').count(), 6);
  await page.click('nav [data-id=agent]');
  await page.fill('[data-spec=maxSteps]', '1');
  await click('start');
  await page.waitForSelector('dialog [data-agent=issue]', { timeout: 30000 });
  assert.equal(await page.locator('dialog [data-agent=yaml]').count(), 0);
  await page.keyboard.press('Escape');
  await page.fill('[data-spec=maxSteps]', '12');
  await click('start');
  await page.waitForFunction(
    () => document.querySelector('[data-agent=stop]') && document.querySelector('.agpanel .agline'),
  );
  await click('stop');
  await page.waitForSelector('dialog [data-agent=issue]', { timeout: 30000 });
  assert.match(await page.locator('dialog').innerText(), /已停止/);
  await page.keyboard.press('Escape');
  await page.click('nav [data-id=home]');
};
