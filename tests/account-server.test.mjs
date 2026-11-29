import assert from 'node:assert/strict';
import test from 'node:test';
import { handleAccount } from '../account/function/server.mjs';
import { accountStore, documentAPI, sessionLifetime } from '../account/function/store.mjs';

const origin = 'https://zavarov.com';
const token = 'a'.repeat(43);
function invoke(deps, method, path, options = {}) {
  const url = new URL(path, origin);
  const event = {
    rawPath: url.pathname, queryStringParameters: Object.fromEntries(url.searchParams),
    requestContext: { http: { method, sourceIp: '127.0.0.1' } },
    headers: { origin, ...options.headers }, cookies: options.cookies, body: options.body,
    isBase64Encoded: options.base64 ?? false,
  };
  return handleAccount(event, deps);
}
const requestMail = (deps, email, lang = 'ru') => invoke(deps, 'POST', '/profile/link', {
  headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, lang }),
});
const confirm = (deps, link) => invoke(deps, 'POST', '/profile/confirm', {
  headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: link }).toString(),
});

test('the gateway requires a session, validates requests and reports mail delivery accurately', async () => {
  const deliveries = [];
  const cancelled = [];
  const deps = { store: {
    issue: async () => token, cancel: async link => cancelled.push(link),
  }, deliver: async message => deliveries.push(message) };
  for (const path of ['/profile', '/profile/']) {
    const guest = await invoke(deps, 'GET', path);
    assert.equal(guest.statusCode, 404);
    assert.equal(guest.headers['Cache-Control'], 'private, no-store');
  }
  assert.equal((await invoke(deps, 'POST', '/profile/link', { headers: { origin: '' } })).statusCode, 403);
  assert.equal((await requestMail(deps, 'two@example.org,three@example.org')).statusCode, 422);
  assert.equal((await requestMail(deps, 'Reader+notes@EXAMPLE.ORG', 'en')).statusCode, 202);
  const [mail] = deliveries;
  assert.equal(mail.language, 'en');
  assert.equal(mail.recipient, 'Reader+notes@example.org');
  assert.equal(mail.loginURL.href, origin + '/profile/confirm?t=' + token);
  deps.deliver = async () => { throw new Error('unavailable'); };
  assert.equal((await requestMail(deps, mail.recipient)).statusCode, 503);
  assert.deepEqual(cancelled, [token]);
  deps.store.issue = async () => null;
  assert.equal((await requestMail(deps, mail.recipient)).statusCode, 429);
});

test('previewing a link is read-only and confirmed sessions open the production profile', async () => {
  let redeemed = 0;
  let signedOut = false;
  const deps = { store: {
    link: async () => ({ email: 'user@example.org', lang: 'en' }),
    redeem: async () => { redeemed++; return redeemed === 1 ? token : null; },
    session: async id => id === token && !signedOut ? { lang: 'en' } : null,
    logout: async () => { signedOut = true; },
  } };
  const path = '/profile/confirm?t=' + token;
  assert.match((await invoke(deps, 'GET', path)).body, /Confirm sign-in/);
  assert.equal((await invoke(deps, 'HEAD', path)).body, '');
  assert.equal(redeemed, 0);
  const response = await confirm(deps, token);
  assert.equal(response.statusCode, 303);
  assert.equal(response.headers.Location, '/profile');
  const cookie = response.headers['Set-Cookie'];
  for (const s of ['__Host-', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Secure']) assert.ok(cookie.includes(s));
  assert.equal((await confirm(deps, token)).statusCode, 410);
  const cookies = [cookie.split(';')[0]];
  assert.match((await invoke(deps, 'GET', '/profile', { cookies })).body, /My account/);
  assert.equal((await invoke(deps, 'HEAD', '/profile', { cookies })).headers['X-Account-Session'], 'active');
  const logout = await invoke(deps, 'POST', '/profile/logout', { cookies });
  assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);
  assert.equal((await invoke(deps, 'GET', '/profile', { cookies })).statusCode, 404);
});

// Run against a disposable DynamoDB-compatible table, never the production identity table.
const endpoint = process.env.ACCOUNT_TEST_DOCAPI;
test('Document API atomically redeems one link across instances, expires sessions and enforces mail budgets',
  { skip: !endpoint }, async () => {
    assert.ok(['localhost', '127.0.0.1'].includes(new URL(endpoint).hostname), 'Use a disposable local database');
    const call = documentAPI(endpoint, 'local-test');
    let now = Math.floor(Date.now() / 1000);
    const store = () => accountStore(call, () => now);
    const email = 'test-' + crypto.randomUUID() + '@example.org';
    const ip = crypto.randomUUID();
    const first = await store().issue(email, 'en', ip);
    const sibling = await store().issue(email, 'ru', ip);
    assert.equal((await store().link(first)).email, email);
    const sessions = (await Promise.all([store().redeem(first), store().redeem(first)])).filter(Boolean);
    assert.equal(sessions.length, 1);
    assert.equal(await store().redeem(sibling), null);
    assert.equal((await store().session(sessions[0])).lang, 'en');
    const extra = await store().issue(email, 'en', ip);
    await store().cancel(extra);
    assert.equal(await store().redeem(extra), null);
    await store().issue(email, 'en', ip);
    const last = await store().issue(email, 'en', ip);
    assert.equal(await store().issue(email, 'en', ip), null);
    now += 900;
    assert.equal(await store().link(last), null);
    assert.ok(await store().issue(email, 'en', ip));
    now += sessionLifetime;
    assert.equal(await store().session(sessions[0]), null);
  });
