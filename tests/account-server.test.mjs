import { ga4Property, googleAccessToken, googleMarkings, googleVisitors } from '../account/function/google-analytics.mjs';
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { migrateDirectory } from '../account/deploy/migrate-directory.mjs';
import tableSchema from '../account/deploy/table.json' with { type: 'json' };
import { accountId } from '../account/function/identity.mjs';
import { countRegistrations } from '../account/function/directory.mjs';
import { eventMaterials } from '../account/function/event-pages.mjs';
import { readEventForm } from '../account/function/events.mjs';
import { collectAnalytics, readAnalytics, readMarkings, reportDays } from '../account/function/analytics.mjs';
import { materialStore } from '../account/function/materials.mjs';
import { publishLink } from '../account/function/material-links.mjs';
import { materialAdmin } from '../account/material-admin.mjs';
import { PostboxRejection } from '../account/function/mail.mjs';
import { accountPage } from '../account/function/pages.mjs';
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
  return handleAccount(event, { layout: async () => ({ blog: (_title, content = '') => content }), ...deps });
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
  let layoutReads = 0;
  const offline = { layout: async () => { layoutReads++; throw new Error('Layout offline'); } };
  const head = await invoke(offline, 'HEAD', '/profile');
  assert.equal(head.statusCode, 404);
  assert.equal(head.body, '');
  assert.equal(head.headers['X-Account-Session'], undefined);
  assert.equal(layoutReads, 0);
  assert.equal((await invoke(offline, 'GET', '/profile')).statusCode, 404);
  assert.equal(layoutReads, 1);
  assert.equal((await invoke(deps, 'POST', '/profile/link', { headers: { origin: '' } })).statusCode, 403);
  assert.equal((await requestMail(deps, 'two@example.org,three@example.org')).statusCode, 422);
  assert.equal((await requestMail(deps, 'Reader+notes@EXAMPLE.ORG', 'en')).statusCode, 202);
  const [mail] = deliveries;
  assert.equal(mail.language, 'en');
  assert.equal(mail.recipient, 'Reader+notes@example.org');
  assert.equal(mail.loginURL.href, origin + '/profile/confirm?t=' + token);
  deps.deliver = async () => { throw new Error('timeout after submission'); };
  assert.equal((await requestMail(deps, mail.recipient)).statusCode, 504);
  assert.deepEqual(cancelled, []);
  deps.deliver = async () => { throw new PostboxRejection('HTTP 403'); };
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
    recordVisit: async () => {},
    session: async id => id === token && !signedOut ? { owner: 'test-owner', lang: 'en' } : null,
    logout: async () => { signedOut = true; return 'en'; },
  }, materials: { list: async () => [] } };
  const path = '/profile/confirm?t=' + token;
  const transition = await invoke(deps, 'GET', path);
  assert.match(transition.body, /<form method="post"/);
  assert.doesNotMatch(transition.body, /user@example.org|Confirm sign-in/);
  assert.match(transition.headers['Content-Security-Policy'], /script-src 'sha256-/);
  assert.equal((await invoke(deps, 'HEAD', path)).body, '');
  assert.equal(redeemed, 0);
  assert.match(transition.body, /action="\/profile\/confirm\?lang=en"/);
  const failure = await invoke({ store: { redeem: async () => { throw new Error('temporarily offline'); } } },
    'POST', '/profile/confirm?lang=en', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + token });
  assert.equal(failure.statusCode, 503);
  assert.equal(failure.headers['Content-Language'], 'en');
  assert.match(failure.body, /href="\/en\/" data-request-login>Request a new sign-in link/);
  assert.ok(!failure.body.includes(token));
  const response = await confirm(deps, token);
  assert.equal(response.statusCode, 303);
  assert.equal(response.headers.Location, '/profile');
  const cookie = response.headers['Set-Cookie'];
  for (const s of ['__Host-', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Secure']) assert.ok(cookie.includes(s));
  assert.equal((await confirm(deps, token)).statusCode, 410);
  const cookies = [cookie.split(';')[0]];
  assert.match((await invoke(deps, 'GET', '/profile', { cookies })).body, /My materials/);
  const headOnly = { store: deps.store, layout: () => assert.fail('HEAD must not load the layout') };
  for (const input of [
    { cookies },
    { cookies: ['other=1; ' + cookies[0]] },
    { cookies: [], headers: { cookie: 'other=1; ' + cookies[0] } },
  ]) {
    const head = await invoke(headOnly, 'HEAD', '/profile', input);
    assert.equal(head.statusCode, 200);
    assert.equal(head.headers['X-Account-Session'], 'active');
    assert.equal(head.headers['Content-Language'], 'en');
    assert.equal(head.body, '');
  }
  const offline = { store: { session: async () => { throw new Error('Unavailable'); }, logout: deps.store.logout } };
  const unavailable = await invoke(offline, 'HEAD', '/profile', { cookies });
  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.headers['X-Account-Session'], undefined);
  const retry = await invoke(offline, 'GET', '/profile?lang=en', { cookies });
  assert.equal(retry.statusCode, 503);
  assert.match(retry.body, /<h1 id="unavailable">Account temporarily unavailable<\/h1>/);
  assert.match(retry.body, /<a href="">Try again<\/a>/);
  assert.doesNotMatch(retry.body, /\/profile\/logout/);
  // A confirmed reader can still sign out on a failed material read with an older site shell.
  const oldShell = await invoke({
    ...deps, materials: { targetFor: async () => { throw new Error('Unavailable'); } },
  }, 'GET', '/profile/materials/webinar', { cookies });
  assert.equal(oldShell.statusCode, 503);
  assert.match(oldShell.body, /<form method="post" action="\/profile\/logout">/);
  const brokenLayout = { ...deps, layout: async () => { throw new Error('No valid template'); } };
  const degraded = await invoke(brokenLayout, 'GET', '/profile', { cookies });
  assert.equal(degraded.statusCode, 503);
  assert.equal(degraded.headers['Content-Type'], 'text/plain; charset=utf-8');
  assert.equal(degraded.headers['X-Account-Session'], undefined);
  assert.equal(degraded.body, 'Account temporarily unavailable');
  const logout = await invoke(offline, 'POST', '/profile/logout', { cookies });
  assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);
  assert.equal(logout.headers.Location, '/en/');
  assert.equal((await invoke(deps, 'GET', '/profile', { cookies })).statusCode, 404);
});

// Run against a disposable DynamoDB-compatible table, never the production identity table.
const endpoint = process.env.ACCOUNT_TEST_DOCAPI;
let call;
before(async () => {
  if (!endpoint) return;
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(endpoint).hostname), 'Use a disposable local database');
  // Moto uses the credential scope to route localhost requests to DynamoDB.
  call = documentAPI(endpoint, 'local-test/20200101/us-east-1/dynamodb/aws4_request');
  try {
    await call('CreateTable', tableSchema);
  } catch (error) {
    if (error.code !== 'ResourceInUseException') throw error;
  }
  await migrateDirectory(call);
});

test('GA4 counts distinct visitors by property day and separates empty days from missing statistics', async () => {
  const now = Date.parse('2027-01-01T22:00:00Z');
  const { moscow, utc } = reportDays(now);
  assert.equal(moscow, '2027-01-01');
  assert.equal(utc, '2026-12-31');
  const base = { dimensionHeaders: [{ name: 'date' }], metricHeaders: [{ name: 'totalUsers' }], metadata: { timeZone: 'Europe/Moscow' } };
  const row = (date, value) => ({ dimensionValues: [{ value: date }], metricValues: [{ value }] });
  const result = await googleVisitors('test', { now, request: async (url, options) => {
    assert.equal(url, 'https://analyticsdata.googleapis.com/v1beta/properties/422747198:runReport');
    assert.equal(options.headers.Authorization, 'Bearer test');
    const query = JSON.parse(options.body);
    assert.deepEqual(query.metrics, [{ name: 'totalUsers' }]);
    assert.deepEqual(query.dimensions, [{ name: 'date' }]);
    assert.deepEqual(query.dateRanges, [{ startDate: '2daysAgo', endDate: 'yesterday' }]);
    assert.deepEqual(query.dimensionFilter.filter.inListFilter.values, ['zavarov.com', 'www.zavarov.com']);
    return Response.json({ ...base, rows: [row('20261231', '8')], rowCount: 1 });
  } });
  assert.deepEqual(result, { property: ga4Property, value: 0, change: -8, day: moscow, timeZone: 'Europe/Moscow' });
  const report = fields => googleVisitors('test', { now, request: async () => Response.json({ ...base, ...fields }) });
  assert.equal((await report({})).value, 0);
  assert.equal((await report({ rowCount: 2, rows: [row('20270101', '9'), row('20261231', '4')] })).change, 5);
  assert.equal((await report({ metadata: { timeZone: 'America/New_York' } })).day, utc);
  await assert.rejects(report({ metadata: { timeZone: 'Europe/Moscow', subjectToThresholding: true } }));
  await assert.rejects(report({ rowCount: 1, rows: [row('20270101', '')] }));
  await assert.rejects(report({ rowCount: 1, rows: [row('20260101', '4')] }));
  await assert.rejects(report({ rowCount: 2, rows: [row('20270101', '4')] }));
  await assert.rejects(report({ metricHeaders: [] }));
  await assert.rejects(googleVisitors('test', { request: async () => new Response(null, { status: 403 }) }));
});

test('MetkaID counts only new verified copies in the production stream', async () => {
  const empty = { kind: 'analyticsData#runReport', metadata: { timeZone: 'Europe/Moscow' } };
  const full = { ...empty, metricHeaders: [{ name: 'eventCount' }], rows: [{ metricValues: [{ value: '42' }] }], rowCount: 1 };
  assert.equal(await googleMarkings('token', async (url, options) => {
    assert.equal(url, 'https://analyticsdata.googleapis.com/v1beta/properties/571601702:runReport');
    const query = JSON.parse(options.body);
    assert.deepEqual(query.dateRanges, [{ startDate: '2026-12-25', endDate: 'today' }]);
    assert.deepEqual(query.metrics, [{ name: 'eventCount' }]);
    assert.equal(query.dimensions, undefined);
    assert.deepEqual(query.dimensionFilter.andGroup.expressions.map(({ filter }) =>
      [filter.fieldName, filter.stringFilter.matchType, filter.stringFilter.value]), [
      ['eventName', 'EXACT', 'pdf_mark_success'], ['streamId', 'EXACT', '16624687067'], ['hostName', 'EXACT', 'metkaid.com'],
    ]);
    return Response.json(full);
  }), 42);
  const report = data => googleMarkings('token', async () => Response.json(data));
  assert.equal(await report(empty), 0);
  for (const data of [{}, { ...full, rows: [] }, { ...full, rows: [{ metricValues: [{ value: '-1' }] }] },
    { ...full, metadata: { ...empty.metadata, subjectToThresholding: true } }]) await assert.rejects(report(data));
  await assert.rejects(googleMarkings('token', async () => new Response(null, { status: 403 })));
});

test('the public counter returns only the saved total, including zero, and never runs a report', async () => {
  let item;
  const call = async (action, args) => {
    assert.equal(args.Key.id.S, 'public:metkaid');
    if (action === 'GetItem') return { Item: item };
    assert.equal(action, 'UpdateItem');
    item = { markings: args.ExpressionAttributeValues[':total'], other: { S: 'private' } };
  };
  const get = () => invoke({ markings: () => readMarkings(call) }, 'GET', '/profile/metkaid-marks.json?metric=balance');
  assert.equal((await get()).statusCode, 503);
  for (const value of [0, 42]) {
    assert.deepEqual(await collectAnalytics({ call, sources: { markings: () => value } }), []);
    const response = await get();
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { markings: value });
  }
  assert.deepEqual(await collectAnalytics({ call, sources: { markings: () => NaN } }), ['markings']);
  assert.equal(await readMarkings(call), 42);
});

test('the public total survives an older report', { skip: !endpoint }, async () => {
  for (const value of [0, 12, 0, 7]) {
    assert.deepEqual(await collectAnalytics({ call, sources: { markings: () => value } }), []);
  }
  assert.equal(await readMarkings(call), 12);
});

test('missing or unrelated Lockbox entries cannot authorize a Google report', async () => {
  await assert.rejects(googleAccessToken('test-id', 'runtime', async (url, options) => {
    assert.equal(url, 'https://payload.lockbox.api.cloud.yandex.net/lockbox/v1/secrets/test-id/payload');
    assert.equal(options.headers.Authorization, 'Bearer runtime');
    return Response.json({ entries: [{ key: 'token', textValue: 'legacy' }] });
  }), /Missing GA4 service account/);
  await assert.rejects(googleAccessToken('test-id', 'runtime', async () =>
    Response.json({ entries: [{ key: 'service_account', textValue: '{"type":"authorized_user"}' }] })), /Invalid GA4 service account/);
});

test('analytics keeps the last successful reading per source across failures and out-of-order refreshes',
  { skip: !endpoint }, async () => {
    const now = Date.now();
    const sources = {
      visitors: ({ moscow }) => ({ value: 8, change: 2, day: moscow, timeZone: 'Europe/Moscow', property: ga4Property }),
      registrations: ({ moscow }) => ({ value: 3, day: moscow }),
      balance: () => ({ value: 75.20, currency: 'RUB' }),
      expense: ({ utc }) => ({ value: 0, currency: 'RUB', day: utc }),
    };
    assert.deepEqual(await collectAnalytics({ call, sources, now }), []);
    assert.deepEqual(await collectAnalytics({ call, sources: { ...sources,
      visitors: () => { throw new Error('GA4 offline'); },
      balance: () => ({ value: 74.15, currency: 'RUB' }),
    }, now: now + 1000 }), ['visitors']);
    await collectAnalytics({ call, sources: { ...sources, visitors: () => { throw new Error('offline'); } }, now });
    assert.deepEqual(await collectAnalytics({ call, now: now + 2000, sources: {
      visitors: () => ({ ...sources.visitors(reportDays(now)), day: '2001-01-01' }),
      balance: () => ({ value: NaN, currency: 'RUB' }),
      registrations: ({ moscow }) => ({ day: moscow, value: -1 }),
    } }), ['visitors', 'balance', 'registrations']);
    const { visitors, registrations, balance, expense } = await readAnalytics(call);
    assert.equal(visitors.value, 8);
    assert.equal(visitors.at, new Date(now).toISOString());
    assert.equal(balance.value, 74.15);
    assert.equal(expense.value, 0);
    assert.equal(registrations.value, 3);
  });

test('daily registrations count the matching index prefix across result pages', async () => {
  const cursor = { directoryGroup: { S: 'users' }, directoryOrder: { S: '2026-11-30/example' } };
  let queries = 0;
  const result = await countRegistrations(async (op, params) => {
    assert.equal(op, 'Query');
    assert.equal(params.Select, 'COUNT');
    assert.equal(params.ExpressionAttributeValues[':prefix'].S, '2026-11-30/');
    assert.deepEqual(params.ExclusiveStartKey, queries ? cursor : undefined);
    return ++queries === 1 ? { Count: 3, LastEvaluatedKey: cursor } : { Count: 2 };
  }, '2026-11-30');
  assert.deepEqual(result, { value: 5, day: '2026-11-30' });
});

test('Document API atomically redeems one link across instances, expires sessions and enforces mail budgets',
  { skip: !endpoint }, async () => {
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
    assert.equal(await store().logout(sessions[0]), 'en');
    assert.equal(await store().logout(sessions[0]), undefined);
  });

test('a link issued while an earlier email is redeemed uses the new account generation',
  { skip: !endpoint }, async () => {
    const store = accountStore(call);
    const email = crypto.randomUUID() + '@example.org';
    const ip = crypto.randomUUID();
    const first = await store.issue(email, 'ru', ip);
    let overlap = true;
    const concurrent = accountStore(async (action, input) => {
      if (overlap && action === 'TransactWriteItems') {
        overlap = false;
        assert.ok(await store.redeem(first));
      }
      return call(action, input);
    });
    const next = await concurrent.issue(email, 'en', ip);
    assert.equal((await store.link(next)).lang, 'en');
    assert.ok(await store.redeem(next));
  });

test('webinar links authorize each attendee on every opening and preserve the session', async () => {
  const sessions = ['a', 'b', 'c'].map(c => c.repeat(43));
  const attendees = new Set(sessions.slice(0, 2));
  const deps = {
    store: { recordVisit: async () => {}, session: async owner => sessions.includes(owner) && { owner, lang: 'ru' } },
    materials: {
      list: async owner => attendees.has(owner) ? [{ id: 'strategy', title: 'Стратегия <2026>' }] : [],
      targetFor: async (owner, id) => attendees.has(owner) && id === 'strategy' ? { objectKey: 'webinars/strategy.mp4' } : null,
    },
    sign: async key => { assert.equal(key, 'webinars/strategy.mp4'); return 'https://storage.example/signed'; },
  };
  const open = (path, token) => invoke(deps, 'GET', path, { cookies: token ? ['__Host-zavarov-session=' + token] : [] });
  const path = '/profile/materials/strategy';
  for (const member of attendees) {
    assert.match((await open('/profile', member)).body, /Стратегия &lt;2026&gt;/);
    const result = await open(path, member);
    assert.equal(result.statusCode, 302);
    assert.equal(result.headers.Location, 'https://storage.example/signed');
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
    assert.equal(result.headers['Set-Cookie'], undefined);
  }
  for (const lang of ['en', 'ru']) {
    const profile = await open('/profile?lang=' + lang, sessions[0]);
    assert.ok(profile.body.includes('href="' + path + '?lang=' + lang + '"'));
    const missing = await open('/profile/materials/missing?lang=' + lang, sessions[0]);
    assert.equal(missing.headers['Content-Language'], lang);
  }
  attendees.delete(sessions[0]);
  for (const token of [sessions[0], sessions[2], undefined]) {
    const response = await open(path, token);
    assert.equal(response.statusCode, 404);
    assert.equal(response.headers.Location, undefined);
    assert.doesNotMatch((await open('/profile', token)).body, /Стратегия/);
  }
  assert.equal((await open(path, sessions[1])).statusCode, 302);
});

test('one catalog item can be independently granted, renamed and revoked across accounts',
  { skip: !endpoint }, async () => {
    const admin = materialAdmin(call);
    const library = materialStore(call);
    const id = crypto.randomUUID();
    const a = accountId(id + 'a@example.org');
    const b = accountId(id + 'b@example.org');
    const item = { id, objectKey: id + '.mp4', title: 'Запись', titleEn: 'Recording' };
    await assert.rejects(admin.changeAccess(id, a, true));
    await admin.reserve(id, item.objectKey);
    await assert.rejects(admin.changeAccess(id, a, true));
    await assert.rejects(admin.reserve(id, 'unrelated.mp4'));
    await admin.publish(item);
    for (const owner of [a, b, a]) await admin.changeAccess(id, owner, true);
    assert.deepEqual(await library.list(a, 'en'), [{ id, title: 'Recording' }]);
    assert.deepEqual(await library.list(b, 'ru'), [{ id, title: 'Запись' }]);
    await assert.rejects(admin.publish({ ...item, objectKey: 'unrelated.mp4' }));
    await admin.rename(id, 'Вебинар');
    assert.deepEqual(await library.list(b, 'en'), [{ id, title: 'Вебинар' }]);
    for (let i = 0; i < 2; i++) await admin.changeAccess(id, a, false);
    assert.deepEqual(await library.list(a, 'ru'), []);
    assert.equal(await library.targetFor(a, id), null);
    assert.deepEqual(await library.targetFor(b, id), { objectKey: item.objectKey });
  });

test('only an administrator can publish HTTPS links and failed submissions keep their fields', async () => {
  const path = '/profile/admin/links?lang=en';
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  const cookies = ['__Host-zavarov-session=' + token];
  const values = { title: 'Meeting notes', url: 'https://example.org/notes?a=1&b=2', recipients: 'first@example.org\nsecond@example.org' };
  let owner = 'reader';
  const saved = [];
  const deps = { adminOwner: 'admin', store: { session: async () => ({ owner, lang: 'ru' }) },
    publishLink: async (link, who) => saved.push({ link, who }) };
  const post = (values, options = {}) => invoke(deps, 'POST', path, { cookies, headers, body: new URLSearchParams(values).toString(), ...options });
  for (const credentials of [[], cookies]) {
    assert.equal((await invoke(deps, 'GET', path, { cookies: credentials })).statusCode, 404);
    assert.equal((await post(values, { cookies: credentials })).statusCode, 404);
  }
  owner = 'admin';
  assert.equal((await post(values, { headers: { ...headers, origin: 'https://other.example' } })).statusCode, 403);
  assert.equal((await post(values, { headers: { 'content-type': 'text/plain' } })).statusCode, 415);
  for (const invalid of [{ url: '/relative' }, { url: 'http://example.org/' }, { url: 'https://user@example.org' }, { url: 'javascript:void(0)' }, { recipients: 'first@example.org, invalid' }, { title: ' ' }]) {
    const result = await post({ ...values, ...invalid });
    assert.equal(result.statusCode, 422);
    assert.match(result.body, /aria-invalid="true"/);
  }
  assert.equal(saved.length, 0);
  const result = await post(values);
  assert.equal(result.statusCode, 303);
  assert.equal(result.headers.Location, '/profile?lang=en#events');
  assert.equal(result.headers['Set-Cookie'], undefined);
  assert.deepEqual(saved, [{ who: 'admin', link: { url: values.url, title: values.title, titleEn: '',
    owners: ['first@example.org', 'second@example.org'].map(accountId) } }]);
  deps.publishLink = async () => { throw new Error('temporary'); };
  const failed = await post(values);
  assert.equal(failed.statusCode, 503);
  assert.match(failed.body, /Publication could not finish/);
  assert.match(failed.body, /notes\?a=1&amp;b=2/);
});

test('a shared external link survives retries, respects each grant and never calls object storage',
  { skip: !endpoint }, async () => {
    const library = materialStore(call);
    const admin = materialAdmin(call);
    const url = 'https://example.org/' + crypto.randomUUID() + '#chapter';
    const owners = Array.from({ length: 28 }, () => accountId(crypto.randomUUID() + '@example.org'));
    const publisher = 'publisher-' + crypto.randomUUID();
    const link = { url, title: 'Запись', titleEn: 'Recording', owners: [...owners, owners[0]] };
    for (let i = 0; i < 2; i++) await publishLink(call, link, publisher);
    const [item] = await library.list(publisher, 'ru');
    assert.equal(item.title, link.title);
    const path = '/profile/materials/' + item.id;
    const open = owner => invoke({ store: { session: async () => ({ owner, lang: 'en' }), recordVisit: async () => {} },
      materials: library, sign: () => assert.fail('External URLs go directly to their host') }, 'GET', path,
    { cookies: ['__Host-zavarov-session=' + token] });
    for (const owner of [owners[0], owners.at(-1)]) {
      assert.deepEqual(await library.list(owner, 'en'), [{ id: item.id, title: link.titleEn }]);
      assert.equal((await open(owner)).headers.Location, url);
    }
    assert.equal((await open('unassigned')).statusCode, 404);
    await assert.rejects(admin.reserve(item.id, 'some/file.mp4'));
    await admin.changeAccess(item.id, owners[0], false);
    assert.equal((await open(owners[0])).statusCode, 404);
    assert.equal((await open(owners[1])).headers.Location, url);
  });

test('the owner sees whole-ruble daily spending in both languages, with ties rounded away from zero', () => {
  for (const [amount, rubles] of [[3.58, 4], [3.5, 4], [3.49, 3], [0.5, 1], [0.49, 0], [0, 0], [-0.49, 0], [-1.5, -2]]) {
    for (const lang of ['ru', 'en']) {
      const body = accountPage({ profile: (_, html) => html }, lang, 'users', {
        signedIn: true, analytics: { registrations: { value: 0 }, expense: { value: amount, currency: 'RUB', day: '2026-11-29' } },
      });
      const number = Math.abs(rubles);
      const signed = rubles > 0 ? '−' : '';
      const expected = lang === 'ru' ? signed + number + '\u00a0₽' : signed + '₽' + number;
      assert.doesNotMatch(body, /account-analytics-change/);
      if (rubles === 0) assert.doesNotMatch(body, /account-analytics-expense/);
      else assert.ok(body.includes(`account-analytics-expense" data-direction="down">${expected} `), `${lang}: ${amount}`);
    }
  }
});

test('only a verified owner session can read the directory and HEAD never loads it or counts a visit', async () => {
  const admin = accountId('owner@example.org');
  const reader = accountId('reader@example.org');
  let owner = reader;
  let reads = 0;
  let visits = 0;
  let lists = 0;
  let analyticsReads = 0;
  let inventoryReads = 0;
  const deps = { adminOwner: admin, listObjects: async () => { inventoryReads++; return [{ key: 'events/old/asset/orphan.pdf', added: 1000, size: 2000000 }]; },
    analytics: async () => { analyticsReads++; return {}; }, store: {
    session: async () => ({ owner, lang: 'ru' }),
    recordVisit: async who => { assert.equal(who, owner); visits++; },
    listUsers: async () => {
      reads++;
      return { total: 51, users: [{ email: 'reader&one@example.org', registeredOn: '2026-11-29', lastVisitedOn: '2026-12-01' }] };
    },
  }, materials: { list: async () => { lists++; return []; } } };
  const cookies = ['__Host-zavarov-session=' + token];
  const path = '/profile?admin=true&email=owner@example.org';
  assert.equal((await invoke(deps, 'GET', path)).statusCode, 404);
  for (const adminOwner of [undefined, admin]) {
    const page = await invoke({ ...deps, adminOwner }, 'GET', path, { cookies });
    assert.match(page.body, /Материалы/);
    assert.doesNotMatch(page.body, /reader&amp;one|account-users|account-analytics|orphan\.pdf/);
  }
  owner = admin;
  await invoke(deps, 'HEAD', '/profile', { cookies });
  assert.equal(analyticsReads, 0);
  assert.equal(inventoryReads, 0);
  assert.deepEqual([reads, visits, lists], [0, 2, 2]);
  for (const [lang, title, events] of [['ru', 'Пользователи', 'События'], ['en', 'Users', 'Events']]) {
    const page = await invoke(deps, 'GET', '/profile?lang=' + lang, { cookies });
    assert.equal(page.headers['Cache-Control'], 'private, no-store');
    assert.ok(page.body.includes(`<h1 id="users">${title}</h1>`));
    assert.ok(page.body.includes(`<h1 id="events">${events}</h1>`));
    assert.match(page.body, /<td>orphan\.pdf<\/td><td>(?:Файл|File)<\/td><td class="beauty-align-end beauty-nowrap">2<\/td><td class="beauty-align-end">0<\/td>/);
    assert.match(page.body, /id="account-stat-users"[^>]*>51<\/a>/);
    assert.match(page.body, /reader&amp;one@example.org/);
    assert.match(page.body, /<time datetime="2026-11-29">/);
    assert.doesNotMatch(page.body, /materials-empty|materials-title-desktop/);
  }
  assert.deepEqual([reads, visits, lists], [2, 4, 4]);
  assert.equal(analyticsReads, 2);
  assert.equal(inventoryReads, 2);
  const directoryPage = await invoke(deps, 'GET', '/profile?after=cursor', { cookies });
  assert.equal(directoryPage.statusCode, 200);
  assert.match(directoryPage.body, /reader&amp;one@example.org/);
  assert.match(directoryPage.body, /href="\?lang=ru#users"/);
  assert.doesNotMatch(directoryPage.body, /id="events"|id="analytics"|id="materials"/);
  assert.deepEqual([analyticsReads, inventoryReads, lists], [2, 2, 4]);
  const noStorage = await invoke({ ...deps, listObjects: async () => { throw new Error('offline'); } }, 'GET', '/profile', { cookies });
  assert.equal(noStorage.statusCode, 200);
  assert.match(noStorage.body, /Не удалось загрузить список файлов/);
  assert.match(noStorage.body, /reader&amp;one@example.org/);
  const partial = await invoke({ ...deps, analytics: async () => { throw new Error('offline'); } }, 'GET', '/profile', { cookies });
  assert.equal(partial.statusCode, 200);
  assert.match(partial.body, /Нет данных/);
  assert.match(partial.body, /reader&amp;one@example.org/);
});

test('the directory includes only confirmed accounts, newest first, and visits advance by Moscow calendar day',
  { skip: !endpoint }, async () => {
    let time = Date.parse('2026-11-28T20:59:58Z') / 1000;
    const store = accountStore(call, () => time);
    const suffix = crypto.randomUUID() + '@example.org';
    const first = 'first-' + suffix, second = 'second-' + suffix, pending = 'pending-' + suffix;
    await store.issue(pending, 'ru', suffix);
    const login = async email => assert.ok(await store.redeem(await store.issue(email, 'ru', suffix)));
    await login(first);
    time += 1;
    await login(second);
    time += 2;
    await login(first);
    await store.recordVisit(accountId(first));
    time -= 3;
    await store.recordVisit(accountId(first));
    const rows = (await store.listUsers()).users.filter(user => user.email.endsWith(suffix));
    assert.deepEqual(rows.map(user => user.email), [second, first]);
    assert.deepEqual(rows.map(user => user.registeredOn), ['2026-11-28', '2026-11-28']);
    assert.deepEqual(rows.map(user => user.lastVisitedOn), ['2026-11-28', '2026-11-29']);
  });

test('the directory reads one bounded index page and a counter, and resumes below its last displayed row', async () => {
  const page = Array.from({ length: 51 }, (_, i) => ({ owner: { S: 'account:' + i }, directoryOrder: {
    S: '2026-11-29/001796000000/' + (51 - i).toString(16).padStart(64, '0'),
  } }));
  let condition;
  const store = accountStore(async (method, args) => {
    if (method === 'GetItem') return { Item: { total: { N: '51' } } };
    if (method === 'BatchGetItem') return { Responses: { consultation_account: args.RequestItems.consultation_account.Keys } };
    assert.equal(method, 'Query');
    assert.equal(args.TableName, 'consultation_users');
    assert.equal(args.ScanIndexForward, false);
    assert.equal(args.Limit, 51);
    condition = args.ExpressionAttributeValues[':before']?.S;
    return { Items: condition ? page.slice(50) : page };
  });
  const first = await store.listUsers();
  assert.equal(first.users.length, 50);
  assert.equal(first.total, 51);
  assert.equal(first.after, page[49].directoryOrder.S);
  const last = await store.listUsers(first.after);
  assert.equal(condition, first.after);
  assert.equal(last.users.length, 1);
  assert.equal(last.after, '');
});

test('migrating legacy registrations preserves known dates, unknown dates and the total on retry',
  { skip: !endpoint }, async () => {
    const suffix = crypto.randomUUID() + '@example.org';
    const store = accountStore(call);
    const epoch = Date.parse('2024-09-01T22:30:00Z') / 1000;
    for (const [label, fields] of [
      ['unknown', {}], ['epoch', { registeredAt: { N: String(epoch) } }],
      ['day', { registeredOn: { S: '2024-09-03' } }],
    ]) {
      const email = label + suffix;
      await call('PutItem', { TableName: tableSchema.TableName, Item: {
        id: { S: accountId(email) }, generation: { N: '1' }, email: { S: email }, ...fields,
      } });
    }
    await migrateDirectory(call);
    const directory = await store.listUsers();
    assert.deepEqual(directory.users.filter(user => user.email.endsWith(suffix)).map(user => user.registeredOn),
      ['2024-09-03', '2024-09-02', '']);
    const email = 'unknown' + suffix;
    assert.ok(await store.redeem(await store.issue(email, 'ru', suffix)));
    assert.equal(await migrateDirectory(call), 0);
    const after = await store.listUsers();
    assert.equal(after.total, directory.total);
    assert.equal(after.users.find(user => user.email === email).registeredOn, '');
  });

test('event validation never saves or schedules invitations, for any response format', async () => {
  const values = { id: crypto.randomUUID(), title: 'Preview', type: 'seminar' };
  const deps = { adminOwner: 'admin', store: { session: async () => ({ owner: 'admin', lang: 'ru' }) },
    events: { get: async () => null, save: assert.fail }, notify: assert.fail };
  for (const accept of ['*/*', 'text/html', 'application/json', 'application/json, */*']) {
    const post = (validate, fields) => invoke(deps, 'POST', '/profile/admin/events?validate=' + validate, {
      cookies: ['__Host-zavarov-session=' + token], headers: { accept, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });
    assert.equal((await post('1', values)).statusCode, 204);
    assert.equal((await post('1', { ...values, title: '' })).statusCode, 422);
    assert.equal((await post('1', { ...values, revision: crypto.randomUUID() })).statusCode, 409);
    assert.equal((await post('0', values)).statusCode, 400);
  }
});

test('an invitation issued during another sign-in uses the current generation only once',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const events = eventStore(call);
    const input = blankEvent();
    const recipient = input.id + '@example.org';
    input.recipients = [recipient];
    await events.save(input, assert.fail, 'ru', async () => {});
    const message = { item: await events.get(input.id), recipient, language: 'ru' };
    const store = accountStore(call);
    await store.registerInvitee(recipient, message.item);
    const login = await store.issue(recipient, 'ru', input.id);
    let signedIn = false;
    const racingStore = accountStore(async (action, data) => {
      if (!signedIn && data.TransactItems?.some(op => op.Put?.Item?.id?.S?.startsWith('event-notice:'))) {
        signedIn = true;
        assert.ok(await store.redeem(login));
      }
      return call(action, data);
    });
    const invitation = await racingStore.claimInvitation(message);
    assert.ok(signedIn && invitation);
    assert.equal(await store.claimInvitation(message), null);
    assert.ok(await store.redeem(invitation, message.item));
  });

test('only committed edits populate the participant index; large grants resume before notification',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const events = eventStore(call);
    const base = blankEvent();
    const admin = accountId('owner@example.org');
    const notify = async () => {};
    await events.save(base, assert.fail, 'ru', notify);
    const { revision } = await events.get(base.id);
    const recipient = base.id + '@example.org';
    let concurrentEdit = true;
    const racing = eventStore(async (action, data) => {
      if (concurrentEdit && data.TransactItems?.some(op => op.Put?.Item?.document)) {
        concurrentEdit = false;
        await events.save({ ...base, revision, title: 'Winner' }, assert.fail, 'ru', notify);
      }
      return call(action, data);
    });
    assert.equal(await racing.save({ ...base, revision, recipients: [recipient] }, assert.fail, 'ru', notify), 'conflict');
    const indexed = async email => (await call('GetItem', { TableName: 'consultation_users', ConsistentRead: true,
      Key: { directoryGroup: { S: 'events:' + accountId(email) }, directoryOrder: { S: base.id } } })).Item;
    assert.equal(await indexed(recipient), undefined);
    const current = await events.get(base.id);
    const recipients = Array.from({ length: 49 }, (_, i) => i + recipient);
    let batches = 0;
    const interrupted = eventStore(async (action, data) => {
      if (data.TransactItems?.some(op => op.Update?.UpdateExpression.startsWith('DELETE pendingMembers')) && ++batches === 2) {
        throw new Error('Interrupted index write');
      }
      return call(action, data);
    });
    const large = { ...base, revision: current.revision, recipients };
    await assert.rejects(interrupted.save(large, assert.fail, 'ru', notify), /Interrupted index/);
    const saved = await events.getForNotices(base.id);
    assert.ok(await indexed(recipients.at(-1)));
    assert.equal(await events.save(large, assert.fail, 'ru', notify), undefined);
    assert.equal(await events.remove(base.id, saved.revision, admin), undefined);
    assert.equal(await indexed(recipients.at(-1)), undefined);
  });

test('event grants, invitations, retries and edited attachments share one authoritative audience',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const { deliverEventNotices } = await import('../account/function/event-notices.mjs');
    const events = eventStore(call);
    const store = accountStore(call);
    const id = crypto.randomUUID();
    const [alice, bob, cara] = ['a', 'b', 'c'].map(name => name + id + '@example.org');
    const admin = accountId('admin' + id + '@example.org');
    const mail = [];
    let offline = true;
    const dispatch = rev => deliverEventNotices(call, events.get, {
      store,
      send: async ({ item, recipient }) => {
        if (offline && recipient === bob) throw new PostboxRejection('Provider rate limit');
        mail.push([item.id, recipient]);
      },
    }, rev);
    const asset = name => ({ name, size: 12, id: crypto.randomUUID() });
    const input = { ...blankEvent(), recipients: [alice, bob], video: asset('recording.mp4'),
      files: [asset('slides.pdf'), asset('brief.pdf')], links: [{ title: 'Notes', url: 'https://example.org/notes' }] };
    const verify = async (path, size, video) => path.startsWith('events/' + input.id + '/') && size === 12 && video === path.endsWith('mp4');
    const save = item => events.save(item, verify, 'ru', dispatch);
    const linkBeforeInvite = await store.issue(alice, 'ru', crypto.randomUUID());
    assert.equal(await save(input), undefined);
    const initial = await events.get(input.id);
    assert.equal(initial.links[0].added, initial.created);
    assert.deepEqual(mail, [[input.id, alice]]);
    assert.equal((await events.list(accountId(alice), admin))[0].id, input.id);
    assert.deepEqual(await events.list(accountId(cara), admin), []);
    const registered = (await store.listUsers()).users.filter(user => [alice,bob].includes(user.email));
    assert.equal(registered.length, 2);
    assert.ok(registered.every(user => user.registeredOn && !user.lastVisitedOn));
    assert.ok(await store.redeem(linkBeforeInvite));
    offline = false;
    await dispatch(initial.revision);
    await save(input);
    assert.deepEqual(mail.map(pair => pair[1]), [alice,bob]);
    const edit = { ...input, revision: initial.revision, recipients: [bob,cara], files: input.files.slice(1),
      links: [{ ...input.links[0], title: 'Updated notes' }, { title: 'Archive', url: 'https://example.org/archive' }] };
    assert.equal(await save(edit), undefined);
    assert.deepEqual(mail.at(-1), [input.id, cara]);
    assert.equal(mail.length, 3);
    assert.equal(await save({ ...input, type: 'consultation' }), 'conflict');
    assert.deepEqual(await events.list(accountId(alice), admin), []);
    const latest = await events.get(input.id);
    assert.equal(latest.links[0].added, initial.created);
    assert.ok(latest.links[1].added >= initial.created);
    const url = '/profile/events/' + input.id + '/';
    const visits = [];
    const open = (email, part, method = 'GET') => invoke({ events, adminOwner: admin, store: {
      session: async () => ({ owner: accountId(email), lang: 'ru' }), recordVisit: async owner => visits.push(owner) },
      sign: async key => 'https://storage.example/' + key }, method, url + part, { cookies: ['__Host-zavarov-session=' + token] });
    assert.equal((await open(alice, input.video.id)).statusCode, 404);
    assert.equal((await open(bob, input.files[0].id)).statusCode, 404);
    assert.equal((await open(cara, latest.video.id, 'HEAD')).statusCode, 302);
    assert.equal((await open(cara, latest.video.id)).statusCode, 302);
    assert.deepEqual(visits, [accountId(cara)]);
    assert.equal(await save({ ...edit, revision: latest.revision, type: 'consultation' }), undefined);
    const restored = { ...edit, type: 'consultation', recipients: [alice, bob, cara], revision: (await events.get(input.id)).revision };
    assert.equal(await save(restored), undefined);
    assert.equal((await events.list(accountId(alice), admin)).length, 1);
    assert.equal(mail.length, 3);
    const other = { ...blankEvent(), recipients: [alice] };
    assert.equal(await save(other), undefined);
    assert.deepEqual(mail.at(-1), [other.id, alice]);

    const late = 'late' + id + '@example.org';
    const delayed = { ...blankEvent(), recipients: [late] };
    let pending;
    await events.save(delayed, verify, 'ru', async rev => { pending = rev; });
    const grant = await events.get(delayed.id);
    const before = await store.listUsers();
    await save({ ...delayed, revision: pending, recipients: [] });
    // A worker can read the old grant just before withdrawal.
    await assert.rejects(store.registerInvitee(late, grant), { code: 'TransactionCanceledException' });
    await dispatch(pending);
    assert.deepEqual(await store.listUsers(), before);
    assert.equal(mail.length, 4);
  });

test('rotating the administrator preserves the catalog, including legacy events indexed only by owner',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const events = eventStore(call);
    const oldAdmin = accountId('former@example.org');
    const newAdmin = accountId('next@example.org');
    const legacy = { ...blankEvent(), revision: crypto.randomUUID(), created: Date.now(), granted: {} };
    await call('PutItem', { TableName: tableSchema.TableName, Item: { id: { S: 'event:' + legacy.id },
      revision: { S: legacy.revision }, document: { S: JSON.stringify(legacy) } } });
    await call('PutItem', { TableName: 'consultation_users', Item: { directoryGroup: { S: 'events:' + oldAdmin },
      directoryOrder: { S: legacy.id } } });
    const recent = blankEvent();
    await events.save(recent, assert.fail, 'ru', async () => {});
    const catalog = await events.list(newAdmin, newAdmin);
    for (const id of [legacy.id, recent.id]) assert.ok(catalog.some(event => event.id === id));
    assert.deepEqual(await events.list(oldAdmin, newAdmin), []);
    await events.backfillCatalog();
    assert.equal((await events.list(newAdmin, newAdmin)).filter(event => event.id === legacy.id).length, 1);
    await events.remove(legacy.id, legacy.revision, newAdmin);
    assert.ok(!(await events.list(newAdmin, newAdmin)).some(event => event.id === legacy.id));
  });

test('deleting an event revokes access, guards concurrent edits and resumes index cleanup on retry',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const { deliverEventNotices } = await import('../account/function/event-notices.mjs');
    const store = accountStore(call);
    const input = blankEvent();
    const admin = accountId('admin' + input.id + '@example.org');
    input.recipients = Array.from({ length: 25 }, (_, i) => i + input.id + '@example.org');
    input.links = [{ title: 'Notes', url: 'https://example.org/notes' }];
    const reader = input.recipients[0];
    let batches = 0;
    const events = eventStore(async (action, data) => {
      if (data.TransactItems?.[0].Delete && ++batches === 2) throw new Error('Cleanup interrupted');
      return call(action, data);
    });
    const save = item => events.save(item, assert.fail, 'ru', async () => {});
    await save(input);
    const first = await events.get(input.id);
    const credential = await store.claimInvitation({ item: first, recipient: reader, language: 'ru' });
    await save({ ...input, revision: first.revision, title: 'Updated title' });
    const latest = await events.get(input.id);
    assert.equal(latest.created, first.created);
    let owner = accountId(reader);
    const deps = { events, adminOwner: admin, store: { session: async () => ({ owner, lang: 'ru' }) } };
    const path = '/profile/admin/events?id=' + input.id;
    const cookies = ['__Host-zavarov-session=' + token];
    const post = (revision, options = {}) => invoke(deps, 'POST', path, {
      cookies, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ action: 'delete', revision }).toString(), ...options,
    });
    assert.equal((await post(latest.revision)).statusCode, 404);
    owner = admin;
    assert.equal((await post(latest.revision, { cookies: [] })).statusCode, 404);
    assert.equal((await post(latest.revision, { headers: { origin: 'https://other.example' } })).statusCode, 403);
    assert.equal((await post('')).statusCode, 400);
    assert.equal((await post(first.revision)).statusCode, 409);
    assert.equal((await events.get(input.id)).revision, latest.revision);
    const interrupted = await post(latest.revision);
    assert.equal(interrupted.statusCode, 503);
    assert.match(interrupted.body, /Повторить удаление/);
    assert.equal(await events.get(input.id), null);
    assert.deepEqual(await events.list(accountId(reader), admin), []);
    assert.equal(await store.redeem(credential, latest), null);
    assert.equal(await save(input), 'conflict');
    assert.equal(await save({ ...input, revision: latest.revision }), 'conflict');
    assert.equal((await post(latest.revision)).headers.Location, '/profile?lang=ru#events');
    assert.equal((await post(latest.revision)).statusCode, 303);
    assert.equal(batches, 3);
    const marker = (await call('GetItem', { TableName: 'consultation_account', Key: { id: { S: 'event:' + input.id } } })).Item;
    assert.deepEqual(Object.keys(marker).sort(), ['deletedRevision', 'id']);
    await deliverEventNotices(call, events.get, { store, send: assert.fail }, first.revision);
    assert.equal((await invoke(deps, 'GET', path, { cookies })).statusCode, 404);
    assert.equal((await invoke(deps, 'GET', '/profile/open?event=' + input.id, { cookies })).statusCode, 404);
    assert.equal((await invoke(deps, 'GET', '/profile/events/' + input.id + '/' + 'a'.repeat(64), { cookies })).statusCode, 404);
  });

test('participants see plain event messages and a bold materials label only for available resources', () => {
  const form = new URLSearchParams({ id: crypto.randomUUID(), type: 'seminar', title: 'Встреча' });
  form.set('message', 'Первая строка\r\nВторая\r\n\r\nПример <b> & текст');
  const { event, error } = readEventForm(form);
  assert.ifError(error);
  const html = eventMaterials([event], 'ru');
  assert.match(html, /<p>Первая строка<br>Вторая<\/p><p>Пример &lt;b&gt; &amp; текст<\/p>/);
  assert.doesNotMatch(html, /Материалы/);
  const resources = [
    { video: { id: 'v' } },
    { files: [{ id: 'f', name: 'slides.pdf' }] },
    { links: [{ url: 'https://example.org' }] },
  ];
  for (const resource of resources) {
    assert.match(eventMaterials([{ ...event, ...resource }], 'ru'), /<\/p>\s*<p><strong>Материалы<\/strong><\/p>\s*<(?:video|ul)\b/);
  }
  form.set('message', ' \r\n ');
  assert.equal(readEventForm(form).event.message, '');
  for (const message of ['', undefined]) {
    assert.doesNotMatch(eventMaterials([{ ...event, message }], 'en'), /<p>|Materials|undefined/);
  }
});

test('only the owner can issue an upload URL and sign-in is required to open an event', async () => {
  const { blankEvent } = await import('../account/function/events.mjs');
  const item = blankEvent();
  const path = '/profile/admin/events/upload';
  const cookies = ['__Host-zavarov-session=' + token];
  let owner = 'reader';
  const deps = { adminOwner: 'admin', events: { get: async id => id === item.id ? item : null }, store: { session: async () => ({ owner, lang: 'en' }) },
    sign: async (key, method) => { assert.equal(method, 'PUT'); assert.ok(key.startsWith('events/' + item.id + '/')); return 'https://storage.example/upload'; } };
  const upload = (values, headers = {}) => invoke(deps, 'POST', path, { cookies,
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ eventId: item.id, name: 'notes.pdf', size: 42, ...values }) });
  assert.equal((await upload({})).statusCode, 404);
  assert.equal((await invoke(deps, 'GET', '/profile/admin/events', { cookies })).statusCode, 404);
  owner = 'admin';
  assert.equal((await upload({}, { origin: 'https://other.example' })).statusCode, 403);
  for (const bad of [{ eventId: '../other' }, { name: '../notes.pdf' }, { size: 5000000001 }]) assert.equal((await upload(bad)).statusCode, 422);
  assert.equal((await upload({})).statusCode, 200);
  const target = '/profile/open?lang=en&event=' + item.id;
  assert.equal((await invoke(deps, 'GET', target)).statusCode, 404);
  assert.equal((await invoke(deps, 'GET', target, { cookies })).headers.Location, '/profile?lang=en#event-' + item.id);
  owner = 'another-reader';
  assert.equal((await invoke(deps, 'GET', target, { cookies })).statusCode, 404);
});

test('event invitations sign in only their recipient, once, while the original grant is active',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    let now = Math.floor(Date.now() / 1000);
    const store = accountStore(call, () => now);
    const events = eventStore(call);
    const deps = { store, events };
    const input = blankEvent();
    const [alice, bob, cara] = ['alice', 'bob', 'cara'].map(name => name + input.id + '@example.org');
    input.recipients = [alice, bob, cara];
    const save = item => events.save(item, assert.fail, 'ru', async () => {});
    await save(input);
    const item = await events.get(input.id);
    const issue = async recipient => {
      await store.registerInvitee(recipient, item);
      return store.claimInvitation({ item, recipient, language: 'ru' });
    };
    const a = await issue(alice), b = await issue(bob), c = await issue(cara);
    const url = '/profile/open?lang=ru&event=' + item.id;
    const redeem = key => invoke(deps, 'POST', url, {
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: key }).toString(),
    });
    assert.equal((await invoke(deps, 'GET', url)).statusCode, 404);
    assert.equal((await invoke(deps, 'GET', url + '&t=' + a)).statusCode, 200);
    assert.equal((await invoke(deps, 'HEAD', url + '&t=' + a)).body, '');
    const unavailable = await invoke({ events, store: { redeem: async () => { throw new Error('offline'); } } }, 'POST', url, {
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + a,
    });
    assert.equal(unavailable.statusCode, 503);
    assert.match(unavailable.body, /data-request-login/);
    assert.equal(await store.redeem(a), null);
    await save({ ...input, revision: item.revision, recipients: [alice, cara] });
    assert.equal(await store.redeem(b, item), null); // Even a stale read cannot restore a revoked grant.
    await save({ ...input, revision: (await events.get(item.id)).revision });
    assert.equal((await redeem(b)).statusCode, 404);
    assert.equal((await invoke(deps, 'GET', url + '&t=' + b)).statusCode, 404);
    const attempts = await Promise.all([redeem(a), redeem(a)]);
    assert.deepEqual(attempts.map(r => r.statusCode).sort(), [303, 404]);
    const ok = attempts.find(r => r.statusCode === 303);
    assert.equal(ok.headers.Location, '/profile?lang=ru#event-' + item.id);
    const cookie = ok.headers['Set-Cookie'].split(';')[0];
    assert.equal((await store.session(cookie.split('=')[1])).owner, accountId(alice));
    assert.equal((await invoke(deps, 'GET', url, { cookies: [cookie] })).statusCode, 303);
    assert.equal((await invoke(deps, 'GET', url + '&t=' + a)).statusCode, 404);
    const other = { ...blankEvent(), recipients: [cara] };
    await save(other);
    assert.equal(await store.redeem(c, await events.get(other.id)), null);
    now += 900;
    assert.equal((await redeem(c)).statusCode, 404);
  });

test('a definite rejection survives failed cleanup without releasing the next send claim',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const { deliverEventNotices } = await import('../account/function/event-notices.mjs');
    const events = eventStore(call);
    const store = accountStore(call);
    const item = { ...blankEvent(), recipients: [crypto.randomUUID() + '@example.org'] };
    let revision;
    await events.save(item, assert.fail, 'ru', async value => { revision = value; });
    const tokens = [];
    const delivery = { store, send: async ({ token }) => {
      tokens.push(token);
      if (tokens.length === 1) throw new PostboxRejection('Rate limited');
    } };
    const offline = { ...store, releaseInvitation: async () => { throw new Error('Offline'); } };
    await deliverEventNotices(call, events.get, { ...delivery, store: offline }, revision);
    const lostAck = (action, data) => {
      if (action === 'DeleteItem') throw new Error('Lost acknowledgement');
      return call(action, data);
    };
    await assert.rejects(deliverEventNotices(lostAck, events.get, delivery, revision), /Lost acknowledgement/);
    await deliverEventNotices(call, events.get, delivery, revision);
    assert.equal(tokens.length, 2);
    const saved = await events.get(item.id);
    assert.equal(await store.link(tokens[0], saved), null);
    assert.ok(await store.link(tokens[1], saved));
  });

// Isolate each timer test from unrelated invitations in the shared fixture.
function noticeQueue(jobs) {
  return async (action, data) => {
    if (action !== 'Query') return call(action, data);
    const { Items } = await call(action, { ...data, Limit: 1000 });
    return { Items: jobs.map(id => Items.find(row => row.directoryOrder.S === id)).filter(Boolean) };
  };
}

test('the timer rotates between events and recipients, then backs off on repeated rejections',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const { deliverEventNotices } = await import('../account/function/event-notices.mjs');
    const events = eventStore(call);
    const jobs = [];
    const slow = blankEvent();
    const fast = blankEvent();
    for (const item of [slow, fast]) {
      item.recipients = Array.from({ length: item === slow ? 5 : 1 }, (_, i) => i + item.id + '@example.org');
      await events.save(item, assert.fail, 'ru', async id => jobs.push(id));
    }
    const database = noticeQueue(jobs);
    let now = Date.now();
    const seen = [];
    const delivery = { store: accountStore(call), now: () => now, send: async ({ item, recipient }) => {
      seen.push(recipient);
      if (item.id === slow.id) {
        if (recipient === slow.recipients[0]) now += 8000;
        throw new PostboxRejection('Rate limited');
      }
    } };
    const tick = () => deliverEventNotices(database, events.get, delivery, undefined, now + 15000);
    await tick();
    assert.equal(seen.length, 5);
    assert.ok(seen.includes(fast.recipients[0]));
    await tick();
    assert.equal(seen[5], slow.recipients[4]);
    assert.equal(seen.length, 6, 'finish the first pass before retrying rejected recipients');
    await tick();
    assert.equal(seen.length, 6);
    now += 300000;
    await tick();
    assert.equal(seen.length, 11);
    now += 300000;
    await tick();
    assert.equal(seen.length, 11);
  });

test('a slow queue backs off after a full pass across multiple timer ticks',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const { deliverEventNotices } = await import('../account/function/event-notices.mjs');
    const events = eventStore(call);
    const input = blankEvent();
    input.recipients = Array.from({ length: 12 }, (_, i) => i + input.id + '@example.org');
    await events.save(input, assert.fail, 'ru', async () => {});
    const { revision } = await events.get(input.id);
    const database = noticeQueue([revision]);
    let now = Date.now();
    const seen = [];
    const delivery = { store: accountStore(call), now: () => now, send: async ({ recipient }) => {
      if (seen.length % 4 === 0) now += 8000;
      seen.push(recipient);
      throw new PostboxRejection('Rate limited');
    } };
    for (const expected of [8, 12, 20, 24, 24, 32]) {
      await deliverEventNotices(database, events.get, delivery, undefined, now + 15000);
      assert.equal(seen.length, expected);
      now += 300000;
    }
    assert.equal(new Set(seen.slice(0, 12)).size, 12);
  });

test('an uncertain provider response and a lost queue acknowledgement cannot duplicate an invitation',
  { skip: !endpoint }, async () => {
    const { blankEvent, eventStore } = await import('../account/function/events.mjs');
    const { deliverEventNotices } = await import('../account/function/event-notices.mjs');
    const events = eventStore(call);
    const item = { ...blankEvent(), recipients: [crypto.randomUUID() + '@example.org'] };
    let revision;
    await events.save(item, assert.fail, 'ru', async value => { revision = value; });
    let attempts = 0;
    const delivery = { store: accountStore(call), send: async () => { attempts++; throw new Error('Connection closed after send'); } };
    let lost = true;
    const database = (action, data) => {
      if (lost && action === 'DeleteItem' && data.Key.directoryOrder?.S === revision) {
        lost = false;
        throw new Error('Queue acknowledgement unavailable');
      }
      return call(action, data);
    };
    await assert.rejects(deliverEventNotices(database, events.get, delivery, revision), /acknowledgement/);
    await deliverEventNotices(database, events.get, delivery, revision);
    assert.equal(attempts, 1);
  });
