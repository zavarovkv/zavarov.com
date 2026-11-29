import { test, expect } from './site-test.mjs';

const profiles = (process.env.BROWSER_HUGO_CONFIG || '').split(',');

test('the licensed title font loads for article headings and prints in that face', async ({ page }) => {
  test.skip(!profiles.includes('config/fonts/sourdine.toml'), 'Requires the Sourdine profile');
  await page.goto('/books/sabirov/');
  const heading = page.locator('article h2').first();
  await expect(heading).toHaveCSS('font-family', /^"?ALS Sourdine/);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some(face =>
    /ALS Sourdine/i.test(face.family) && face.status === 'loaded'))).toBe(true);
  await expect(page.locator('article > p').first()).toHaveCSS('font-family', /^"?ALS Story/);
  await page.emulateMedia({ media: 'print' });
  await expect(heading).toHaveCSS('font-family', /^"?ALS Sourdine/);
});

test('the licensed quotation face loads while attributions use the body face', async ({ page }) => {
  test.skip(!profiles.includes('config/fonts/mirta.toml'), 'Requires the Mirta profile');
  await page.goto('/consultation/');
  const figure = page.locator('article figure.beauty-quotation');
  await expect(figure.locator('blockquote')).toHaveCSS('font-family', /^"?ALS Mirta/);
  await expect(figure.locator('figcaption')).toHaveCSS('font-family', /^"?ALS Story/);
  const price = page.locator('.beauty-stat-value');
  await expect(price).toHaveCSS('font-family', /^"?ALS Mirta/);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some(face =>
    /ALS Mirta/i.test(face.family) && face.status === 'loaded'))).toBe(true);
});

for (const path of ['/consultation/', '/en/consultation/']) {
  test(`a late font still paints the price digits in Mirta on ${path}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium' || !profiles.includes('config/fonts/mirta.toml'),
      'Requires the licensed font and the Chromium rendered-font inspector');
    await page.route('**/als-mirta/*.otf', async route => {
      // Let the price paint once before the cold font response arrives.
      await new Promise(resolve => setTimeout(resolve, 800));
      await route.continue();
    });
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const price = page.locator('.beauty-stat-value');
    await price.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    const session = await page.context().newCDPSession(page);
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.beauty-stat-value' });
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(fonts.find(font => font.postScriptName === 'ALSMirta-Regular')?.glyphCount).toBeGreaterThanOrEqual(4);
  });
}
