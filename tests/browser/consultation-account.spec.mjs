import { test, expect } from './site-test.mjs';

test.beforeEach(async ({ page }) => {
  await page.route('**/profile/link', route => route.fulfill({ status: 202 }));
});

// A dollar sign is valid in an email address and must be echoed literally.
const address = 'reader$&+notes@example.org';
for (const [path, title, emailLabel, errorMessage, confirmationMessage, resendLabel, resentMessage] of [
  ['/consultation/', 'Личный кабинет', 'Электронная почта', 'Неверный формат почты', `По адресу ${address} отправлена ссылка на вашу личную страницу.`, 'Отправить ссылку еще раз', `По адресу ${address} повторно отправлена ссылка на вашу личную страницу.`],
  ['/en/consultation/', 'My account', 'Email address', 'Invalid email format', `A link to your personal page has been sent to ${address}.`, 'Resend link', `A link to your personal page has been sent again to ${address}.`],
]) {
  test(`the account form stays anchored and requests a localized sign-in link at ${path}`, async ({ page }) => {
    await page.goto(path);
    const trigger = page.locator('.account-menu').getByLabel(title, { exact: true });
    const form = page.locator('.account-form');
    const email = form.getByRole('textbox', { name: emailLabel });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(email).toBeFocused();
    const hint = path.startsWith('/en/') ? 'For materials and consultations' : 'Для материалов и консультаций';
    const headingWeight = await form.locator('.account-form-heading').evaluate(el => getComputedStyle(el).fontWeight);
    await expect(email).toHaveCSS('font-weight', headingWeight);
    expect(await email.evaluate(el => getComputedStyle(el, '::placeholder').fontWeight))
      .toBe(await form.evaluate(el => getComputedStyle(el).fontWeight));
    const icon = await trigger.boundingBox();
    const panel = await form.boundingBox();
    const expectPanelSize = async ({ width, height }) => {
      expect(await form.boundingBox()).toMatchObject({ width, height });
    };
    expect(panel.y).toBeGreaterThanOrEqual(icon.y + icon.height);
    expect(panel.x + panel.width).toBeCloseTo(icon.x + icon.width, 0);
    await email.click({ position: { x: 8, y: 18 }, timeout: 3000 });

    await expect(form).toHaveJSProperty('noValidate', true);
    await form.evaluate(el => {
      el.addEventListener('invalid', () => { el.dataset.invalidEvent = 'true'; }, true);
    });
    const requests = [];
    page.on('request', request => requests.push(request));
    const url = page.url();
    const feedback = form.getByRole('status');
    const button = form.getByRole('button');
    for (const element of [form, email, button]) await expect(element).toHaveCSS('border-radius', '0px');
    const focusBorder = await email.evaluate(el => getComputedStyle(el).borderTopColor);
    await expect(email).toHaveCSS('border-top-width', '1px');
    await expect(email).toHaveCSS('box-shadow', 'none');
    await expect(feedback).toHaveText(hint);
    await expect(email).toHaveAccessibleDescription(hint);
    await expect(form).toHaveCSS('padding-bottom', '8px');
    await expect(email).not.toHaveAttribute('aria-invalid');
    await email.press('Enter');
    await expect(email).toBeFocused();
    await expect(feedback).toHaveText(errorMessage);
    await expect(email).toHaveAccessibleDescription(errorMessage);
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expectPanelSize(panel);
    await email.fill('invalid');
    await expect(feedback).toHaveText(hint);
    await button.click();
    await expect(feedback).toHaveText(errorMessage);
    await expect(feedback).toHaveCSS('font-size', '14px');
    await expectPanelSize(panel);
    await expect(email).toHaveAccessibleDescription(errorMessage);
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toBeFocused();
    const errorColor = await email.evaluate(el => getComputedStyle(el).borderTopColor);
    expect(errorColor).not.toBe(focusBorder);
    await expect(feedback).toHaveCSS('color', await form.evaluate(el => getComputedStyle(el).color));
    await expect(button).toHaveCSS('background-color', errorColor);
    await email.fill(address);
    await expect(feedback).toHaveText(hint);
    await expect(email).not.toHaveAttribute('aria-invalid');
    await expect(email).toHaveCSS('border-top-color', focusBorder);
    await expect(button).not.toHaveCSS('background-color', errorColor);
    await email.press('Enter');
    await expect(feedback).toHaveText(confirmationMessage);
    await expect(feedback).toHaveCSS('font-size', '14px');
    await expect(button.locator('.account-check')).toBeVisible();
    await expect(button).toBeDisabled();
    await expectPanelSize(panel);
    expect(await feedback.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    await expect(feedback.getByText(address, { exact: true })).toHaveCSS('font-weight', headingWeight);
    await expect(email).toBeFocused();
    await expect(email).toHaveValue(address);
    const inputBox = await email.boundingBox();
    expect((await feedback.boundingBox()).y).toBeGreaterThan(inputBox.y + inputBox.height);
    await email.press('Enter');
    await expect(feedback).toHaveText(confirmationMessage);
    await expect(button).toHaveAccessibleName(resendLabel);
    await expect(button.locator('.account-resend')).toBeVisible();
    await button.press('Enter');
    await expect(feedback).toHaveText(resentMessage);
    await expectPanelSize(panel);
    await email.fill('updated@example.org');
    await expect(feedback).toHaveText(hint);
    await expect(button.locator('.account-arrow')).toBeVisible();
    await email.press('Enter');
    await expect(feedback).toContainText('updated@example.org');
    await expect(form).not.toHaveAttribute('data-invalid-event');
    expect(requests.filter(request => request.isNavigationRequest())).toHaveLength(0);
    const deliveries = requests.filter(request => request.url().endsWith('/profile/link'));
    expect(deliveries.map(request => request.postDataJSON())).toEqual([address, address, 'updated@example.org']
      .map(email => ({ email, lang: path.startsWith('/en/') ? 'en' : 'ru' })));
    expect(page.url()).toBe(url);
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(email).toHaveValue('');
    await expect(feedback).toHaveText(hint);
    await page.locator('main').click({ position: { x: 1, y: 200 } });
    await expect(form).toBeHidden();

    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => window.scrollTo(0, 180));
    const scrollBeforeOpen = await page.evaluate(() => window.scrollY);
    const menu = page.locator('.mobile-menu-toggle');
    const entry = page.getByRole('button', { name: title, exact: true });
    // Open from a scrolled article without first scrolling the header into view.
    await entry.evaluate(el => el.click());
    const dialog = page.locator('#account-login');
    await expect(dialog.getByRole('form')).toBeVisible();
    const close = dialog.locator('.search-close');
    const searchClose = page.locator('#site-search .search-close');
    expect(await close.boundingBox()).toMatchObject({ width: 44, height: 44 });
    expect(await close.locator('path').evaluate(path => path.getBBox().width)).toBeGreaterThanOrEqual(17);
    expect(await close.locator('path').getAttribute('d')).toBe(await searchClose.locator('path').getAttribute('d'));
    await expect(dialog.locator('.search-form')).toHaveCSS('border-bottom-width', '0px');
    await expect(page.locator('#site-search .search-form')).toHaveCSS('border-bottom-width', '1px');
    await expect(dialog.getByRole('heading')).toHaveText(path.startsWith('/en/') ? 'Sign in' : 'Вход в кабинет');
    await expect(page).toHaveURL(url);
    await expect(email).toBeFocused();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(form).toHaveCSS('position', 'static');
    await expect(feedback).toHaveText(hint);
    const mobilePanel = await form.boundingBox();
    expect(mobilePanel.x + mobilePanel.width).toBeLessThan(320);
    await button.click();
    await expect(feedback).toHaveText(errorMessage);
    await expect(email).toHaveValue('');
    const darkErrorColor = await email.evaluate(el => getComputedStyle(el).borderTopColor);
    await expectPanelSize(mobilePanel);
    await expect(feedback).toHaveCSS('color', await form.evaluate(el => getComputedStyle(el).color));
    await expect(feedback).not.toHaveCSS('color', darkErrorColor);
    await expect(button).toHaveCSS('background-color', darkErrorColor);
    const longAddress = 'a'.repeat(60) + '@example.org';
    await email.fill(longAddress);
    await form.getByRole('button').click();
    await expect(email).toBeVisible();
    await expect(email).toHaveValue(longAddress);
    await expect(feedback.getByText(longAddress, { exact: true })).toBeVisible();
    await expectPanelSize(mobilePanel);
    expect(await form.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(await form.evaluate(el => el.clientWidth));
    await dialog.locator('.search-close').click();
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeOpen);
    await expect(page).toHaveURL(url);
    await menu.click();
    await entry.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(email).toHaveValue('');
    await email.press('/');
    await expect(email).toHaveValue('/');
    await close.focus();
    await page.keyboard.press('Control+k');
    await expect(page.locator('#site-search')).toBeHidden();
    await expect(close).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused();
  });
}

test('resizing keeps the draft, confirmation and resend action in the open form', async ({ page }) => {
  await page.goto('/consultation/');
  await page.locator('.account-toggle').click();
  const form = page.locator('.account-form');
  const email = form.getByRole('textbox');
  const button = form.getByRole('button');
  const feedback = form.getByRole('status');
  const dialog = page.locator('#account-login');
  const recipient = 'alexandra.smirnova@international-consulting.example';
  await email.fill(recipient);

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(dialog.getByRole('form')).toBeVisible();
  await expect(email).toHaveValue(recipient);
  await expect(email).toBeFocused();
  await email.press('Enter');
  await expect(feedback).toContainText(recipient);
  const fits = () => feedback.evaluate(el => el.scrollHeight <= el.clientHeight);
  expect(await fits()).toBe(true);
  await button.focus();

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(dialog).toBeHidden();
  await expect(page.locator('.account-menu[open] form')).toBeVisible();
  await expect(email).toHaveValue(recipient);
  await expect(feedback).toContainText(recipient);
  expect(await fits()).toBe(true);
  await expect(button).toBeFocused();
  await expect(button).toHaveAccessibleName('Отправить ссылку еще раз');
  await button.press('Enter');
  await expect(feedback).toContainText('повторно');

  await email.fill('a'.repeat(60) + '@' + 'b'.repeat(58) + '.example.org');
  await email.press('Enter');
  await expect(feedback).toHaveAttribute('tabindex', '0');
  await feedback.focus();
  await page.keyboard.press('End');
  await expect.poll(() => feedback.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await page.locator('.account-toggle').click();
  await expect(email).toHaveValue('');
  await expect(feedback).toHaveText('Для материалов и консультаций');
  await expect(feedback).not.toHaveAttribute('tabindex');
});

test('the default static 404 offers the English account on an English URL', async ({ page, request }) => {
  const fallback = await request.get('/404.html');
  expect(fallback.ok()).toBe(true);
  const html = await fallback.text();
  await page.route('**/en/missing-account-page/', route => route.fulfill({
    status: 404, contentType: 'text/html', body: html,
  }));
  await page.goto('/en/missing-account-page/');
  await page.locator('.account-menu').getByLabel('My account', { exact: true }).click();
  const email = page.getByRole('textbox', { name: 'Email address' });
  await email.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Invalid email format');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'My account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.search-close')).toHaveAccessibleName(/close/i);
  await email.fill(address);
  await email.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText(`A link to your personal page has been sent to ${address}.`);
});

test('focus returns to the submit button when the confirmation fits after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 600 });
  await page.goto('/consultation/');
  await page.locator('.account-toggle').click();
  const form = page.locator('.account-form');
  const email = form.getByRole('textbox');
  const feedback = form.getByRole('status');
  const button = form.getByRole('button');
  const recipient = 'a'.repeat(59) + '@' + 'd'.repeat(51) + '.example.org';
  await email.fill(recipient);
  await email.press('Enter');
  for (const width of [1200, 320]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(feedback).toHaveAttribute('tabindex', '0');
    await feedback.focus();
    await expect(feedback).toBeFocused();
    await page.setViewportSize({ width: 760, height: 600 });
    await expect(feedback).not.toHaveAttribute('tabindex');
    await expect(button).toBeFocused();
    await expect(feedback).toContainText(recipient);
  }
});

test('the email field keeps its keyboard outline in forced colors', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Forced-colors emulation requires Chromium.');
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/consultation/');
  await page.locator('.account-toggle').click();
  const form = page.locator('.account-form');
  const email = form.getByRole('textbox');
  await form.getByRole('button').focus();
  await page.keyboard.press('Shift+Tab');
  const expectOutline = async () => {
    await expect(email).toBeFocused();
    await expect(email).toHaveCSS('outline-style', 'solid');
    await expect(email).toHaveCSS('outline-width', '2px');
  };
  await expectOutline();
  await email.press('Enter');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expectOutline();
});

test('unavailable account script leaves working navigation and search', async ({ page }) => {
  await page.route('**/js/consultation-account*.js', route => route.abort());
  await page.goto('/consultation/');
  await expect(page.locator('.account-toggle')).toBeHidden();
  await expect(page.locator('.search-toggle-desktop')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.mobile-menu-toggle').click();
  await expect(page.locator('.account-mobile-entry')).toBeHidden();
  await expect(page.locator('.search-toggle-mobile')).toBeVisible();
});

test('the desktop account suspends article shortcuts until it closes', async ({ page }) => {
  await page.goto('/text/');
  const next = await page.locator('article').getAttribute('data-article-next');
  expect(next).toBeTruthy();
  await page.locator('.account-toggle').click();
  const form = page.locator('.account-form');
  await form.getByRole('textbox').fill(address);
  await form.getByRole('button').focus();
  for (const arrow of ['ArrowDown', 'ArrowRight']) {
    await page.keyboard.press('Alt+' + arrow);
    await expect(page).toHaveURL(/\/text\/$/);
    await expect(form.getByRole('textbox')).toHaveValue(address);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page).toHaveURL(next);
});

test('global search shortcuts preserve the account draft until search is opened explicitly', async ({ page }) => {
  await page.goto('/consultation/');
  await page.locator('.account-toggle').click();
  const form = page.locator('.account-form');
  const email = form.getByRole('textbox');
  const button = form.getByRole('button');
  const search = page.locator('#site-search');
  await email.fill('reader');
  await email.press('/');
  await expect(email).toHaveValue('reader/');
  await button.focus();
  for (const key of ['Control+k', 'Meta+k', '/']) {
    await page.keyboard.press(key);
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
    await expect(email).toHaveValue('reader/');
  }
  await page.locator('.search-toggle-desktop').click();
  await expect(search).toBeVisible();
  await expect(form).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();
  await page.keyboard.press('Control+k');
  await expect(search).toBeVisible();
});

test.describe('touch submission', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [scheme, width] of [['light', 320], ['dark', 390]]) {
    test(`the mobile button stays visible through a resend in ${scheme} mode`, async ({ page }) => {
      await page.setViewportSize({ width, height: 667 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.install({ time: 0 });
      await page.goto('/consultation/');
      await page.locator('.account-mobile-entry').tap();
      const form = page.locator('#account-login form');
      await form.getByRole('textbox').fill(address);
      const button = form.getByRole('button');
      const { background, ink, contrast } = await button.evaluate(el => {
        const background = getComputedStyle(el).backgroundColor;
        const ink = getComputedStyle(el.querySelector('.account-arrow')).stroke;
        const ctx = document.createElement('canvas').getContext('2d');
        function luminance(color) {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
          if (alpha !== 255) throw new Error('Expected opaque button colors: ' + color);
          const linear = [r, g, b].map(n => {
            const s = n / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
        }
        const [low, high] = [luminance(background), luminance(ink)].sort((a, b) => a - b);
        return { background, ink, contrast: (high + 0.05) / (low + 0.05) };
      });
      expect(contrast).toBeGreaterThanOrEqual(3);
      const expectIcon = async icon => {
        await expect(button).toBeInViewport({ ratio: 1 });
        await expect(button).toHaveCSS('background-color', background);
        await expect(button.locator(icon)).toBeVisible();
        await expect(button.locator(icon)).toHaveCSS('stroke', ink);
      };
      await expectIcon('.account-arrow');
      let pending;
      await page.route('**/profile/link', route => { pending = route; });
      await page.clock.pauseAt(60000);
      for (const confirmation of ['отправлена ссылка', 'повторно отправлена ссылка']) {
        await button.tap();
        await expectIcon('.account-spinner');
        await expect.poll(() => Boolean(pending)).toBe(true);
        await pending.fulfill({ status: 202 });
        pending = undefined;
        await expectIcon('.account-check');
        await expect(form.getByRole('status')).toContainText(confirmation);
        await page.clock.fastForward(2000);
        await expectIcon('.account-resend');
        await expect(button).toBeEnabled();
      }
    });
  }
});

for (const mobile of [false, true]) {
  test(`signed-in ${mobile ? 'mobile' : 'desktop'} account navigation never opens the sign-in form`, async ({ page }) => {
    let respond;
    const pending = new Promise(resolve => { respond = resolve; });
    await page.route(url => url.pathname === '/profile', async route => {
      if (route.request().method() === 'HEAD') {
        await pending;
        await route.fulfill({ status: 200, headers: { 'Content-Language': mobile ? 'ru' : 'en', 'X-Account-Session': 'active' } });
      } else {
        await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Account</h1>' });
      }
    });
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(mobile ? '/en/consultation/' : '/consultation/');
    const check = page.waitForRequest(req => req.method() === 'HEAD' && new URL(req.url()).pathname === '/profile');
    await page.locator(mobile ? '.account-mobile-entry' : '.account-toggle').click();
    await check;
    await expect(page.locator('.account-menu')).toHaveJSProperty('open', false);
    await expect(page.locator('#account-login')).toHaveJSProperty('open', false);
    respond();
    await expect(page).toHaveURL(mobile ? /\/profile\?lang=en$/ : /\/profile\?lang=ru$/);
    await expect(page.getByRole('heading')).toHaveText('Account');
  });
}

test('a failed session check continues to the localized profile without asking for an email', async ({ page }) => {
  await page.route(url => url.pathname === '/profile', route => route.request().method() === 'HEAD'
    ? route.fulfill({ status: 503 })
    : route.fulfill({ contentType: 'text/html', body: '<h1>Account</h1>' }));
  await page.goto('/en/consultation/');
  await page.locator('.account-toggle').click();
  await expect(page).toHaveURL(/\/profile\?lang=en$/);
  await expect(page.getByRole('heading')).toHaveText('Account');
});

test('repeated activation shares one session check and Escape cancels its result', async ({ page }) => {
  const pending = Promise.withResolvers();
  let checks = 0;
  await page.route('**/profile', async route => {
    checks++;
    await pending.promise;
    await route.fulfill({ status: 404 });
  });
  await page.goto('/consultation/');
  const trigger = page.locator('.account-toggle');
  await trigger.click();
  await expect.poll(() => checks).toBe(1);
  await trigger.click();
  const cancelled = page.waitForEvent('requestfailed', req => new URL(req.url()).pathname === '/profile');
  await page.keyboard.press('Escape');
  pending.resolve();
  await cancelled;
  await expect(page.locator('.account-form')).toBeHidden();
  await expect(page).toHaveURL(/\/consultation\/$/);
  expect(checks).toBe(1);
  await trigger.click();
  await expect(page.locator('.account-form')).toBeVisible();
});

test('a missing mail response releases the submit button and preserves the address for a manual retry', async ({ page }) => {
  await page.clock.install();
  const pending = Promise.withResolvers();
  await page.route('**/profile/link', async route => {
    await pending.promise;
    await route.fulfill({ status: 202 });
  }, { times: 1 });
  await page.goto('/consultation/');
  await page.locator('.account-toggle').click();
  const form = page.locator('.account-form');
  const email = form.getByRole('textbox');
  await email.fill(address);
  const sending = page.waitForRequest(req => new URL(req.url()).pathname === '/profile/link');
  await email.press('Enter');
  await sending;
  await page.clock.fastForward(35_001);
  pending.resolve();
  await expect(form.getByRole('status')).toContainText('Проверьте почту');
  await expect(email).toHaveValue(address);
  await form.getByRole('button').click();
  await expect(form.getByRole('status')).toContainText('отправлена ссылка');
});

test('failed mail delivery keeps the address and permits another attempt', async ({ page }) => {
  await page.route('**/profile/link', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/consultation/');
  await page.locator('.account-toggle').click();
  const email = page.locator('.account-form input');
  await email.fill(address);
  await email.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Не удалось отправить письмо. Попробуйте еще раз.');
  await expect(email).toHaveValue(address);
  await page.locator('.account-form button').click();
  await expect(page.getByRole('status')).toContainText('отправлена ссылка');
});

test('an uncertain Postbox response asks the reader to check the mailbox', async ({ page }) => {
  await page.route('**/profile/link', route => route.fulfill({ status: 504 }));
  await page.goto('/en/consultation/');
  await page.locator('.account-toggle').click();
  const email = page.locator('.account-form input');
  await email.fill(address);
  await email.press('Enter');
  await expect(page.locator('.account-feedback')).toContainText('Check your inbox');
  await expect(email).toHaveValue(address);
});
