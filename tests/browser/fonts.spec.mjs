import { test, expect } from './site-test.mjs';

const profiles = (process.env.BROWSER_HUGO_CONFIG || '').split(',');

test('OpenMono loads for fenced code in both languages and keeps overflow inside the block', async ({ page, browserName }) => {
  const requested = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/fonts/openmono/')) requested.push(request.url());
  });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  expect(requested).toHaveLength(0);

  for (const [path, width] of [['/retention/', 1280], ['/en/retention/', 375]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(path);
    const code = page.locator('.code-block pre code').first();
    await expect(code).toHaveCSS('font-family', /OpenMono/);
    await expect(code).toHaveCSS('font-weight', '400');
    await expect(code).toHaveCSS('font-variant-ligatures', 'none');
    await expect(page.locator('article p code').first()).not.toHaveCSS('font-family', /OpenMono/);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => [...document.fonts].some(face =>
      /openmono/i.test(face.family) && face.status === 'loaded'))).toBe(true);
    if (browserName === 'chromium' && path === '/retention/') {
      const session = await page.context().newCDPSession(page);
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      const { root } = await session.send('DOM.getDocument');
      const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.code-block .c1' });
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
      expect(fonts.map(font => font.postScriptName)).toEqual(['OpenMono-Regular']);
    }
    if (width === 375) {
      expect(await page.locator('.code-block pre').evaluateAll(blocks =>
        blocks.some(block => block.scrollWidth > block.clientWidth))).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
  expect(new Set(requested).size).toBe(1);
});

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

test('only pages using the quotation face preload it in both languages', async ({ page }) => {
  test.skip(!profiles.includes('config/fonts/mirta.toml'), 'Requires the Mirta profile');
  const requests = [];
  page.on('request', request => {
    if (request.url().includes('/als-mirta/')) requests.push(request.url());
  });
  for (const path of ['/', '/en/']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('link[rel=preload][href*="/als-mirta/"]')).toHaveCount(0);
    expect(requests).toHaveLength(0);
  }
  for (const path of ['/consultation/', '/en/consultation/']) {
    await page.goto(path);
    await expect(page.locator('link[rel=preload][href*="/als-mirta/"]')).toHaveCount(1);
  }
  expect(new Set(requests).size).toBe(1);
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
