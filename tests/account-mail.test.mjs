import assert from 'node:assert/strict';
import test from 'node:test';
import { PostboxRejection, sendLoginLink } from '../account/function/mail.mjs';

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
    const { Html, Text } = letter.Content.Simple.Body;
    const [firstLine, secondLine] = Text.Data.split('\n\n')[1].split('\n');
    assert.ok(Html.Data.includes('>' + action + '</a>'));
    assert.ok(Html.Data.includes('href="' + loginURL.href + '"'));
    assert.ok(firstLine && secondLine && Html.Data.includes(firstLine + '<br>' + secondLine));
    assert.ok(Text.Data.includes(loginURL.href));
  }
  status = 403;
  const send = () => sendLoginLink({ iamToken: 'fixture', recipient, loginURL });
  await assert.rejects(send, PostboxRejection);
  for (status of [408, 500, 504]) {
    await assert.rejects(send, error => !(error instanceof PostboxRejection) && error.message.includes(String(status)));
  }
});

test('invitations use the shared title in both languages and keep untitled events readable', async t => {
  const { sendEventNotice } = await import('../account/function/mail.mjs');
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 200 }));
  for (const [language, type, materials] of [
    ['ru', 'seminar', 'материалы семинара'], ['ru', 'consultation', 'материалы консультации'],
    ['en', 'seminar', 'seminar materials'], ['en', 'consultation', 'consultation materials'],
  ]) {
    const title = type === 'seminar' ? 'Продукт <А> & команда' : undefined;
    const item = { id: crypto.randomUUID(), type, title };
    const token = 'a'.repeat(43);
    await sendEventNotice({ iamToken: 'test', item, recipient: 'reader@example.org', language, token });
    const letter = JSON.parse(request.mock.calls.at(-1).arguments[1].body);
    assert.deepEqual(letter.Destination, { ToAddresses: ['reader@example.org'] });
    const { Subject, Body } = letter.Content.Simple;
    assert.ok(Subject.Data.includes(materials));
    assert.ok(Body.Text.Data.includes(materials));
    assert.ok(Body.Html.Data.includes(materials));
    if (title) {
      assert.ok(Subject.Data.includes(title));
      assert.ok(Body.Text.Data.includes(title));
      assert.ok(Body.Html.Data.includes('Продукт &lt;А&gt; &amp; команда'));
    }
    const href = 'https://zavarov.com/profile/open?lang=' + language + '&event=' + item.id + '&t=' + token;
    assert.ok(Body.Text.Data.includes(href));
    assert.ok(Body.Html.Data.includes(href.replaceAll('&', '&amp;')));
    const action = language === 'ru' ? 'Войти в кабинет' : 'Sign in to your account';
    assert.ok(Body.Text.Data.includes(action + ': ' + href));
    assert.doesNotMatch(Subject.Data + '\n' + Body.Text.Data.replace(href, ''), /событи|\bevent\b/i);
    await sendLoginLink({ iamToken: 'test', recipient: 'reader@example.org', loginURL: new URL(href), language });
    const login = JSON.parse(request.mock.calls.at(-1).arguments[1].body).Content.Simple.Body.Html.Data;
    const anchor = login.match(/<a\b[^>]*>[^<]+<\/a>/)[0];
    assert.ok(Body.Html.Data.includes(anchor));
  }
});
