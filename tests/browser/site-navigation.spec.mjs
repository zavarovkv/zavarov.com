import { test, expect } from './site-test.mjs';

for (const [home, label, colorScheme] of [['/', 'Рандом', 'light'], ['/en/', 'Random', 'dark']]) {
  test(`featured articles share two equal columns above a single project list at ${home}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(home);
    await page.evaluate(() => document.fonts.ready);
    const articles = page.locator('.featured-posts li');
    const projects = page.locator('.project-entry');
    await expect(articles).toHaveCount(8);
    await expect(articles.nth(3).locator('a')).toHaveAttribute('href', home + 'people/');
    await expect(articles.last().locator('a')).toHaveAttribute('href', home + 'second-brain/');
    await expect(projects.locator('.project-name')).toHaveText(['Hugo Mini', 'Beauty.css']);
    await expect(page.locator('a[href*="metkaid.com"]')).toHaveCount(0);
    await expect(projects.locator('.github-stars')).toHaveText([/\d+/, /\d+/]);
    const boxes = items => items.map(item => item.getBoundingClientRect().toJSON());
    for (const width of [1280, 769, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const posts = await articles.evaluateAll(boxes);
      const section = await page.locator('.featured-posts').boundingBox();
      const wide = width > 768;
      const split = posts.length / 2;
      if (wide) expect(posts[split].x).toBeGreaterThan(posts[0].right);
      for (const [i, post] of posts.entries()) {
        expect(post.width).toBeCloseTo(posts[0].width, 0);
        expect(post.x).toBeCloseTo(posts[wide && i >= split ? split : 0].x, 0);
        if (wide && i === split) expect(post.y).toBeCloseTo(posts[0].y, 0);
        else if (i) expect(post.y - posts[i - 1].bottom).toBeCloseTo(8, 0);
      }
      const gaps = await page.locator('.featured-posts').evaluate(el => {
        const box = node => node.getBoundingClientRect();
        return [box(el.firstElementChild).top - box(el.previousElementSibling).bottom,
          box(el.nextElementSibling).top - box(el.lastElementChild).bottom];
      });
      const fontSize = await page.locator('.featured-posts').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      for (const gap of gaps) expect(gap).toBeCloseTo(2.5 * fontSize + 8, 1);
      await expect(projects.first().locator('.project-description p').first()).not.toHaveCSS('text-wrap', 'balance');
      const offsets = await projects.evaluateAll(entries => entries.map(entry => {
        const center = node => {
          const box = node.getBoundingClientRect();
          return box.y + box.height / 2;
        };
        const xHeight = document.createElement('span');
        xHeight.style.cssText = 'display:inline-block; height:1ex; vertical-align:baseline';
        entry.querySelector('.project-name').prepend(xHeight);
        const offset = center(entry.querySelector('.project-mark')) - center(xHeight);
        xHeight.remove();
        return Math.abs(offset);
      }));
      for (const offset of offsets) expect(offset).toBeLessThan(0.25);
      let bottom = section.y + section.height;
      for (const project of await projects.evaluateAll(boxes)) {
        expect(project.y).toBeGreaterThan(bottom);
        expect(project.width).toBeCloseTo(section.width, 0);
        bottom = project.bottom;
      }
    }
  });

  test(`talks match the homepage spacing and open the conference in a new tab at ${home}`, async ({ page, context }) => {
    const language = home === '/' ? 'ru' : 'en';
    await page.emulateMedia({ colorScheme });
    await page.goto(home);
    const talks = page.getByRole('region', { name: language === 'ru' ? 'Выступления' : 'Talks', exact: true });
    const talk = talks.locator('li').filter({ hasText: 'SQA Days 19' });
    const url = `https://sqadays.com/${language}/talk/40299`;
    const link = talk.getByRole('link');
    const date = talk.locator('time');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', url);
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link.locator('.beauty-link-icon svg')).toBeVisible();
    await expect(talk.locator('.beauty-note')).toHaveText(language === 'ru'
      ? 'SQA Days 19 · Санкт-Петербург · 21 мая 2016'
      : 'SQA Days 19 · Saint Petersburg · 21 May 2016');
    await expect(date).toHaveAttribute('datetime', '2016-05-21');
    await expect(date).toHaveText(language === 'ru' ? '21 мая 2016' : '21 May 2016');
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const gapBefore = el => el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().bottom;
      const projectsGap = await page.locator('.featured-posts + h2').evaluate(gapBefore);
      expect(await talks.evaluate(gapBefore)).toBeCloseTo(projectsGap, 1);
      expect(await link.locator('.beauty-nowrap').evaluate(el => el.getClientRects().length)).toBe(1);
      expect(await talks.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: 'SQA Days' }));
    const [tab] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await expect(tab).toHaveURL(url);
    await expect(page).toHaveURL(home);
    await tab.close();
  });

  test(`Beauty.css shows saved downloads next to GitHub stars at ${home}`, async ({ page }) => {
    const requests = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.hostname.endsWith('npmjs.org') || url.hostname === 'analyticsdata.googleapis.com' ||
          url.pathname === '/profile/metkaid-marks.json') requests.push(request.url());
    });
    await page.emulateMedia({ colorScheme });
    await page.goto(home);
    await page.evaluate(() => document.fonts.ready);
    const npm = page.locator('.github-repo-link + .npm-package-link');
    await expect(npm).toHaveAttribute('href', 'https://www.npmjs.com/package/beauty-css');
    await expect(npm.locator('.beauty-link-label')).toHaveText(home === '/' ? 'Скачиваний' : 'Downloads');
    await expect(npm).toHaveAccessibleName(home === '/' ? /Всего скачиваний из npm/ : /Total npm downloads/);
    await expect(npm.locator('.npm-downloads')).toHaveText(/^[\d,\s]+$/);
    for (const width of [1280, 769, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const star = await page.locator('.github-repo-link[href$="/beauty-css"] .github-stars svg').boundingBox();
      const icon = await npm.locator('svg').boundingBox();
      expect((await npm.boundingBox()).x).toBeGreaterThan(star.x + star.width);
      expect(icon.y).toBeCloseTo(star.y, 0);
      expect(icon.width).toEqual(star.width);
      expect(icon.x + icon.width).toBeLessThan(width);
    }
    expect(requests).toEqual([]);
  });

  test(`the random article link precedes the archive on desktop and mobile at ${home}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme });
    await page.goto(home + 'blog/');
    const listed = await page.locator('.posts-columns .blog-posts a').evaluateAll(links => links.map(link => link.pathname));
    await page.goto(home);
    await page.evaluate(() => document.fonts.ready);
    const actions = page.locator('.featured-posts .post-list-actions');
    const archive = actions.locator('a').last();
    const random = actions.getByRole('link', { name: label, exact: true });
    const typography = element => {
      const { fontFamily, fontSize, fontWeight, color } = getComputedStyle(element);
      return { fontFamily, fontSize, fontWeight, color };
    };
    const projectStyle = await page.locator('.project-title .project-name').first().evaluate(typography);
    for (const link of [archive, random]) {
      expect(await link.locator('.archive-label').evaluate(typography)).toEqual(projectStyle);
    }
    const list = page.locator('.featured-posts .blog-posts');
    await expect(archive).toHaveAttribute('href', home + 'blog/');
    const left = await random.boundingBox();
    const right = await archive.boundingBox();
    const articles = await list.boundingBox();
    expect(left.y - (articles.y + articles.height)).toBeCloseTo(20, 0);
    expect(right.y).toBeCloseTo(left.y, 0);
    expect(right.x).toBeGreaterThan(left.x + left.width);
    for (const width of [768, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const top = await random.boundingBox();
      const bottom = await archive.boundingBox();
      const articles = await list.boundingBox();
      expect(top.y - (articles.y + articles.height)).toBeCloseTo(20, 0);
      expect(bottom.x).toBeCloseTo(top.x, 0);
      expect(bottom.y - (top.y + top.height)).toBeCloseTo(8, 0);
    }
    const choices = await random.evaluate(link => JSON.parse(link.dataset.randomArticles));
    expect(new Set(choices)).toEqual(new Set(listed));
    const first = await random.getAttribute('href');
    // Exercise native new-tab navigation without relying on host-specific shortcuts.
    await random.evaluate(link => { link.target = '_blank'; });
    const popup = page.waitForEvent('popup');
    await random.click();
    const tab = await popup;
    await expect(tab).toHaveURL(new URL(first, page.url()).href);
    await tab.close();
    await expect(random).not.toHaveAttribute('href', first);
    await random.evaluate(link => link.removeAttribute('target'));
    const destination = await random.getAttribute('href');
    expect(choices).toContain(destination);
    await random.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new URL(destination, page.url()).href);
    await expect(page.locator('main h1')).toBeVisible();
  });
}

test('talk and project arrows share motion while the talk keeps article link weight', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const talk = page.locator('.talks li > a').first();
  const project = page.locator('.project-link').first();
  const weight = el => getComputedStyle(el).fontWeight;
  expect(await talk.evaluate(weight)).toBe(await page.locator('.featured-posts li a').first().evaluate(weight));
  const hover = async link => {
    await link.hover();
    const icon = link.locator('.beauty-link-icon');
    await expect(icon).not.toHaveCSS('transform', 'none');
    return icon.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      const { transform, transitionDuration, transitionTimingFunction } = getComputedStyle(el);
      return { transform, transitionDuration, transitionTimingFunction };
    });
  };
  const motion = await hover(project);
  expect(motion.transitionDuration).not.toBe('0s');
  expect(await hover(talk)).toEqual(motion);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(talk.locator('.beauty-link-icon')).toHaveCSS('transform', 'none');
});

async function gapBetween(left, right) {
  const a = await left.boundingBox();
  const b = await right.boundingBox();
  return b.x - (a.x + a.width);
}

async function expectCenteredHeader(page, mobile) {
  const offsets = await page.locator('.header-container').evaluate(async (header, mobile) => {
    await document.fonts.ready;
    const center = element => {
      const { top, height } = element.getBoundingClientRect();
      return top + height / 2;
    };
    const axis = center(header.querySelector('.title-avatar-default'));
    const icons = mobile
      ? ['.account-mobile-entry svg', '.mobile-menu-icon']
      : ['.account-toggle svg', '.search-toggle-desktop svg', '.nav-icon'];
    const offsets = icons.map(selector => [selector, center(header.querySelector(selector)) - axis]);
    const labels = [header.querySelector('.title-last-name')];
    if (!mobile) labels.push(...header.querySelectorAll('.main-nav > a .beauty-link-label'));
    // A baseline-aligned 1ex probe measures lowercase height in the rendered font.
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block; height:1ex; width:0; vertical-align:baseline';
    for (const label of labels) {
      label.append(probe);
      offsets.push([label.textContent, center(probe) - axis]);
      probe.remove();
    }
    return offsets;
  }, mobile);
  for (const [label, offset] of offsets) expect(Math.abs(offset), label).toBeLessThan(0.1);
}

for (const [path, label, colorScheme] of [['/blog/', 'Личный кабинет', 'light'], ['/en/blog/', 'My account', 'dark']]) {
  test(`the account and Telegram icons follow the blog menu at ${path}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(path);
    const account = page.locator('#main-navigation').getByLabel(label, { exact: true });
    const search = page.locator('.search-toggle-desktop');
    const telegram = page.locator('#main-navigation > a[href^="https://t.me/"]');
    const expectTrailingPlane = async () => {
      const text = await telegram.locator('.nav-label').boundingBox();
      const plane = await telegram.locator('.nav-icon').boundingBox();
      expect(plane.x).toBeGreaterThanOrEqual(text.x + text.width);
    };
    await expect(account).toBeEnabled();
    await expect(search).toBeVisible();
    await expectCenteredHeader(page, false);
    const controlColor = await search.evaluate(el => getComputedStyle(el).color);
    for (const glyph of [
      account.locator('svg'), search.locator('svg'),
      page.locator('footer .theme-icon-' + colorScheme),
    ]) {
      await expect(glyph).toHaveCSS('width', '24px');
      await expect(glyph).toHaveCSS('height', '24px');
      await expect(glyph).toHaveCSS('stroke-width', '1.5px');
      await expect(glyph).toHaveCSS('stroke', controlColor);
      const ink = await glyph.evaluate(el => {
        const { x, y, width, height } = el.getBBox();
        return { width, height, centerX: x + width / 2, centerY: y + height / 2 };
      });
      expect(ink.width).toBeGreaterThanOrEqual(15);
      expect(ink.height).toBeGreaterThanOrEqual(15);
      expect(Math.max(ink.width, ink.height)).toBeLessThanOrEqual(21);
      expect(Math.abs(ink.centerX - 12)).toBeLessThan(1);
      expect(Math.abs(ink.centerY - 12)).toBeLessThan(1);
    }
    // The live language/theme pair moves from the footer into the open mobile menu.
    const language = page.locator('.lang-toggle');
    const languageLabel = language.locator('.lang-label');
    await expect(languageLabel).toHaveText(path.startsWith('/en/') ? 'RU' : 'EN');
    await expect(languageLabel).toHaveCSS('font-size', '15px');
    await expect(languageLabel).toHaveCSS('color', controlColor);
    const bodyType = await page.locator('body').evaluate(body => {
      const style = getComputedStyle(body);
      return { family: style.fontFamily, weight: style.fontWeight };
    });
    await expect(languageLabel).toHaveCSS('font-family', bodyType.family);
    await expect(languageLabel).toHaveCSS('font-weight', bodyType.weight);
    const theme = page.locator('.theme-toggle');
    const expectMatchingGaps = async (left, right) => {
      expect(await gapBetween(language, theme)).toBeCloseTo(await gapBetween(left, right), 1);
      const footerGap = await gapBetween(languageLabel, theme.locator('.theme-icon-' + colorScheme));
      expect(footerGap).toBeCloseTo(await gapBetween(left.locator('svg'), right.locator('svg')), 1);
    };
    await expectMatchingGaps(account, search);
    await search.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(account).toBeFocused();
    await expectTrailingPlane();
    await expect(account).toHaveAttribute('title', label);
    const restingColor = await account.evaluate(el => getComputedStyle(el).color);
    await search.hover();
    await expect(search).not.toHaveCSS('color', restingColor);
    // Wait for the search hover transition before comparing the two controls.
    await search.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const hoverColor = await search.evaluate(el => getComputedStyle(el).color);
    await account.hover();
    await expect(account.locator('svg')).toHaveCSS('cursor', 'pointer');
    await expect(account).toHaveCSS('color', hoverColor);
    await page.mouse.move(0, 0);
    await expect(account).toHaveCSS('color', restingColor);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(account).toBeHidden();
    const entry = page.getByRole('button', { name: label, exact: true });
    const menu = page.locator('.mobile-menu-toggle');
    await expect(entry).toBeVisible();
    await expect(entry.locator('svg')).toBeVisible();
    await expect(entry).toHaveAccessibleName(label);
    const title = await page.locator('header .title-text').boundingBox();
    const avatar = await page.locator('header .title-avatar-container').boundingBox();
    const profile = await entry.boundingBox();
    const burger = await menu.boundingBox();
    const headerGap = await page.locator('.header-container').evaluate(el => parseFloat(getComputedStyle(el).columnGap));
    expect(title.x - avatar.x - avatar.width).toBeCloseTo(headerGap, 0);
    expect(profile.width).toBeGreaterThanOrEqual(44);
    expect(profile.height).toBeGreaterThanOrEqual(44);
    expect(profile.x + profile.width).toBeLessThanOrEqual(burger.x);
    expect(profile.y).toBeCloseTo(burger.y, 0);
    await expectCenteredHeader(page, true);
    await expectMatchingGaps(entry, menu);
    await menu.click();
    await expect(page.locator('#main-navigation').getByRole('button', { name: label, exact: true })).toHaveCount(0);
    await expect(page.locator('.search-toggle-mobile')).toBeVisible();
    await expectTrailingPlane();
    await expectCenteredHeader(page, true);
    await menu.locator('svg').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    await expectMatchingGaps(entry, menu);
  });
}
