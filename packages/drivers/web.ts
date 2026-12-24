import { chromium, Browser, Page } from 'playwright';
import { requireRule } from '../compiler';
import { Fixture, Order } from '../runtime/fixture';
import { verifiedCandidate, type Guide } from '../runtime/checkout-vision';

export class Web {
  private browser?: Browser;
  private seller!: Page;
  private buyer?: Page;
  async open(f: Fixture, withBuyer: boolean) {
    const channel = process.env.SPECROAM_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chromium');
    this.browser = await chromium.launch({ channel, headless: true, timeout: 25000 });
    this.seller = await this.browser.newPage({ locale: 'en-US' });
    this.seller.setDefaultTimeout(5000);
    await this.seller.goto(f.base + '/seller');
    requireRule(
      (await this.seller.locator('html').getAttribute('lang')) === 'en-US' &&
        (await this.seller.evaluate(() => navigator.language)) === 'en-US',
      'LOCALE_MISMATCH',
    );
    if (withBuyer) {
      this.buyer = await this.browser.newPage({ locale: 'ja-JP' });
      this.buyer.setDefaultTimeout(5000);
      await this.buyer.goto(f.base + '/buyer/' + f.operationId);
      requireRule((await this.buyer.locator('html').getAttribute('lang')) === 'ja-JP', 'LOCALE_MISMATCH');
    }
  }
  private async guidedClick(role: 'buyer' | 'seller', signal: AbortSignal, guide: Guide) {
    const page = role === 'buyer' ? this.buyer! : this.seller;
    const label = role === 'buyer' ? '注文内容を確認' : 'Find order';
    if (guide.fallback) {
      const primary = page.locator('#' + guide.key);
      // The fixture has finished rendering. Missing, ambiguous and disabled have different outcomes.
      const count = await primary.count();
      requireRule(count <= 1, 'LOCATOR_AMBIGUOUS');
      guide.primary(count === 1);
      if (count === 1) {
        requireRule(
          (await primary.isVisible()) && (await primary.isEnabled()) && (await primary.innerText()) === label,
          'CONTROL_UNAVAILABLE',
        );
        signal.throwIfAborted();
        guide.observe(guide.key, 'selector');
        await primary.click();
        return;
      }
    }
    const { c, x, y } = await verifiedCandidate(
      guide,
      signal,
      () => this.screenshot(role),
      async (candidate) => {
        const viewport = page.viewportSize();
        requireRule(viewport, 'VISION_VIEWPORT');
        const x = Math.floor(viewport.width * candidate.x),
          y = Math.floor(viewport.height * candidate.y);
        const allowed = await page.evaluate(
          ({ x, y, role, label }) => {
            const hit = document.elementFromPoint(x, y)?.closest('button');
            const matching = [...document.querySelectorAll('button')].filter(
              (b) => b.innerText === label && b.getClientRects().length > 0,
            );
            return !!hit &&
              matching.length === 1 &&
              matching[0] === hit &&
              !hit.disabled &&
              hit.id !== 'submit' &&
              (role === 'buyer' ? location.pathname.startsWith('/buyer/') : location.pathname === '/seller')
              ? hit.id
              : null;
          },
          { x, y, role, label },
        );
        requireRule(allowed !== null, 'VISION_TARGET_DENIED');
        guide.observe(allowed, candidate.cached ? 'cache' : 'provider');
        return { x, y };
      },
    );
    signal.throwIfAborted();
    await page.mouse.click(x, y);
    guide.clicked(c, x, y);
  }
  async prepare(signal: AbortSignal, guide?: Guide) {
    const page = this.buyer!;
    await page.getByText('イヤホン A7', { exact: true }).waitFor();
    await page.getByText('CNY 299.00', { exact: true }).waitFor();
    signal.throwIfAborted();
    if (guide) await this.guidedClick('buyer', signal, guide);
    else await page.getByText('注文内容を確認', { exact: true }).click();
    await page.locator('#submit').waitFor();
    signal.throwIfAborted();
    guide?.confirmed();
  }
  async submit(signal: AbortSignal) {
    signal.throwIfAborted();
    await this.buyer!.locator('#submit').click();
    return this.receipt(signal);
  }
  async receipt(signal: AbortSignal) {
    signal.throwIfAborted();
    return this.buyer!.locator('#receipt')
      .filter({ hasText: /^\d{6}$/ })
      .innerText();
  }
  async shop(orderId: string, signal: AbortSignal, guide?: Guide): Promise<Order> {
    const page = this.seller;
    await page.getByLabel('Order number').fill(orderId);
    if (guide) await this.guidedClick('seller', signal, guide);
    else await page.getByText('Find order', { exact: true }).click();
    const [id, tenant, sku, currency, minor] = await Promise.all(
      ['orderId', 'tenant', 'sku', 'currency', 'minor'].map((key) => page.getByTestId(key).innerText()),
    );
    signal.throwIfAborted();
    if (id === orderId) guide?.confirmed();
    return { orderId: id, tenant, sku, currency, minor };
  }
  async screenshot(role: 'seller' | 'buyer') {
    return (role === 'buyer' ? this.buyer! : this.seller).screenshot({ timeout: 4500 });
  }
  async close() {
    await this.browser?.close();
  }
}
