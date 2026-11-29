import assert from 'node:assert/strict';
import test from 'node:test';
import { siteLayouts } from '../account/function/layout.mjs';

test('parallel layout reads share a refresh and a bad revision preserves the last working layout', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const html = '<html lang="ru"><head><title>Blog</title><script src="/theme.js" integrity="hash" data-account-preferences></script></head>' +
    '<body><main><template id="account-content"></template><template id="account-not-found">404</template></main></body></html>';
  let response = () => new Response(html, { headers: { ETag: 'revision-1' } });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url.pathname, options.headers['If-None-Match']]);
    return response();
  });
  const layout = siteLayouts('https://layout.example/');
  const [first, concurrent] = await Promise.all([layout('ru'), layout('ru')]);
  assert.equal(first, concurrent);
  assert.deepEqual(requests, [['/account-layout.html', undefined]]);
  now += 60_001;
  response = () => new Response('<html lang="ru"><title>Incomplete</title></html>', { headers: { ETag: 'broken' } });
  assert.equal(await layout('ru'), first);
  assert.match(first.blog('404'), /<main>404<\/main>/);
  assert.equal(await layout('ru'), first);
  now += 10_001;
  response = () => new Response(null, { status: 304 });
  assert.equal(await layout('ru'), first);
  assert.deepEqual(requests.slice(1), Array(2).fill(['/account-layout.html', 'revision-1']));
  await assert.rejects(layout('en'), /unavailable/);
  now += 24 * 60 * 60 * 1000;
  response = () => new Response(null, { status: 503 });
  await assert.rejects(layout('ru'), /unavailable/);
});
