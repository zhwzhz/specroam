import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, Browser, Page } from 'playwright';
import { Android } from '../drivers/android';
import { requireRule } from '../compiler';
import type { Actor, Action } from './compile';

interface ExplorationAccess {
  click: string[];
  fill: string[];
  read: string[];
}
interface Settings {
  catalog?: 'catalog' | 'catalog-notice';
  exploration?: ExplorationAccess;
}
interface Site extends Settings {
  platform: 'web';
  url?: string;
}
interface App extends Settings {
  platform: 'android';
  apk?: string;
  package?: string;
  activity?: string;
}
export type Profile = Site | App;
export function profileFor(actor: Actor): Profile {
  if (actor.profile === 'demo')
    return {
      platform: actor.platform,
      exploration: {
        click: ['id:search', 'id:reset'],
        fill: ['id:query'],
        read: ['id:result', 'id:status', 'id:title'],
      },
    };
  if (actor.profile === 'demo-catalog' || actor.profile === 'demo-catalog-notice')
    return {
      platform: actor.platform,
      catalog: actor.profile === 'demo-catalog' ? 'catalog' : 'catalog-notice',
      exploration: {
        click: ['browse', 'help', 'back', 'find', 'details', 'continue', 'again'].map((k) => 'id:' + k),
        fill: ['id:keyword'],
        read: ['heading', 'product', 'empty', 'price', 'stock', 'label'].map((k) => 'id:' + k),
      },
    };
  const path = resolve(process.env.SPECROAM_TARGETS || '.local/targets.json');
  requireRule(existsSync(path), 'PROFILE_MISSING', actor.profile);
  const config = JSON.parse(readFileSync(path, 'utf8'));
  requireRule(Object.hasOwn(config, actor.profile), 'PROFILE_MISSING', actor.profile);
  const item = config[actor.profile];
  requireRule(item?.platform === actor.platform, 'PROFILE_MISMATCH', actor.profile);
  if (item.platform === 'web') {
    requireRule(typeof item.url === 'string' && URL.canParse(item.url), 'BAD_SITE');
    const url = new URL(item.url);
    requireRule(
      !url.username &&
        !url.password &&
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
      'BAD_SITE',
    );
    return { platform: 'web', url: url.href, exploration: item.exploration };
  }
  requireRule(
    typeof item.apk === 'string' &&
      item.apk.endsWith('.apk') &&
      existsSync(resolve(item.apk)) &&
      typeof item.package === 'string' &&
      /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(item.package) &&
      typeof item.activity === 'string' &&
      /^\.?[A-Za-z]\w*(\.[A-Za-z]\w*)*$/.test(item.activity),
    'BAD_APK',
  );
  return {
    platform: 'android',
    exploration: item.exploration,
    apk: resolve(item.apk),
    package: item.package,
    activity: item.activity,
  };
}
export interface Mark {
  target: string;
  x: number;
  y: number;
  w: number;
  h: number;
  input: boolean;
  label: string;
  text: string;
  enabled: boolean;
  clickable: boolean;
  sensitive: boolean;
}
export interface Screen {
  start(signal: AbortSignal): Promise<void>;
  apply(action: Action, signal: AbortSignal): Promise<string | undefined>;
  marks(signal?: AbortSignal): Promise<Mark[]>;
  screenshot(): Promise<Buffer>;
  close(): Promise<void>;
}
const split = (key: string) => [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
class BrowserScreen implements Screen {
  private browser?: Browser;
  private page!: Page;
  constructor(private profile: Site) {}
  async start(signal: AbortSignal) {
    this.browser = await chromium.launch({
      channel: process.env.SPECROAM_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chromium'),
      headless: true,
      timeout: 25000,
    });
    signal.throwIfAborted();
    const context = await this.browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      viewport: { width: 1152, height: 720 },
    });
    const url = this.profile.url;
    await context.route('**/*', (route) =>
      url && new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort(),
    );
    this.page = await context.newPage();
    if (url) await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    else if (this.profile.catalog) {
      await this.page.evaluate((v) => {
        Object.assign(window, { catalogNotice: v });
      }, this.profile.catalog === 'catalog-notice');
      await this.page.setContent(readFileSync(resolve(__dirname, '../../../fixtures/catalog.html'), 'utf8'));
    } else await this.page.setContent(readFileSync(resolve(__dirname, '../../../fixtures/search.html'), 'utf8'));
  }
  async apply(s: Action, signal: AbortSignal) {
    signal.throwIfAborted();
    const timeout = s.timeoutMs ?? 10000;
    if (s.op === 'swipe') {
      const horizontal = ['left', 'right'].includes(s.value!);
      const offset = ['up', 'left'].includes(s.value!) ? 540 : -540;
      await this.page.mouse.move(576, 360);
      await this.page.mouse.wheel(horizontal ? offset : 0, horizontal ? 0 : offset);
      await this.page.waitForTimeout(180);
      return;
    }
    const [strategy, key] = split(s.target!);
    const loc =
      strategy === 'text'
        ? this.page.getByText(key, { exact: true })
        : strategy === 'testid'
          ? this.page.getByTestId(key)
          : this.page.locator('[id="' + key + '"]');
    const count = await loc.count();
    requireRule(count <= 1, 'LOCATOR_AMBIGUOUS');
    if (!count || !(await loc.isVisible())) return undefined;
    signal.throwIfAborted();
    if (s.op === 'click') {
      await loc.click({ timeout });
      return '';
    }
    if (s.op === 'fill') {
      await loc.fill(s.value!, { timeout });
      return '';
    }
    return loc.evaluate(
      (el) =>
        el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? el.value
          : ((el as HTMLElement).innerText ?? el.textContent ?? ''),
      undefined,
      { timeout },
    );
  }
  async marks() {
    if (this.profile.url)
      requireRule(new URL(this.page.url()).origin === new URL(this.profile.url).origin, 'ORIGIN_CHANGED');
    return this.page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[id],[data-testid],button,a'))
        .flatMap((el) => {
          const rect = el.getBoundingClientRect();
          if (
            rect.width < 1 ||
            rect.height < 1 ||
            rect.bottom < 0 ||
            rect.right < 0 ||
            rect.top > innerHeight ||
            rect.left > innerWidth
          )
            return [];
          if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return [];
          const input = el.matches('textarea,input');
          const sensitive = el.matches(
            'input[type=password],[autocomplete*=password],[autocomplete*=cc-],input[type=file]',
          );
          const text = sensitive
            ? ''
            : (input ? (el as HTMLInputElement).value : (el.innerText ?? '')).trim().slice(0, 256);
          const label = (
            el.getAttribute('aria-label') ||
            el.getAttribute('placeholder') ||
            (!input && text) ||
            el.id
          ).slice(0, 120);
          const enabled =
            !el.matches(':disabled,[aria-disabled=true],[readonly],[inert]') && !el.closest('[inert]');
          const clickable = el.matches('button,[role=button],a[href]');
          const target = /^[\w.-]+$/.test(el.id)
            ? 'id:' + el.id
            : el.dataset.testid
              ? 'testid:' + el.dataset.testid
              : !input && el.innerText
                ? 'text:' + el.innerText
                : '';
          return !target || target.length > 160
            ? []
            : [
                {
                  target,
                  x: rect.x,
                  y: rect.y,
                  w: rect.width,
                  h: rect.height,
                  input,
                  label,
                  text,
                  enabled,
                  clickable,
                  sensitive,
                },
              ];
        })
        .slice(0, 250),
    );
  }
  screenshot() {
    return this.page.screenshot({ timeout: 3500 });
  }
  async close() {
    await this.browser?.close();
  }
}
class PhoneScreen extends Android implements Screen {
  constructor(private profile: App) {
    super();
  }
  async start(signal: AbortSignal) {
    await this.connect(this.profile.apk);
    signal.throwIfAborted();
    this.appPackage = this.profile.package ?? 'dev.specroam.checkout';
    const activity = this.profile.activity ?? '.CheckoutActivity';
    this.started = true;
    const out = await this.adb(
      'shell',
      'am',
      'start',
      '-W',
      '-S',
      '-n',
      this.appPackage + '/' + activity,
      ...(this.profile.apk ? [] : ['--es', 'layout', this.profile.catalog ?? 'flow']),
    );
    requireRule(out.includes('Status: ok'), 'LAUNCH_FAILED');
    await this.request(this.route('/appium/settings'), { settings: { waitForIdleTimeout: 150 } }, signal);
    await this.checkFocus(signal);
  }
  async apply(s: Action, signal: AbortSignal) {
    await this.checkFocus(signal);
    if (s.op === 'swipe') {
      const { width, height } = await this.request<{ width: number; height: number }>(
        this.route('/window/rect'),
        undefined,
        signal,
      );
      await this.request(
        this.route('/execute/sync'),
        {
          script: 'mobile: swipeGesture',
          args: [
            {
              left: Math.floor(width * 0.15),
              top: Math.floor(height * 0.15),
              width: Math.floor(width * 0.7),
              height: Math.floor(height * 0.7),
              direction: s.value,
              percent: 0.85,
            },
          ],
        },
        signal,
      );
      return;
    }
    const [strategy, key] = split(s.target!);
    const using =
      strategy === 'text' ? '-android uiautomator' : strategy === 'res' ? 'id' : 'accessibility id';
    const value = strategy === 'text' ? 'new UiSelector().text(' + JSON.stringify(key) + ')' : key;
    const els = await this.request<Record<string, string>[]>(
      this.route('/elements'),
      { using, value },
      signal,
    );
    requireRule(els.length <= 1, 'LOCATOR_AMBIGUOUS');
    if (!els.length) return undefined;
    const id = els[0]['element-6066-11e4-a52e-4f735466cecf'];
    requireRule(id, 'ELEMENT_MISSING');
    const path = this.route('/element/' + encodeURIComponent(id));
    if (!(await this.request(path + '/displayed', undefined, signal))) return undefined;
    if (s.op === 'click' || s.op === 'fill') {
      requireRule(await this.request(path + '/enabled', undefined, signal), 'CONTROL_UNAVAILABLE');
      signal.throwIfAborted();
      if (s.op === 'click') await this.request(path + '/click', {}, signal);
      else {
        await this.request(path + '/clear', {}, signal);
        if (s.value) await this.request(path + '/value', { text: s.value }, signal);
      }
      return '';
    }
    return this.request<string>(path + '/text', undefined, signal);
  }
  async marks(signal = AbortSignal.timeout(12000)) {
    await this.checkFocus(signal);
    const source = await this.request<string>(this.route('/source'), undefined, signal);
    const marks: Mark[] = [];
    for (const [tag] of source.matchAll(/<[^<>]*\bbounds="[^<>]+>/g)) {
      const get = (key: string) => new RegExp('\\s' + key + '="([^"]*)"').exec(tag)?.[1] || '';
      const nums = get('bounds').match(/\d+/g)?.map(Number);
      if (!nums || nums.length !== 4) continue;
      const [x, y, r, b] = nums;
      const desc = get('content-desc'),
        res = get('resource-id'),
        input = get('class').endsWith('EditText');
      const target = /^[\w.-]+$/.test(desc)
        ? 'id:' + desc
        : res
          ? 'res:' + res
          : !input && get('text')
            ? 'text:' + get('text')
            : '';
      if (get('displayed') === 'false' || get('package') !== this.appPackage) continue;
      const sensitive = get('password') === 'true';
      const text = sensitive
        ? ''
        : get('text')
            .replaceAll('&quot;', '"')
            .replaceAll('&lt;', '<')
            .replaceAll('&gt;', '>')
            .replaceAll('&amp;', '&')
            .slice(0, 256);
      const label = (input ? get('hint') || desc : text || desc).slice(0, 120);
      if (target && r > x && b > y && target.length <= 160)
        marks.push({
          target,
          x,
          y,
          w: r - x,
          h: b - y,
          input,
          label,
          text,
          enabled: get('enabled') === 'true',
          clickable: get('clickable') === 'true',
          sensitive,
        });
    }
    return marks.slice(0, 250);
  }
}
export function createScreen(profile: Profile): Screen {
  return profile.platform === 'web' ? new BrowserScreen(profile) : new PhoneScreen(profile);
}
