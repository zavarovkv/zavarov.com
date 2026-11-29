import { test, expect } from './site-test.mjs';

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
    const language = await page.locator('footer .lang-toggle').boundingBox();
    const theme = await page.locator('footer .theme-toggle').boundingBox();
    const accountBox = await account.boundingBox();
    const searchBox = await search.boundingBox();
    expect(searchBox.x - accountBox.x - accountBox.width).toBeCloseTo(theme.x - language.x - language.width, 1);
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
    await menu.click();
    await expect(page.locator('#main-navigation').getByRole('button', { name: label, exact: true })).toHaveCount(0);
    await expect(page.locator('.search-toggle-mobile')).toBeVisible();
    await expectTrailingPlane();
    await expectCenteredHeader(page, true);
  });
}
