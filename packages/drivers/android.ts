import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { Fault, requireRule } from '../compiler';
import { Fixture } from '../runtime/fixture';
import { acquireEmulator } from './lease';
import { verifiedCandidate, type Guide } from '../runtime/checkout-vision';

const exec = promisify(execFile);
const pkg = 'dev.specroam.checkout';
const elementKey = 'element-6066-11e4-a52e-4f735466cecf';
export class Android {
  protected appPackage = pkg;
  protected readonly serial = process.env.SPECROAM_SERIAL || '';
  private readonly endpoint = process.env.SPECROAM_APPIUM || 'http://127.0.0.1:4723';
  private sid = '';
  private reversePort?: number;
  protected started = false;
  private release?: () => Promise<void>;
  protected async adb(...args: string[]) {
    const result = await exec('adb', ['-s', this.serial, ...args], { timeout: 45000, windowsHide: true });
    return result.stdout.trim();
  }
  protected async request<T>(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    method?: string,
  ): Promise<T> {
    const stop = AbortSignal.timeout(path === '/session' ? 90000 : 16000);
    const r = await fetch(this.endpoint + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      redirect: 'error',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, stop]) : stop,
    });
    const data = (await r.json()) as { value: T & { error?: string; message?: string } };
    if (!r.ok)
      throw new Fault(
        data.value?.error === 'no such element' ? 'ELEMENT_MISSING' : 'APPIUM_ERROR',
        '',
        'ERROR',
        data.value?.message?.slice(0, 240) || 'APPIUM_ERROR',
      );
    return data.value;
  }
  protected async connect(apk = resolve(__dirname, '../../../build/checkout.apk')) {
    requireRule(/^emulator-[0-9]+$/.test(this.serial), 'EMULATOR_REQUIRED');
    requireRule(/^http:\/\/127\.0\.0\.1:\d+$/.test(this.endpoint), 'LOCAL_APPIUM_REQUIRED');
    requireRule(existsSync(apk), 'APK_MISSING');
    this.release = await acquireEmulator(this.serial);
    requireRule(
      (await this.adb('get-state')) === 'device' &&
        (await this.adb('shell', 'getprop', 'ro.kernel.qemu')) === '1',
      'EMULATOR_REQUIRED',
    );
    requireRule((await this.adb('install', '-r', apk)).includes('Success'), 'APK_INSTALL_FAILED');
    const caps = {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:udid': this.serial,
      'appium:noReset': true,
      'appium:autoLaunch': false,
      'appium:newCommandTimeout': 150,
      'appium:uiautomator2ServerLaunchTimeout': 45000,
      'appium:adbExecTimeout': 40000,
    };
    const session = await this.request<{ sessionId: string }>('/session', {
      capabilities: { alwaysMatch: caps, firstMatch: [{}] },
    });
    this.sid = session.sessionId;
    requireRule(!!this.sid, 'SESSION_MISSING');
  }
  async open(f: Fixture) {
    await this.connect();
    // Preserve the Host header expected by the loopback fixture on both sides.
    const port = f.port;
    await this.adb('reverse', '--no-rebind', 'tcp:' + port, 'tcp:' + port);
    this.reversePort = port;
    this.started = true;
    const output = await this.adb(
      'shell',
      'am',
      'start',
      '-W',
      '-S',
      '-n',
      pkg + '/.CheckoutActivity',
      '--ei',
      'port',
      String(port),
      '--es',
      'op',
      f.operationId,
      '--es',
      'layout',
      f.layout,
    );
    requireRule(output.includes('Status: ok'), 'LAUNCH_FAILED');
    const initial = AbortSignal.timeout(15000);
    await this.request(this.route('/appium/settings'), { settings: { waitForIdleTimeout: 250 } }, initial);
    requireRule((await this.text('locale', initial)) === 'ja-JP', 'LOCALE_MISMATCH');
  }
  protected route(path: string) {
    return '/session/' + this.sid + path;
  }
  private async element(key: string, signal: AbortSignal) {
    const el = await this.request<Record<string, string>>(
      this.route('/element'),
      { using: 'accessibility id', value: key },
      signal,
    );
    const id = el[elementKey];
    requireRule(!!id, 'ELEMENT_MISSING');
    return this.route('/element/' + encodeURIComponent(id));
  }
  private async text(key: string, signal: AbortSignal) {
    return this.request<string>((await this.element(key, signal)) + '/text', undefined, signal);
  }
  private async tap(key: string, signal: AbortSignal) {
    const path = await this.element(key, signal);
    signal.throwIfAborted();
    await this.request(path + '/click', {}, signal);
  }
  protected async checkFocus(signal: AbortSignal) {
    const foreground = await this.request(
      this.route('/execute/sync'),
      { script: 'mobile: getCurrentPackage', args: [] },
      signal,
    );
    requireRule(foreground === this.appPackage, 'FOCUS_LOST');
  }
  private async guidedPreview(signal: AbortSignal, guide: Guide) {
    await this.checkFocus(signal);
    const elements = async (using: string, value: string) => {
      const found = await this.request<Record<string, string>[]>(
        this.route('/elements'),
        { using, value },
        signal,
      );
      return found.map((e) => {
        requireRule(!!e[elementKey], 'ELEMENT_MISSING');
        return this.route('/element/' + encodeURIComponent(e[elementKey]));
      });
    };
    const interactive = async (path: string) =>
      (await this.request(path + '/text', undefined, signal)) === '注文内容を確認' &&
      (await this.request(path + '/enabled', undefined, signal)) === true &&
      (await this.request(path + '/displayed', undefined, signal)) === true;
    if (guide.fallback) {
      const paths = await elements('accessibility id', guide.key);
      requireRule(paths.length <= 1, 'LOCATOR_AMBIGUOUS');
      guide.primary(paths.length === 1);
      if (paths.length === 1) {
        requireRule(await interactive(paths[0]), 'CONTROL_UNAVAILABLE');
        await this.checkFocus(signal);
        signal.throwIfAborted();
        guide.observe(guide.key, 'selector');
        await this.request(paths[0] + '/click', {}, signal);
        return;
      }
    }
    const { c, x, y } = await verifiedCandidate(
      guide,
      signal,
      async () => {
        await this.checkFocus(signal);
        return this.screenshot();
      },
      async (candidate) => {
        const x = Math.floor(candidate.x * candidate.frame.width),
          y = Math.floor(candidate.y * candidate.frame.height);
        await this.checkFocus(signal);
        // This guard is independent of the missing accessibility ID.
        const buttons = await elements('class name', 'android.widget.Button');
        const allowed = [];
        for (const path of buttons) if (await interactive(path)) allowed.push(path);
        requireRule(allowed.length === 1, 'VISION_TARGET_DENIED');
        const box = await this.request<{ x: number; y: number; width: number; height: number }>(
          allowed[0] + '/rect',
          undefined,
          signal,
        );
        requireRule(
          x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height,
          'VISION_TARGET_DENIED',
        );
        const key = await this.request<string>(allowed[0] + '/attribute/content-desc', undefined, signal);
        guide.observe(key, candidate.cached ? 'cache' : 'provider');
        return { x, y };
      },
    );
    await this.checkFocus(signal);
    signal.throwIfAborted();
    await this.request(
      this.route('/execute/sync'),
      { script: 'mobile: clickGesture', args: [{ x, y }] },
      signal,
    );
    guide.clicked(c, x, y);
  }
  async prepare(signal: AbortSignal, guide?: Guide) {
    requireRule((await this.text('product', signal)) === 'イヤホン A7', 'PRODUCT_MISMATCH');
    requireRule((await this.text('amount', signal)) === 'CNY 299.00', 'PRICE_MISMATCH');
    if (guide) await this.guidedPreview(signal, guide);
    else await this.tap('preview', signal);
    // UiAutomator may return the pre-click tree while the Activity is drawing the next frame.
    // Poll only the read-only postcondition. Never repeat the gesture.
    const until = performance.now() + 4000;
    for (;;) {
      try {
        requireRule((await this.text('submit', signal)) === '注文を確定', 'PREVIEW_FAILED');
        break;
      } catch (error) {
        if (!(error instanceof Fault) || error.code !== 'ELEMENT_MISSING' || performance.now() >= until)
          throw error;
        await delay(150, undefined, { signal });
      }
    }
    signal.throwIfAborted();
    guide?.confirmed();
  }
  async submit(signal: AbortSignal) {
    await this.checkFocus(signal);
    await this.tap('submit', signal);
    return this.receipt(signal);
  }
  async receipt(signal: AbortSignal) {
    for (let i = 0; i < 16; i++) {
      const value = await this.text('receipt', signal);
      if (/^\d{6}$/.test(value)) return value;
      await delay(150, undefined, { signal });
    }
    throw new Fault('NO_RECEIPT');
  }
  async screenshot() {
    return Buffer.from(await this.request<string>(this.route('/screenshot')), 'base64');
  }
  async close() {
    try {
      if (this.sid) await this.request(this.route(''), undefined, undefined, 'DELETE');
    } finally {
      try {
        try {
          if (this.started) await this.adb('shell', 'am', 'force-stop', this.appPackage);
        } finally {
          if (this.reversePort) await this.adb('reverse', '--remove', 'tcp:' + this.reversePort);
        }
      } finally {
        await this.release?.();
      }
    }
  }
}
