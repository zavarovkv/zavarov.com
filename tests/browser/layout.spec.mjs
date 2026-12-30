import { test, expect } from './site-test.mjs';

test('talk and book notes match project counts while reading dates keep the title size', async ({ page }) => {
  const style = el => {
    const { fontSize, fontWeight, lineHeight, color } = getComputedStyle(el);
    return { fontSize, fontWeight, lineHeight, color };
  };
  for (const [width, colorScheme] of [[1280, 'light'], [390, 'dark']]) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    const count = await page.locator('.github-stars').first().evaluate(style);
    expect(await page.locator('.talks .beauty-note').first().evaluate(style)).toEqual(count);
    await page.goto('/books/');
    const row = page.locator('.reading-shelf tbody tr').first();
    expect(await row.locator('.reading-meta').evaluate(style)).toEqual(count);
    const title = await row.locator('td').first().evaluate(style);
    expect(await row.locator('.reading-date time').evaluate(style)).toEqual({ ...title, color: count.color });
    await expect(row.locator('.reading-date')).toHaveCSS('text-align', 'end');
  }
});

test('the mobile bookshelf scrolls inside its column and opens a review', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/books/');
  const title = page.locator('main h1');
  await expect(title).toHaveText('Прочитанные книги');
  const wordLines = await title.evaluate(async heading => {
    await document.fonts.ready;
    const text = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT).nextNode();
    const word = document.createRange();
    word.setStart(text, 0);
    word.setEnd(text, 'Прочитанные'.length);
    return word.getClientRects().length;
  });
  expect(wordLines).toBe(1);
  const shelf = page.locator('.reading-shelf-scroll');
  await shelf.focus();
  await page.keyboard.press('ArrowRight', { delay: 150 });
  await expect.poll(() => shelf.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const review = shelf.locator('a').first();
  const url = await review.getAttribute('href');
  const popup = page.waitForEvent('popup');
  await review.click();
  const article = await popup;
  await expect(article).toHaveURL(new URL(url, page.url()).href);
  await expect(article.locator('main h1')).toBeVisible();
});

test('a published diagram loads from the blog and is available in print', async ({ page }) => {
  const module = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/js/mermaid/mermaid.esm.min.mjs' && response.ok());
  await page.goto('/second-brain/');
  const diagram = page.locator('.article-diagram .mermaid').first();
  await diagram.scrollIntoViewIfNeeded();
  await module;
  await expect(diagram.locator('svg')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await expect(diagram).toBeVisible();
  await expect(diagram).toContainText('Гиппокамп');
});
