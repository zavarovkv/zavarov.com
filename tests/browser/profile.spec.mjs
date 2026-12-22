import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { siteLayouts } from '../../account/function/layout.mjs';
import { reportDays } from '../../account/function/analytics.mjs';
import { accountId } from '../../account/function/identity.mjs';
import { handleAccount } from '../../account/function/server.mjs';

test('sign-in lasts 30 days, survives a browser restart and ends on logout', async ({ playwright, browserName, channel, baseURL }) => {
  const link = 'l'.repeat(43);
  const session = 's'.repeat(43);
  let used = false;
  let loggedOut = false;
  let confirmOffline = false;
  let libraryAvailable = true;
  let items = [{ id: 'webinar', title: 'Запись вебинара' }];
  const events = new Map();
  const uploadedFiles = [];
  const objects = new Map();
  let interruptUpload = false;
  let directoryOwner = false;
  let visitorCount = 42;
  let balanceAmount = 120.99;
  const readerEmail = 'reader-with-a-long-address-to-check-the-table-on-small-phones@example.org';
  const store = {
    recordVisit: async () => {},
    listUsers: async () => ({ total: 1, users: [{ email: readerEmail, registeredOn: '2026-11-29', lastVisitedOn: '2026-12-01' }] }),
    link: async token => !used && token === link ? { email: 'reader@example.org', lang: 'ru' } : null,
    redeem: async token => {
      if (confirmOffline) throw new Error('Confirmation offline');
      if (used || token !== link) return null;
      used = true;
      return session;
    },
    session: async token => token === session && !loggedOut ? { owner: directoryOwner ? 'test-admin' : accountId('reader@example.org'), lang: 'ru' } : null,
    logout: async token => { loggedOut = token === session; },
  };
  const dir = await mkdtemp(join(tmpdir(), 'zavarov-profile-'));
  const launch = () => playwright[browserName].launchPersistentContext(join(dir, 'browser'), { channel, ignoreHTTPSErrors: true });
  let context;
  let server;
  try {
    const cert = join(dir, 'cert.pem');
    const key = join(dir, 'key.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const layout = siteLayouts(baseURL);
    let site;
    server = createServer({ cert: await readFile(cert), key: await readFile(key) }, async (req, res) => {
      const url = new URL(req.url, site);
      if (url.pathname === '/') {
        res.end('Home');
        return;
      }
      if (url.pathname.startsWith('/fixture-upload/')) {
        const key = decodeURIComponent(url.pathname.slice('/fixture-upload/'.length));
        const name = key.split('/').at(-1);
        let size = 0;
        for await (const chunk of req) size += chunk.length;
        if (interruptUpload && name === 'slides.pdf') {
          interruptUpload = false;
          res.writeHead(503);
        } else {
          uploadedFiles.push([name, req.headers['content-type']]);
          objects.set(key, { key, added: Date.parse('2026-12-01T22:00:00Z'), size });
        }
        res.end();
        return;
      }
      if (!url.pathname.startsWith('/profile')) {
        const asset = await fetch(new URL(url.pathname, baseURL));
        res.writeHead(asset.status, { 'Content-Type': asset.headers.get('content-type') ?? 'application/octet-stream' });
        res.end(Buffer.from(await asset.arrayBuffer()));
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const result = await handleAccount({
        requestContext: { http: { method: req.method, sourceIp: req.socket.remoteAddress } },
        rawPath: url.pathname, queryStringParameters: Object.fromEntries(url.searchParams),
        headers: req.headers, body: Buffer.concat(chunks).toString(),
      }, { store, layout, listObjects: async () => [...objects.values()], adminOwner: 'test-admin', analytics: async () => ({
        visitors: visitorCount == null ? undefined : { value: visitorCount, change: visitorCount - 45, timeZone: 'Europe/Moscow', day: reportDays(Date.now()).moscow },
        registrations: { value: 1, day: reportDays(Date.now()).moscow },
        balance: { value: balanceAmount, currency: 'RUB', at: '2026-11-30T06:00:00Z' },
        expense: { value: 3.58, currency: 'RUB', day: '2026-11-29' },
      }), events: {
        list: async () => Array.from(events.values()), get: async id => events.get(id),
        save: async item => { events.set(item.id, { ...item, revision: crypto.randomUUID(), created: Date.parse('2026-12-01T22:00:00Z') }); },
        remove: async (id, revision) => {
          if (events.get(id)?.revision !== revision) return 'conflict';
          events.delete(id);
        },
      }, sign: async key => site + '/fixture-upload/' + encodeURIComponent(key), materials: { list: async () => {
        if (!libraryAvailable) throw new Error('Library offline');
        return items;
      } }, origin: site });
      res.writeHead(result.statusCode, result.headers);
      res.end(result.body);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    site = 'https://127.0.0.1:' + server.address().port;
    context = await launch();
    let page = await context.newPage();
    const readIcons = () => page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll(links =>
      links.map(link => {
        const url = new URL(link.href);
        return { rel: link.rel, sizes: link.sizes.value, path: url.pathname + url.search, local: url.origin === location.origin };
      }));
    await page.goto(baseURL);
    const homeTitleSize = () => page.getByRole('heading', { level: 1 }).evaluate(el => getComputedStyle(el).fontSize);
    const desktopTitleSize = await homeTitleSize();
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileTitleSize = await homeTitleSize();
    await page.setViewportSize({ width: 1280, height: 800 });
    const blogIcons = await readIcons();
    expect(blogIcons.length).toBeGreaterThan(0);
    for (const [lang, home, path] of [['ru', '/', '/profile'], ['en', '/en/', '/profile/materials/webinar?lang=en']]) {
      await page.goto(new URL(home + '404.html', baseURL).href);
      const standardMessage = await page.locator('.not-found-message').innerText();
      const response = await page.goto(site + path);
      expect(response.status()).toBe(404);
      expect(response.headers()['cache-control']).toContain('no-store');
      await expect(page).toHaveURL(site + path);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('404');
      await expect(page.locator('.not-found-message')).toHaveText(standardMessage);
      await expect(page.locator('.not-found-art')).toBeVisible();
      await expect(page.locator('.not-found-content > p a')).toHaveAttribute('href', home);
      await expect(page.locator('header .title')).toBeVisible();
      await expect(page.locator('script[data-account-login]')).toHaveCount(1);
      await expect(page.locator('form[action="/profile/logout"]')).toHaveCount(0);
      await expect(page.locator('footer .lang-toggle')).toBeVisible();
    }
    const switchLanguage = page.waitForNavigation();
    await page.locator('footer .lang-toggle').click();
    expect((await switchLanguage).status()).toBe(404);
    await expect(page).toHaveURL(site + '/profile/materials/webinar?lang=ru');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    const emailURL = site + '/profile/confirm?t=' + link;
    for (const method of ['HEAD', 'GET']) {
      expect((await context.request.fetch(emailURL, { method })).status()).toBe(200);
      expect(used).toBe(false);
    }
    const noScript = await context.browser().newContext({ javaScriptEnabled: false, ignoreHTTPSErrors: true });
    try {
      const fallback = await noScript.newPage();
      await fallback.goto(emailURL);
      await expect(fallback.getByRole('button', { name: 'Войти в кабинет' })).toBeVisible();
      expect(used).toBe(false);
    } finally { await noScript.close(); }
    confirmOffline = true;
    await page.goto(emailURL);
    const requestNew = page.getByRole('link', { name: 'Запросить новую ссылку' });
    await expect(requestNew).toBeVisible();
    await requestNew.click();
    await expect(page.getByRole('textbox', { name: 'Электронная почта' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(requestNew).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await requestNew.click();
    await expect(page.locator('#account-login')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(requestNew).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 800 });
    confirmOffline = false;
    await page.goto(emailURL);
    // The email link lands in the profile without a second click.
    await expect(page).toHaveURL(site + '/profile');
    expect(await readIcons()).toEqual(blogIcons);
    for (const icon of blogIcons) expect((await context.request.get(site + icon.path)).ok()).toBe(true);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(page).toHaveTitle('Личный кабинет · zavarov.com');
    await expect(heading).toHaveAccessibleName('Материалы');
    await expect(heading).toHaveCSS('font-size', desktopTitleSize);
    await expect(page.locator('main').getByRole('link', { name: 'консультаций' })).toHaveAttribute('href', '/consultation/');
    const webinar = page.getByRole('link', { name: 'Запись вебинара' });
    await expect(webinar).toHaveAttribute('href', '/profile/materials/webinar?lang=ru');
    await expect(webinar).toHaveAttribute('target', '_blank');
    await expect(page.locator('header .title')).toBeVisible();
    const banner = page.getByRole('banner');
    await expect(banner.getByRole('link', { name: 'На главную' })).toHaveAttribute('href', '/');
    const profileTitle = banner.locator('a[aria-current="page"]');
    await expect(profileTitle).toHaveAccessibleName('Личный кабинет');
    await expect(banner.getByRole('button', { name: 'Выйти' })).toBeVisible();
    await expect(page.locator('#main-navigation, .mobile-menu-toggle, .account-menu, #site-search, script[data-account-login]')).toHaveCount(0);
    await expect(page.locator('form[action="/profile/logout"]')).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(heading).toHaveAccessibleName('Личные материалы');
    await expect(heading).toHaveCSS('font-size', mobileTitleSize);
    await expect(profileTitle).toHaveAccessibleName('Кабинет');
    await profileTitle.click();
    await expect(page).toHaveURL(site + '/profile?lang=ru');
    await page.setViewportSize({ width: 1280, height: 800 });
    const themeToggle = page.locator('footer .theme-toggle');
    const previousTheme = await page.locator('html').getAttribute('data-theme');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', previousTheme === 'dark' ? 'light' : 'dark');
    await page.locator('footer .lang-toggle').click();
    await expect(page).toHaveTitle('My account · zavarov.com');
    await expect(heading).toHaveAccessibleName('Materials');
    await expect(page.locator('main').getByRole('link', { name: 'consultations' })).toHaveAttribute('href', '/en/consultation/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(profileTitle).toHaveAccessibleName('My account');
    await expect(page.locator('script[src*="yandex.ru"],script[src*="googletagmanager"],script:not([src])')).toHaveCount(0);
    libraryAvailable = false;
    expect((await page.reload()).status()).toBe(503);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account temporarily unavailable');
    await expect(banner.getByRole('button', { name: 'Sign out' })).toBeVisible();
    libraryAvailable = true;
    await page.getByRole('link', { name: 'Try again' }).click();
    await expect(heading).toHaveAccessibleName('Materials');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(heading).toHaveAccessibleName('My materials');
    const footerGap = () => page.locator('footer').evaluate(el => parseFloat(getComputedStyle(el).marginBlockStart));
    const populatedGap = await footerGap();
    items = [];
    await page.reload();
    await expect(page.locator('main ul')).toHaveCount(0);
    await expect(page.locator('main').getByRole('link', { name: 'consultations' })).toBeVisible();
    expect(await footerGap()).toBeGreaterThan(populatedGap);
    await expect(profileTitle).toHaveAccessibleName('Account');
    await expect(profileTitle).toHaveAttribute('href', '/profile?lang=en');
    await expect(banner.getByRole('button', { name: 'Sign out' })).toBeVisible();
    const titleFont = await heading.evaluate(el => {
      const { fontFamily, fontWeight } = getComputedStyle(el);
      return { fontFamily, fontWeight };
    });
    directoryOwner = true;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    const sections = page.getByRole('main').getByRole('heading', { level: 1 });
    await expect(sections).toHaveText(['Analytics', 'Users', 'Events', 'Materials']);
    const overview = page.getByRole('link', { name: 'Visitors 42' });
    await expect(overview).toHaveAttribute('href', 'https://analytics.google.com/analytics/web/#/a298430341p422747198/reports/intelligenthome');
    await expect(overview).toHaveAttribute('target', '_blank');
    await expect(overview).toHaveText('42');
    const counters = page.locator('.account-analytics > div');
    const linkColor = await profileTitle.evaluate(el => getComputedStyle(el).color);
    for (const link of [overview, counters.last().getByRole('link')]) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }
    const userCount = counters.nth(1).getByRole('link');
    await expect(userCount).toHaveAttribute('href', '#users');
    await userCount.click();
    await expect(page).toHaveURL(/\/profile\?lang=en#users$/);
    await page.goto(site + '/profile?lang=en#page-title-2');
    await page.reload();
    await expect(page).toHaveURL(/\/profile\?lang=en#users$/);
    for (const link of await counters.getByRole('link').all()) {
      await expect(link).toHaveCSS('color', linkColor);
      await link.hover();
      await expect(link).toHaveCSS('color', linkColor);
      await expect(link).toHaveCSS('text-decoration-line', 'none');
      await expect(link).toHaveCSS('cursor', 'pointer');
    }
    await expect(counters.locator('dt')).toHaveText(['Visitors', 'Users', 'Balance']);
    const changes = counters.locator('.account-analytics-change');
    await expect(changes).toHaveText(['−3 yesterday', '+1 yesterday']);
    await expect(changes.first()).toHaveCSS('color', await counters.last().locator('.account-analytics-expense').evaluate(el => getComputedStyle(el).color));
    const successColor = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--beauty-success').trim());
    await expect(changes.last()).toHaveCSS('color', await page.evaluate(color => {
      const el = document.createElement('span');
      el.style.color = color;
      return el.style.color;
    }, successColor));
    await expect(counters.last().locator('.account-analytics-expense')).toHaveText(/^−₽4 /);
    await expect(counters.last().getByRole('link')).toHaveText('₽120');
    await expect(userCount).toHaveText('1');
    await expect(counters.locator('time')).toHaveCount(0);
    const boxes = () => counters.evaluateAll(elements => elements.map(el => {
      const { x, y, bottom } = el.getBoundingClientRect();
      return { x, y, bottom };
    }));
    const desktop = await boxes();
    expect(desktop).toHaveLength(3);
    expect(desktop.every(box => box.y === desktop[0].y)).toBe(true);
    expect(desktop[0].x).toBeLessThan(desktop[1].x);
    expect(desktop[1].x).toBeLessThan(desktop[2].x);
    const consultation = await context.newPage();
    await consultation.goto(site + '/en/consultation/');
    expect(await consultation.locator('.consultation-price .beauty-stat-unit').textContent()).toBe('\u202f₽');
    for (const role of ['value', 'unit', 'label']) {
      const selector = '.beauty-stat-' + role;
      const typography = el => {
        const { fontSize, fontFamily, fontWeight, lineHeight } = getComputedStyle(el);
        return { fontSize, fontFamily, fontWeight, lineHeight };
      };
      expect(await counters.last().locator(selector).first().evaluate(typography))
        .toEqual(await consultation.locator('.consultation-price ' + selector).evaluate(typography));
    }
    await consultation.close();
    const labelTops = () => counters.locator('dt').evaluateAll(labels => labels.map(el => el.getBoundingClientRect().top));
    const checkDailyChanges = async () => {
      for (const counter of await counters.all()) {
        const value = await counter.locator('.beauty-stat-value').boundingBox();
        const delta = counter.locator('.beauty-stat-delta');
        await expect(delta).toHaveCSS('text-align', 'start');
        const change = await delta.boundingBox();
        const label = await counter.locator('dt').boundingBox();
        expect(change.x).toBeCloseTo(value.x, 0);
        const inset = value.y + value.height - change.y;
        expect(inset).toBeGreaterThanOrEqual(6);
        expect(inset).toBeLessThanOrEqual(9);
        expect(await delta.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        expect(label.y - (change.y + change.height)).toBeGreaterThanOrEqual(5);
      }
    };
    await checkDailyChanges();
    expect(new Set(await labelTops()).size).toBe(1);
    for (const counter of await counters.all()) {
      const value = await counter.locator('.beauty-stat-value').boundingBox();
      const label = counter.locator('dt');
      expect((await label.boundingBox()).y).toBeGreaterThanOrEqual(value.y + value.height - 1);
      await label.scrollIntoViewIfNeeded();
      expect(await label.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('a') === null;
      })).toBe(true);
    }
    for (const section of await sections.all()) await expect(section).toHaveCSS('font-size', desktopTitleSize);
    const checkSectionSpacing = async () => {
      const gaps = await page.locator('.account-dashboard > section').evaluateAll(sections =>
        sections.map((section, i) => {
          const heading = section.querySelector('h1');
          return {
            inside: heading.nextElementSibling && heading.nextElementSibling.getBoundingClientRect().top - heading.getBoundingClientRect().bottom,
            before: i && section.getBoundingClientRect().top - sections[i - 1].getBoundingClientRect().bottom,
          };
        }));
      expect(gaps[0].inside - gaps[1].inside).toBeCloseTo(8, 0);
      expect(gaps[1].before).toBe(gaps[2].before);
      expect(gaps[1].before).toBeGreaterThan(gaps[0].inside);
    };
    await checkSectionSpacing();
    await page.setViewportSize({ width: 320, height: 640 });
    await checkDailyChanges();
    await checkSectionSpacing();
    const [visitorLabel, userLabel] = await labelTops();
    expect(visitorLabel).toBe(userLabel);
    const mobile = await boxes();
    expect(mobile[1].x).toBeGreaterThan(mobile[0].x);
    expect(mobile[1].y).toBe(mobile[0].y);
    expect(mobile[2].x).toBe(mobile[0].x);
    const firstRowLabel = await counters.nth(1).locator('dt').boundingBox();
    const balanceValue = await counters.last().locator('.beauty-stat-value').boundingBox();
    expect(balanceValue.y - (firstRowLabel.y + firstRowLabel.height)).toBeGreaterThanOrEqual(40);
    expect((await sections.nth(1).boundingBox()).y - mobile[2].bottom).toBeGreaterThanOrEqual(64);
    await expect(sections.locator('sup')).toHaveCount(0);
    for (const section of await sections.all()) {
      await expect(section).toHaveCSS('font-family', titleFont.fontFamily);
      await expect(section).toHaveCSS('font-weight', titleFont.fontWeight);
      await expect(section).toHaveCSS('font-size', mobileTitleSize);
    }
    const emailCell = page.getByRole('cell', { name: readerEmail });
    await expect(emailCell).toHaveCSS('white-space', 'nowrap');
    const directory = page.getByRole('region', { name: 'Users' });
    expect(await directory.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    for (const selector of ['th', 'td']) {
      const cells = directory.locator(selector);
      for (const column of [1, 2]) await expect(cells.nth(column)).toHaveCSS('text-align', 'end');
    }
    await expect(directory.getByRole('columnheader')).toHaveText(['User', 'Joined', 'Last visited']);
    await expect(page.locator('.account-users time')).toHaveText(['29/11/2026', '01/12/2026']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('main .materials-title-mobile')).toHaveCount(0);
    await page.locator('footer .lang-toggle').click();
    await expect(sections).toHaveText(['Аналитика', 'Пользователи', 'События', 'Материалы']);
    await expect(counters.locator('dt')).toHaveText(['Посетители', 'Пользователи', 'Баланс']);
    await expect(changes).toHaveText(['−3 за вчера', '+1 за вчера']);
    expect(await counters.last().getByRole('link').textContent()).toBe('120\u202f₽');
    expect(await counters.last().locator('.beauty-stat-unit').textContent()).toBe('\u202f₽');
    balanceAmount = 0;
    await page.reload();
    await expect(counters.last().getByRole('link')).toHaveText(/^0\s*₽$/);
    await checkDailyChanges();
    await expect(page.getByRole('region', { name: 'Пользователи' }).getByRole('columnheader')).toHaveText(['Пользователь', 'Зарегистрировался', 'Посетил']);
    await expect(page.locator('.account-users time')).toHaveText(['29.11.2026', '01.12.2026']);
    await page.locator('footer .lang-toggle').click();
    await expect(sections).toHaveText(['Analytics', 'Users', 'Events', 'Materials']);
    await page.emulateMedia({ media: 'print' });
    await expect(emailCell).toHaveCSS('white-space', 'normal');
    expect(await emailCell.evaluate(cell => cell.scrollWidth <= cell.clientWidth + 1)).toBe(true);
    await page.emulateMedia({ media: 'screen' });
    visitorCount = null;
    await page.reload();
    await expect(counters.first().locator('.account-analytics-change')).toHaveCount(0);
    const missing = counters.first().getByRole('img', { name: 'No data' });
    await expect(missing).toHaveText('無');
    await expect(missing).toHaveCSS('color', await counters.last().locator('.account-analytics-expense').evaluate(el => getComputedStyle(el).color));
    expect(await page.evaluate(async () => (await document.fonts.load('500 56px "Noto Serif TC Account"', '無')).length)).toBe(1);
    visitorCount = 0;
    await page.reload();
    await expect(counters.first().getByRole('link')).toHaveText('0');
    visitorCount = 45;
    await page.reload();
    await expect(counters.first().locator('.account-analytics-change')).toHaveCount(0);
    await expect(counters.nth(1).locator('.beauty-stat-delta')).toHaveCSS('font-size', '13px');
    await expect(counters.first().locator('dt')).toHaveCSS('font-size', '16px');
    const materialAction = page.getByRole('link', { name: 'Add an event' });
    const editor = page.getByRole('dialog', { name: 'Add an event' });
    const profileLocation = page.url();
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await materialAction.click();
      await expect(editor).toBeVisible();
      await expect(page).toHaveURL(profileLocation);
      const bounds = await editor.boundingBox();
      expect(bounds.x).toBeCloseTo(0, 0);
      expect(bounds.y).toBeCloseTo(0, 0);
      expect(bounds.width).toBeCloseTo(width, 0);
      expect(bounds.height).toBeCloseTo(800, 0);
      await expect(editor.locator('.search-form')).toHaveCSS('border-bottom-width', '0px');
      const closeIcon = editor.getByRole('button', { name: 'Close' }).locator('.editor-close-icon');
      await expect(closeIcon).toHaveCSS('width', '24px');
      await expect(closeIcon).toHaveCSS('mask-image', /data:image\/svg\+xml/);
      await expect(editor.getByRole('radio', { name: 'Seminar' })).toBeFocused();
      await expect(editor.getByRole('radiogroup', { name: 'Type' })).toBeVisible();
      await expect(editor.getByLabel('Link URL')).toHaveCount(0);
      expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expect(editor.getByRole('textbox', { name: 'Title', exact: true })).toBeVisible();
      await expect(editor.locator('.event-delete')).toHaveCount(0);
      await expect(editor.locator('[name="titleEn"]')).toHaveCount(0);
      if (width === 390) await editor.getByRole('button', { name: 'Close' }).click();
      else await page.keyboard.press('Escape');
      await expect(editor).toBeHidden();
      await expect(materialAction).toBeFocused();
    }
    await materialAction.click();
    await page.keyboard.press('ArrowRight');
    const title = editor.getByRole('textbox', { name: 'Title', exact: true });
    const eventTitle = 'Стратегия & метрики';
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(title).toBeFocused();
    await title.fill(eventTitle);
    await editor.getByLabel('Message', { exact: true }).fill('До встречи!');
    await expect(editor.getByRole('radio', { name: 'Consultation' })).toBeChecked();
    const filesInput = editor.getByLabel('Add files', { exact: true });
    const pdf = (name, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from('%PDF-1.7') });
    await filesInput.setInputFiles(pdf('notes.pdf', 'application/octet-stream'));
    await filesInput.setInputFiles([pdf('slides.pdf'), pdf('draft.pdf')]);
    await editor.getByRole('button', { name: 'Remove draft.pdf' }).click();
    await expect(editor.getByRole('button', { name: 'Remove slides.pdf' })).toBeFocused();
    await editor.getByLabel('Add recording', { exact: true }).setInputFiles({ name: 'recording.mp4', mimeType: 'video/mp4', buffer: Buffer.from('Video') });
    const more = editor.getByRole('button', { name: 'Add a link' });
    const urls = editor.getByLabel('Link URL');
    await more.click();
    await expect(urls.first()).toBeFocused();
    await editor.getByRole('button', { name: 'Remove link 1' }).click();
    await expect(more).toBeFocused();
    await more.click();
    const materialURL = site + '/';
    await urls.first().fill(materialURL);
    await more.click();
    await urls.nth(1).fill('http://example.org/slides');
    await page.getByLabel('Participant emails').fill('invalid');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(editor.getByRole('alert')).toHaveText('Check the participant email addresses.');
    await expect(page).toHaveURL(profileLocation);
    await expect(editor.getByLabel('Participant emails')).toBeFocused();
    await expect(editor.getByRole('radio', { name: 'Consultation' })).toBeChecked();
    await page.getByLabel('Participant emails').fill('reader@example.org');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(urls.nth(1)).toBeFocused();
    await expect(urls.nth(1)).toHaveAttribute('aria-invalid', 'true');
    await expect(editor.getByRole('alert')).toHaveText('Enter the full link URL starting with https://.');
    await urls.nth(1).fill('https://example.org/slides');
    await expect(editor.getByRole('alert')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await materialAction.click();
    await expect(editor.getByLabel('Link URL').nth(1)).toHaveValue('https://example.org/slides');
    // The form alone fits in 64 KiB. The three new attachment records push it over.
    const draftMessage = editor.getByLabel('Message', { exact: true });
    await draftMessage.fill('');
    const overhead = await editor.locator('form.event-form').evaluate(form => new URLSearchParams(new FormData(form)).toString().length);
    await draftMessage.fill('я'.repeat(Math.floor((65536 - overhead) / 6)));
    // Older function versions return an empty 413.
    await page.route(/\/profile\/admin\/events\?.*validate=1/, route => route.fulfill({ status: 413 }), { times: 1 });
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor.getByRole('alert')).toContainText('The event could not be saved');
    const validation = page.waitForResponse(r => r.url().includes('validate=1'));
    await editor.getByRole('button', { name: 'Save' }).click();
    expect((await validation).status()).toBe(413);
    await expect(editor.getByRole('alert')).toContainText('Too much data');
    expect(uploadedFiles).toHaveLength(0);
    await draftMessage.fill('До встречи!');
    interruptUpload = true;
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(filesInput).toBeFocused();
    await expect(editor.getByRole('alert')).toContainText('file');
    expect(events.size).toBe(0);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(site + '/profile?lang=en#events');
    expect(uploadedFiles).toEqual([['recording.mp4', 'video/mp4'], ['notes.pdf', 'application/pdf'], ['slides.pdf', 'application/pdf']]);
    const table = page.getByRole('region', { name: 'Events' }).getByRole('table');
    await expect(table.getByRole('columnheader')).toHaveText(['Title', 'Type', 'Participants', 'Added']);
    const inventory = page.getByRole('region', { name: 'Materials', exact: true });
    await expect(inventory.getByRole('columnheader')).toHaveText(['Title', 'Type', 'Size, MB', 'Events', 'Added']);
    await expect(inventory.getByRole('row').filter({ hasText: 'notes.pdf' }).getByRole('cell'))
      .toHaveText(['notes.pdf', 'File', '<0.01', '1', '02/12/2026']);
    const row = table.getByRole('row').filter({ hasText: 'Consultation' });
    await expect(row.locator('time')).toHaveText('02/12/2026');
    await expect(row.locator('time')).toHaveAttribute('datetime', '2026-12-02');
    await row.getByRole('link', { name: eventTitle }).click();
    const editing = page.getByRole('dialog', { name: 'Edit event' });
    const updatedTitle = 'Семинар 2';
    await expect(editing.getByLabel('Title', { exact: true })).toHaveValue(eventTitle);
    await editing.getByLabel('Title', { exact: true }).fill(updatedTitle);
    const message = editing.getByLabel('Message', { exact: true });
    await expect(message).toHaveValue('До встречи!');
    await message.fill('Спасибо за встречу!\n\nРазберите <пример> из записи.');
    await expect(editing.getByRole('radio', { name: 'Consultation' })).toBeChecked();
    const deleteAction = editing.getByText('Delete', { exact: true });
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await deleteAction.scrollIntoViewIfNeeded();
      const [save, remove, actions] = await Promise.all([
        editing.getByRole('button', { name: 'Save' }).boundingBox(),
        deleteAction.boundingBox(),
        editing.locator('.event-actions').boundingBox(),
      ]);
      expect(remove.x).toBeGreaterThan(save.x + save.width);
      expect(remove.x + remove.width).toBeCloseTo(actions.x + actions.width, 0);
      expect(Math.abs(remove.y + remove.height / 2 - save.y - save.height / 2)).toBeLessThan(1);
      expect(remove.height).toBeGreaterThanOrEqual(44);
    }
    await deleteAction.focus();
    await page.keyboard.press('Enter');
    await editing.getByRole('button', { name: 'Cancel' }).click();
    await expect(deleteAction).toBeFocused();
    await expect(editing.getByRole('button', { name: 'Confirm deletion' })).toBeHidden();
    for (const name of ['notes.pdf', 'slides.pdf', 'recording.mp4']) {
      await expect(editing.getByRole('button', { name: 'Remove ' + name })).toBeVisible();
    }
    await expect(editing.getByText('draft.pdf', { exact: true })).toHaveCount(0);
    await editing.getByLabel('Replace recording').setInputFiles({ name: 'replacement.mp4', mimeType: 'video/mp4', buffer: Buffer.from('New') });
    await expect(editing.getByRole('button', { name: 'Remove recording.mp4' })).toHaveCount(0);
    await editing.getByRole('button', { name: 'Remove replacement.mp4' }).click();
    await expect(editing.getByRole('button', { name: 'Remove recording.mp4' })).toBeVisible();
    await expect(editing.getByLabel('Link URL').nth(1)).toHaveValue('https://example.org/slides');
    await editing.getByLabel('Participant emails').fill('reader@example.org\nnew@example.org');
    await editing.getByRole('button', { name: 'Save' }).click();
    await expect(row.getByRole('cell').nth(2)).toHaveText('2');
    const direct = await context.newPage();
    await direct.route('**/*.js', route => route.abort());
    await direct.goto(site + '/profile/admin/links?lang=ru');
    await expect(direct.getByRole('heading', { name: 'Добавить событие' })).toBeVisible();
    await expect(direct.getByRole('radio', { name: 'Семинар' })).toBeChecked();
    await expect(direct.getByRole('textbox', { name: 'Название', exact: true })).toBeVisible();
    await expect(direct.getByLabel('Сообщение', { exact: true })).toBeEmpty();
    await expect(direct.locator('[name="titleEn"]')).toHaveCount(0);
    await direct.getByRole('link', { name: 'К событиям' }).click();
    await expect(direct).toHaveURL(site + '/profile?lang=ru#events');
    await direct.close();
    directoryOwner = false;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      addEventListener('pagereveal', event => {
        document.documentElement.dataset.profileTransition = event.viewTransition ? 'animated' : 'immediate';
      }, { once: true });
    });
    await banner.getByRole('link', { name: 'Go to the homepage' }).click();
    await expect(page).toHaveURL(site + '/en/');
    await expect(page.locator('html')).toHaveAttribute('data-profile-transition', 'immediate');
    await page.locator('.account-toggle').click();
    await expect(page).toHaveURL(site + '/profile?lang=en');
    await expect(page.locator('html')).toHaveAttribute('data-profile-transition', 'immediate');
    const cookie = (await context.cookies(site)).find(c => c.name === '__Host-zavarov-session');
    const remainingDays = (cookie.expires - Date.now() / 1000) / 86_400;
    expect(remainingDays).toBeCloseTo(30, 2);
    await context.close();
    context = await launch();
    page = await context.newPage();
    await page.goto(site + '/consultation/');
    await page.locator('.account-toggle').click();
    await expect(page).toHaveURL(site + '/profile');
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Материалы');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('banner').getByRole('button', { name: 'Выйти' }).click();
    await expect(page).toHaveURL(site + '/');
    expect((await page.goto(site + '/profile')).status()).toBe(404);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('.account-toggle').click();
    await expect(page.locator('.account-form input')).toBeVisible();
    const [eventId] = events.keys();
    const invitation = site + '/profile/open?lang=ru&event=' + eventId;
    expect((await page.goto(invitation)).status()).toBe(404);
    used = loggedOut = false;
    const secondId = crypto.randomUUID();
    events.set(secondId, { ...events.get(eventId), id: secondId, title: 'Консультация', video: null, files: [], links: [] });
    await page.goto(invitation + '&t=' + link);
    await expect(page).toHaveURL(site + '/profile?lang=ru#event-' + eventId);
    const eventSection = page.locator('#event-' + eventId);
    const materialHeading = eventSection.getByRole('heading', { level: 2 });
    await expect(materialHeading).toHaveText(updatedTitle + ', 02.12.2026');
    await expect(materialHeading.locator('time')).toHaveAttribute('datetime', '2026-12-02');
    await expect(eventSection.locator('h2 + p')).toHaveText('Спасибо за встречу!');
    await expect(eventSection.locator('h2 + p + p')).toHaveText('Разберите <пример> из записи.');
    await expect(eventSection.locator('p > strong')).toHaveText('Материалы');
    const newTab = context.waitForEvent('page');
    await eventSection.getByRole('link', { name: materialURL, exact: true }).click();
    const materialTab = await newTab;
    await expect(materialTab).toHaveURL(materialURL);
    await expect(page).toHaveURL(site + '/profile?lang=ru#event-' + eventId);
    expect(await materialTab.evaluate(() => window.opener === null)).toBe(true);
    await materialTab.close();
    const secondEvent = page.locator('#event-' + secondId);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const first = await eventSection.boundingBox();
      const second = await secondEvent.boundingBox();
      expect(second.y - (first.y + first.height)).toBeGreaterThanOrEqual(48);
    }
    events.delete(secondId);
    await page.goto(site + '/profile?lang=en');
    await expect(materialHeading).toHaveText(updatedTitle + ', 02/12/2026');
    await expect(eventSection.locator('p > strong')).toHaveText('Materials');
    await expect(eventSection.getByRole('link', { name: 'Watch recording' })).toHaveAttribute('target', '_blank');
    await expect(eventSection.getByRole('link', { name: 'notes.pdf' })).toHaveAttribute('target', '_blank');
    await page.goto(invitation);
    await expect(page).toHaveURL(site + '/profile?lang=ru#event-' + eventId);
    directoryOwner = true;
    await page.reload();
    await expect(page.locator('.event-table time')).toHaveText('02.12.2026');
    const eventLink = page.getByRole('link', { name: updatedTitle });
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await eventLink.evaluate(link => {
        const range = document.createRange();
        range.selectNodeContents(link);
        return range.getClientRects().length;
      })).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await eventLink.click();
    const edit = page.getByRole('dialog', { name: 'Редактировать событие' });
    await edit.getByLabel('Название', { exact: true }).fill('');
    await edit.getByText('Удалить', { exact: true }).click();
    await edit.getByRole('button', { name: 'Подтвердить удаление' }).click();
    await expect(page).toHaveURL(site + '/profile?lang=ru#events');
    await expect(page.getByRole('heading', { name: 'События' })).toBeVisible();
    await expect(page.getByRole('link', { name: updatedTitle })).toHaveCount(0);
    expect(events.size).toBe(0);
    const remaining = page.getByRole('region', { name: 'Материалы', exact: true });
    await expect(remaining.getByRole('columnheader')).toHaveText(['Название', 'Тип', 'Размер, МБ', 'События', 'Добавлено']);
    await expect(remaining.getByRole('row').filter({ hasText: 'notes.pdf' }).getByRole('cell'))
      .toHaveText(['notes.pdf', 'Файл', '<0,01', '0', '02.12.2026']);
    await expect(remaining.getByRole('link')).toHaveCount(0);
  } finally {
    await context?.close();
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
