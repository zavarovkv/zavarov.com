import { accountPage, enterPage, enterScriptSource, linkIssueMessage, unavailableMessage } from './pages.mjs';
import { PostboxRejection } from './mail.mjs';
import { normalizeEmail } from './identity.mjs';
import { materialIdPattern } from './materials.mjs';
import { httpsAddress, readLinkForm } from './material-links.mjs';
import { sessionLifetime } from './store.mjs';

const cookieName = '__Host-zavarov-session';
const cookieSettings = '; Path=/; HttpOnly; Secure; SameSite=Lax';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function sessionToken(event, headers) {
  const prefix = cookieName + '=';
  const cookies = event.cookies?.length ? event.cookies.join('; ') : headers.get('cookie') ?? '';
  const value = cookies.split(/;\s*/).find(s => s.startsWith(prefix))?.slice(prefix.length);
  return tokenPattern.test(value ?? '') ? value : '';
}

// API Gateway payload format 2.0. Only the gateway identity may invoke this function.
export async function handleAccount(event, { store, deliver, materials, publishLink, sign, layout, analytics, adminOwner, origin = 'https://zavarov.com' }) {
  const { method, sourceIp } = event.requestContext.http;
  const path = event.rawPath;
  const headers = new Headers(event.headers);
  const responseHeaders = {
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'strict-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  };
  function send(statusCode, body = '', contentType = 'text/html; charset=utf-8') {
    if (body) responseHeaders['Content-Type'] = contentType;
    return { statusCode, headers: responseHeaders, body: method === 'HEAD' ? '' : body };
  }
  function redirect(location, session = '') {
    responseHeaders.Location = location;
    responseHeaders['Set-Cookie'] = cookieName + '=' + session + cookieSettings + '; Max-Age=' + (session ? sessionLifetime : 0);
    return send(303);
  }
  const requestedLang = event.queryStringParameters?.lang;
  const language = fallback => ['ru', 'en'].includes(requestedLang) ? requestedLang : fallback;
  let pageLang = language('ru');
  let signedIn = false;
  async function page(status, lang, view, data) {
    responseHeaders['Content-Security-Policy'] = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
    responseHeaders['Content-Type'] = 'text/html; charset=utf-8';
    responseHeaders['Content-Language'] = lang;
    if (method === 'HEAD') return send(status);
    try {
      return send(status, accountPage(await layout(lang), lang, view, { ...data, signedIn }));
    } catch {
      console.error('Account page layout unavailable');
      return status === 404 ? send(404) : send(503, unavailableMessage(lang), 'text/plain; charset=utf-8');
    }
  }
  async function recordVisit(owner) {
    try { await store.recordVisit(owner); }
    catch { console.error('Could not record account visit'); }
  }
  const read = method === 'GET' || method === 'HEAD';
  const post = method === 'POST';
  const linkEditor = path === '/profile/admin/links';
  const profileHome = path === '/profile' || path === '/profile/';
  const token = sessionToken(event, headers);
  try {
    let body = '';
    if (post) {
      if (headers.get('origin') !== origin) return send(403);
      const raw = event.body ?? '';
      const maxBytes = linkEditor ? 65536 : 4096;
      if (typeof raw !== 'string' || raw.length > 4 * Math.ceil(maxBytes / 3)) return send(413);
      const bytes = Buffer.from(raw, event.isBase64Encoded ? 'base64' : 'utf8');
      if (bytes.length > maxBytes) return send(413);
      body = bytes.toString('utf8');
    }
    const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (post && path === '/profile/link') {
      if (type !== 'application/json') return send(415);
      let input;
      try { input = JSON.parse(body); } catch { return send(400); }
      const recipient = normalizeEmail(input?.email);
      if (!recipient) return send(422);
      const lang = input.lang === 'en' ? 'en' : 'ru';
      if (!sourceIp) return send(503);
      const link = await store.issue(recipient, lang, sourceIp);
      if (!link) return send(429);
      const loginURL = new URL('/profile/confirm', origin);
      loginURL.searchParams.set('t', link);
      try {
        await deliver({ recipient, loginURL, language: lang });
      } catch (error) {
        if (error instanceof PostboxRejection) {
          await store.cancel(link);
          console.error('Postbox rejected the email');
          return send(503);
        }
        // Postbox may already have accepted the message before the response was lost.
        console.error('Postbox delivery could not be confirmed');
        return send(504);
      }
      return send(202);
    }
    if ((read || post) && path === '/profile/confirm') {
      pageLang = language(/^en\b/i.test(headers.get('accept-language') ?? '') ? 'en' : 'ru');
      if (post && type !== 'application/x-www-form-urlencoded') return send(415);
      const linkToken = post ? new URLSearchParams(body).get('token') : event.queryStringParameters?.t;
      if (tokenPattern.test(linkToken ?? '')) {
        if (post) {
          const session = await store.redeem(linkToken);
          if (session) return redirect('/profile', session);
        } else {
          const link = await store.link(linkToken);
          if (link) {
            responseHeaders['Content-Security-Policy'] += '; script-src ' + enterScriptSource;
            return send(200, enterPage(link.lang, linkToken));
          }
        }
      }
      return await page(410, pageLang, 'expired');
    }
    if (post && path === '/profile/logout') {
      const sessionLang = token && await store.logout(token);
      const lang = new URLSearchParams(body).get('lang') ?? sessionLang;
      return redirect(lang === 'en' ? '/en/' : '/');
    }
    if (token && ((read && profileHome) || ((read || post) && linkEditor))) {
      const session = await store.session(token);
      if (session) {
        signedIn = true;
        pageLang = language(session.lang);
        const isAdmin = Boolean(adminOwner) && session.owner === adminOwner;
        if (linkEditor) {
          if (!isAdmin) return page(404, pageLang, 'not-found');
          if (read) return page(200, pageLang, 'add-link');
          if (type !== 'application/x-www-form-urlencoded') return send(415);
          const form = new URLSearchParams(body);
          const fields = Object.fromEntries(['title', 'titleEn', 'url', 'recipients'].map(key => [key, (form.get(key) ?? '').trim()]));
          const json = headers.get('accept') === 'application/json';
          const issue = (status, error) => json
            ? send(status, JSON.stringify({ error, message: linkIssueMessage(pageLang, error) }), 'application/json')
            : page(status, pageLang, 'add-link', { fields, error });
          const link = readLinkForm(fields);
          if (link.error) return issue(422, link.error);
          try { await publishLink(link, session.owner); }
          catch {
            console.error('Material link publication did not finish');
            return issue(503, 'save');
          }
          responseHeaders.Location = '/profile?lang=' + pageLang + '#materials';
          return send(json ? 204 : 303);
        }
        let data;
        if (method === 'GET') {
          await recordVisit(session.owner);
          if (isAdmin) {
            const [directory, snapshot, items] = await Promise.all([
              store.listUsers(event.queryStringParameters?.after),
              analytics().catch(() => { console.error('Analytics cache unavailable'); return {}; }),
              materials.list(session.owner, pageLang),
            ]);
            data = { ...directory, analytics: snapshot, items };
          } else {
            data = { items: await materials.list(session.owner, pageLang) };
          }
        }
        const response = await page(200, pageLang, isAdmin ? 'users' : 'profile', data);
        if (response.statusCode === 200) response.headers['X-Account-Session'] = 'active';
        return response;
      }
    }
    if (method === 'GET' && token && path.startsWith('/profile/materials/')) {
      const id = path.slice('/profile/materials/'.length);
      if (materialIdPattern.test(id)) {
        const session = await store.session(token);
        if (session) {
          signedIn = true;
          pageLang = language(session.lang);
        }
        const target = session && await materials.targetFor(session.owner, id);
        if (target) {
          const location = target.objectKey ? await sign(target.objectKey) : httpsAddress(target.url);
          if (!location) return page(404, pageLang, 'not-found');
          await recordVisit(session.owner);
          responseHeaders.Location = location;
          responseHeaders['Referrer-Policy'] = 'no-referrer';
          return send(302);
        }
      }
    }
  } catch {
    console.error('Account service could not complete the request');
    if (post && path === '/profile/confirm') return page(503, pageLang, 'sign-in-unavailable');
    return read ? page(503, pageLang, 'unavailable') : send(503);
  }
  return page(404, pageLang, 'not-found');
}
