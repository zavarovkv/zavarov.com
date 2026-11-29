import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { handleAccount } from '../../account/function/server.mjs';

test('sign-in lasts 30 days, survives a browser restart and ends on logout', async ({ playwright, browserName, channel }) => {
  const link = 'l'.repeat(43);
  const session = 's'.repeat(43);
  let used = false;
  let loggedOut = false;
  const store = {
    link: async token => !used && token === link ? { email: 'reader@example.org', lang: 'ru' } : null,
    redeem: async token => {
      if (used || token !== link) return null;
      used = true;
      return session;
    },
    session: async token => token === session && !loggedOut ? { owner: 'test-owner', lang: 'ru' } : null,
    logout: async token => { loggedOut = token === session; },
  };
  const dir = await mkdtemp(join(tmpdir(), 'zavarov-profile-'));
  const launch = () => playwright[browserName].launchPersistentContext(join(dir, 'browser'), { channel, ignoreHTTPSErrors: true });
  let context;
  let server;
  try {
    const cert = join(dir, 'cert.pem');
    const key = join(dir, 'key.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    let site;
    server = createServer({ cert: await readFile(cert), key: await readFile(key) }, async (req, res) => {
      const url = new URL(req.url, site);
      if (url.pathname === '/') {
        res.end('Home');
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const result = await handleAccount({
        requestContext: { http: { method: req.method, sourceIp: req.socket.remoteAddress } },
        rawPath: url.pathname, queryStringParameters: Object.fromEntries(url.searchParams),
        headers: req.headers, body: Buffer.concat(chunks).toString(),
      }, { store, materials: { list: async () => [{ id: 'webinar', title: 'Запись вебинара' }] }, origin: site });
      res.writeHead(result.statusCode, result.headers);
      res.end(result.body);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    site = 'https://127.0.0.1:' + server.address().port;
    context = await launch();
    let page = await context.newPage();
    expect((await page.goto(site + '/profile')).status()).toBe(404);
    await page.goto(site + '/profile/confirm?t=' + link);
    await page.getByRole('button', { name: 'Подтвердить вход' }).click();
    await expect(page).toHaveURL(site + '/profile');
    await expect(page.getByRole('heading')).toHaveText('Личный кабинет');
    await expect(page.getByRole('link', { name: 'Запись вебинара' })).toHaveAttribute('href', '/profile/materials/webinar');
    const cookie = (await context.cookies(site)).find(c => c.name === '__Host-zavarov-session');
    const remainingDays = (cookie.expires - Date.now() / 1000) / 86_400;
    expect(remainingDays).toBeCloseTo(30, 2);
    await context.close();
    context = await launch();
    page = await context.newPage();
    expect((await page.goto(site + '/profile')).status()).toBe(200);
    await expect(page.getByRole('heading')).toHaveText('Личный кабинет');
    await page.getByRole('button', { name: 'Выйти' }).click();
    await expect(page).toHaveURL(site + '/');
    expect((await page.goto(site + '/profile')).status()).toBe(404);
  } finally {
    await context?.close();
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
