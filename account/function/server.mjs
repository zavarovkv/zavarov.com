import { accountPage } from './pages.mjs';
import { sessionLifetime } from './store.mjs';

const cookieName = '__Host-zavarov-session';
const cookieSettings = '; Path=/; HttpOnly; Secure; SameSite=Lax';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function sessionToken(cookies) {
  const prefix = cookieName + '=';
  const value = cookies.find(s => s.startsWith(prefix))?.slice(prefix.length);
  return tokenPattern.test(value ?? '') ? value : '';
}

// API Gateway payload format 2.0. Only the gateway identity may invoke this function.
export async function handleAccount(event, { store, deliver, origin = 'https://zavarov.com' }) {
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
  function send(statusCode, html = '') {
    if (html) responseHeaders['Content-Type'] = 'text/html; charset=utf-8';
    return { statusCode, headers: responseHeaders, body: method === 'HEAD' ? '' : html };
  }
  function redirect(location, session = '') {
    responseHeaders.Location = location;
    responseHeaders['Set-Cookie'] = cookieName + '=' + session + cookieSettings + '; Max-Age=' + (session ? sessionLifetime : 0);
    return send(303);
  }
  const read = method === 'GET' || method === 'HEAD';
  const post = method === 'POST';
  const token = sessionToken(event.cookies ?? headers.get('cookie')?.split(/;\s*/) ?? []);
  try {
    let body = '';
    if (post) {
      if (headers.get('origin') !== origin) return send(403);
      const raw = event.body ?? '';
      if (typeof raw !== 'string' || raw.length > 5464) return send(413);
      const bytes = Buffer.from(raw, event.isBase64Encoded ? 'base64' : 'utf8');
      if (bytes.length > 4096) return send(413);
      body = bytes.toString('utf8');
    }
    const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (post && path === '/profile/link') {
      if (type !== 'application/json') return send(415);
      let input;
      try { input = JSON.parse(body); } catch { return send(400); }
      const email = typeof input?.email === 'string' ? input.email.trim() : '';
      const [local, domain] = email.split('@');
      if (email.length > 254 || local.length > 64 || !emailPattern.test(email)) return send(422);
      const recipient = local + '@' + domain.toLowerCase();
      const lang = input.lang === 'en' ? 'en' : 'ru';
      if (!sourceIp) return send(503);
      const link = await store.issue(recipient, lang, sourceIp);
      if (!link) return send(429);
      const loginURL = new URL('/profile/confirm', origin);
      loginURL.searchParams.set('t', link);
      try {
        await deliver({ recipient, loginURL, language: lang });
      } catch {
        await store.cancel(link);
        console.error('Account email delivery failed');
        return send(503);
      }
      return send(202);
    }
    if ((read || post) && path === '/profile/confirm') {
      if (post && type !== 'application/x-www-form-urlencoded') return send(415);
      const linkToken = post ? new URLSearchParams(body).get('token') : event.queryStringParameters?.t;
      if (tokenPattern.test(linkToken ?? '')) {
        if (post) {
          const session = await store.redeem(linkToken);
          if (session) return redirect('/profile', session);
        } else {
          const link = await store.link(linkToken);
          if (link) return send(200, accountPage(link.lang, 'confirm', { email: link.email, token: linkToken }));
        }
      }
      const lang = /^en\b/i.test(headers.get('accept-language') ?? '') ? 'en' : 'ru';
      return send(410, accountPage(lang, 'expired'));
    }
    if (post && path === '/profile/logout') {
      const session = token && await store.session(token);
      if (token) await store.logout(token);
      return redirect(session?.lang === 'en' ? '/en/' : '/');
    }
    if (read && token && (path === '/profile' || path === '/profile/')) {
      const session = await store.session(token);
      if (session) {
        responseHeaders['X-Account-Session'] = 'active';
        return send(200, accountPage(session.lang, 'profile'));
      }
    }
    return send(404, '<!doctype html><title>404</title><h1>404</h1><a href="/">zavarov.com</a>');
  } catch {
    console.error('Account service could not complete the request');
    return send(503);
  }
}
