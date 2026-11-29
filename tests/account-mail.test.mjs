import assert from 'node:assert/strict';
import test from 'node:test';
import { sendLoginLink } from '../account/function/mail.mjs';

test('Postbox receives one localized email from the blog using the function identity', async t => {
  const loginURL = new URL('https://zavarov.com/profile/confirm?t=fixture');
  const recipient = 'reader@example.org';
  let status = 200;
  const delivery = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }));
  for (const [language, action] of [['ru', 'Войти в кабинет'], ['en', 'Sign in to your account']]) {
    await sendLoginLink({ iamToken: 'fixture', recipient, loginURL, language });
    const [url, request] = delivery.mock.calls.at(-1).arguments;
    assert.equal(url, 'https://postbox.cloud.yandex.net/v2/email/outbound-emails');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers['X-YaCloud-SubjectToken'], 'fixture');
    const letter = JSON.parse(request.body);
    assert.equal(letter.FromEmailAddress, 'info@zavarov.com');
    assert.deepEqual(letter.Destination.ToAddresses, [recipient]);
    assert.ok(letter.Content.Simple.Body.Html.Data.includes('>' + action + '</a>'));
    assert.ok(letter.Content.Simple.Body.Text.Data.includes(loginURL.href));
  }
  status = 403;
  await assert.rejects(sendLoginLink({ iamToken: 'fixture', recipient, loginURL }), /HTTP 403/);
});
