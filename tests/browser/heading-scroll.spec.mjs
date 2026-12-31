import { test, expect } from './site-test.mjs';

for (const home of ['/', '/en/']) {
  const ids = home === '/' ? ['избранные-статьи', 'проекты', 'выступления'] : ['featured-articles', 'projects', 'talks'];
  test(`homepage bookmarks work before JavaScript at ${home}`, async ({ page }) => {
    await page.addInitScript(language => localStorage.setItem('language', language), home === '/' ? 'en' : 'ru');
    await page.route('**/js/main*.js', route => route.abort());
    await page.goto(home + '#' + ids[0]);
    const headings = page.locator('.home-content h2.posts-group-title');
    expect(await headings.evaluateAll(nodes => nodes.map(node => node.id))).toEqual(ids);
    await expect(page.locator('h2:target')).toHaveAttribute('id', ids[0]);
  });

  test(`homepage sections share click and keyboard navigation at ${home}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(home);
    const headings = page.locator('.home-content h2.posts-group-title');
    await expect(headings.locator('a.heading-scroll')).toHaveCount(3);
    for (const heading of await headings.all()) {
      await heading.locator('a.heading-scroll').click();
      expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#' + await heading.getAttribute('id'));
    }
    await page.keyboard.press('Alt+ArrowUp');
    await expect(headings.nth(1).locator('a')).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(headings.last().locator('a')).toBeFocused();
    await expect(headings.last()).toBeInViewport();
    const bookmark = await page.context().newPage();
    await bookmark.goto(page.url());
    await expect(bookmark.locator('.talks h2:target')).toBeInViewport();
    await bookmark.close();
  });
}

test('old title bookmarks open the named heading in either language', async ({ page }) => {
  for (const [path, id] of [['/leader/', 'leader'], ['/en/consultation/', 'consultation'], ['/blog/', 'blog']]) {
    await page.goto(path + '#page-title');
    await expect(page.locator('main h1:target')).toHaveAttribute('id', id);
    await expect(page.locator('main h1 .heading-scroll')).toHaveAttribute('href', '#' + id);
  }
});

test('a reader can navigate article headings by keyboard and reopen a section link', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/leader/');
  const title = page.locator('main h1');
  const section = page.locator('article h2').first();
  const id = await section.getAttribute('id');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(title.locator('.heading-scroll')).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(section.locator('.heading-scroll')).toBeFocused();
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#' + id);
  await expect.poll(() => section.evaluate(node => Math.abs(node.getBoundingClientRect().top - 24))).toBeLessThanOrEqual(1);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(title.locator('.heading-scroll')).toBeFocused();
  await page.goBack();
  await page.reload();
  await expect(page.locator(':target')).toHaveAttribute('id', id);
  await expect(section).toBeInViewport();
});

test('repeated shortcuts advance while the previous scroll is in flight', async ({ page }) => {
  await page.goto('/leader/');
  await page.evaluate(() => { window.scrollTo = () => {}; });
  for (let i = 0; i < 3; i++) await page.keyboard.press('Alt+ArrowDown');
  const id = await page.locator('article h2').nth(1).getAttribute('id');
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#' + id);
});
