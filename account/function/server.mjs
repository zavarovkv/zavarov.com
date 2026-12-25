import { randomUUID } from 'node:crypto';
import { canRead, linkId, objectKey, readEventForm, uuid, validUpload } from './events.mjs';
import { eventCopy, eventEditor } from './event-pages.mjs';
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
export async function handleAccount(event, { store, deliver, materials, events, publishLink, sign, verifyUpload, listObjects, notify, bucket, layout, analytics, markings, adminOwner, origin = 'https://zavarov.com' }) {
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
    if (bucket && /^[a-z0-9-]+$/.test(bucket) && ['users', 'profile', 'event-editor'].includes(view)) {
      const storage = ' https://storage.yandexcloud.net https://' + bucket + '.storage.yandexcloud.net';
      responseHeaders['Content-Security-Policy'] = responseHeaders['Content-Security-Policy'].replace("connect-src 'self'", "connect-src 'self'" + (view === 'profile' ? '' : storage)) + "; media-src 'self'" + storage;
    }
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
  const edit = path === '/profile/admin/events';
  const upload = path === '/profile/admin/events/upload';
  const profileHome = path === '/profile' || path === '/profile/';
  const token = sessionToken(event, headers);
  try {
    if (read && path === '/profile/metkaid-marks.json') {
      const total = await markings();
      if (!Number.isSafeInteger(total) || total < 0) return send(503);
      return send(200, JSON.stringify({ markings: total }), 'application/json; charset=utf-8');
    }
    let body = '';
    if (post) {
      if (headers.get('origin') !== origin) return send(403);
      const raw = event.body ?? '';
      const maxBytes = edit || linkEditor ? 65536 : 4096;
      const tooLarge = () => {
        if (!edit) return send(413);
        const message = eventCopy(pageLang).errors.size;
        return headers.get('accept') === 'application/json'
          ? send(413, JSON.stringify({ error: 'size', message }), 'application/json')
          : send(413, message, 'text/plain; charset=utf-8');
      };
      if (typeof raw !== 'string' || raw.length > 4 * Math.ceil(maxBytes / 3)) return tooLarge();
      const bytes = Buffer.from(raw, event.isBase64Encoded ? 'base64' : 'utf8');
      if (bytes.length > maxBytes) return tooLarge();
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
    if ((read || post) && (path === '/profile/confirm' || path === '/profile/open')) {
      pageLang = language(/^en\b/i.test(headers.get('accept-language') ?? '') ? 'en' : 'ru');
      if (post && type !== 'application/x-www-form-urlencoded') return send(415);
      const linkToken = post ? new URLSearchParams(body).get('token') : event.queryStringParameters?.t;
      const invitation = path === '/profile/open';
      let item;
      let target = '/profile';
      if (invitation) {
        const id = event.queryStringParameters?.event;
        if (!uuid.test(id)) return page(404, pageLang, 'not-found');
        const session = token && await store.session(token);
        if (!session && !tokenPattern.test(linkToken ?? '')) return page(404, pageLang, 'not-found');
        item = await events.get(id);
        if (!item) return page(404, pageLang, 'not-found');
        pageLang = language(session?.lang ?? pageLang);
        target = '/profile?lang=' + pageLang + '#event-' + id;
        if (session) {
          if (!canRead(item, session.owner, adminOwner)) return page(404, pageLang, 'not-found');
          responseHeaders.Location = target;
          return send(303);
        }
      }
      if (tokenPattern.test(linkToken ?? '')) {
        if (post) {
          const session = await store.redeem(linkToken, item);
          if (session) return redirect(target, session);
        } else {
          const link = await store.link(linkToken, item);
          if (link) {
            responseHeaders['Content-Security-Policy'] += '; script-src ' + enterScriptSource;
            return send(200, enterPage(link.lang, linkToken, item?.id));
          }
        }
      }
      return invitation ? page(404, pageLang, 'not-found') : page(410, pageLang, 'expired');
    }
    if (post && path === '/profile/logout') {
      const sessionLang = token && await store.logout(token);
      const lang = new URLSearchParams(body).get('lang') ?? sessionLang;
      return redirect(lang === 'en' ? '/en/' : '/');
    }
    if (token && ((read && profileHome) || ((read || post) && (linkEditor || edit)) || (post && upload))) {
      const session = await store.session(token);
      if (session) {
        signedIn = true;
        pageLang = language(session.lang);
        const isAdmin = Boolean(adminOwner) && session.owner === adminOwner;
        if ((edit || upload) && !isAdmin) return page(404, pageLang, 'not-found');
        if (upload) {
          if (type !== 'application/json') return send(415);
          let input;
          try { input = JSON.parse(body); } catch { return send(400); }
          if (!uuid.test(input?.eventId) || !validUpload(input)) return send(422);
          const asset = { id: randomUUID(), name: input.name, size: input.size };
          const url = await sign(objectKey(input.eventId, asset), 'PUT');
          return send(200, JSON.stringify({ asset, url }), 'application/json');
        }
        if (edit) {
          if (read) {
            const id = event.queryStringParameters?.id;
            const item = id && uuid.test(id) ? await events.get(id) : undefined;
            if (id !== undefined && !item) return page(404, pageLang, 'not-found');
            if (headers.get('accept') === 'text/vnd.zavarov.event+html') return send(200, eventEditor(pageLang, { item, dialog: true }));
            return page(200, pageLang, 'event-editor', { item });
          }
          if (type !== 'application/x-www-form-urlencoded') return send(415);
          const fields = new URLSearchParams(body);
          if (fields.has('action')) {
            const id = event.queryStringParameters?.id;
            const revision = fields.get('revision');
            if (fields.get('action') !== 'delete' || event.queryStringParameters?.validate !== undefined || !uuid.test(id) || !uuid.test(revision)) return send(400);
            let issue;
            try { issue = await events.remove(id, revision, session.owner); }
            catch {
              console.error('Event deletion did not finish');
              return page(503, pageLang, 'delete-unavailable', { item: { id, revision } });
            }
            if (issue === 'missing') return page(404, pageLang, 'not-found');
            if (issue === 'conflict') {
              const latest = await events.get(id);
              return latest ? page(409, pageLang, 'event-editor', { item: latest, error: 'deleteConflict' }) : page(404, pageLang, 'not-found');
            }
            responseHeaders.Location = '/profile?lang=' + pageLang + '#events';
            return send(303);
          }
          const { event: item, error, linkIndex } = readEventForm(fields);
          const json = headers.get('accept') === 'application/json';
          const validate = event.queryStringParameters?.validate;
          if (validate !== undefined && validate !== '1') return send(400);
          let issue = error;
          if (!issue && validate) {
            const saved = await events.get(item.id);
            if ((saved?.revision ?? '') !== item.revision) issue = 'conflict';
          } else if (!issue) {
            issue = await events.save(item, verifyUpload, pageLang, notify);
          }
          if (issue) {
            const status = issue === 'conflict' ? 409 : 422;
            return json ? send(status, JSON.stringify({ error: issue, linkIndex, message: eventCopy(pageLang).errors[issue] }), 'application/json')
              : page(status, pageLang, 'event-editor', { item, error: issue, linkIndex });
          }
          if (validate) return send(204);
          responseHeaders.Location = '/profile?lang=' + pageLang + '#events';
          return send(json ? 204 : 303);
        }
        if (linkEditor) {
          if (!isAdmin) return page(404, pageLang, 'not-found');
          if (read) {
            responseHeaders.Location = '/profile/admin/events?lang=' + pageLang;
            return send(303);
          }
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
          responseHeaders.Location = '/profile?lang=' + pageLang + '#events';
          return send(json ? 204 : 303);
        }
        let data;
        const directoryOnly = isAdmin && Boolean(event.queryStringParameters?.after);
        if (method === 'GET') {
          await recordVisit(session.owner);
          if (directoryOnly) {
            data = await store.listUsers(event.queryStringParameters.after);
          } else if (isAdmin) {
            const [directory, snapshot, items, eventList, objects] = await Promise.all([
              store.listUsers(),
              analytics().catch(() => { console.error('Analytics cache unavailable'); return {}; }),
              materials.list(session.owner, pageLang, { includeTargets: true }), events?.list(session.owner, adminOwner),
              listObjects?.().catch(() => { console.error('Material storage inventory unavailable'); return null; }),
            ]);
            data = { ...directory, analytics: snapshot, items, events: eventList, objects };
          } else {
            const [items, eventList] = await Promise.all([materials.list(session.owner, pageLang), events?.list(session.owner, adminOwner)]);
            data = { items, events: eventList };
          }
        }
        const view = directoryOnly ? 'directory' : isAdmin ? 'users' : 'profile';
        const response = await page(200, pageLang, view, data);
        if (response.statusCode === 200) response.headers['X-Account-Session'] = 'active';
        return response;
      }
    }
    if (read && token && path.startsWith('/profile/events/')) {
      const [, , , id, assetId, extra] = path.split('/');
      if (extra !== undefined || !uuid.test(id) || !(uuid.test(assetId) || /^[a-f0-9]{64}$/.test(assetId))) return page(404, pageLang, 'not-found');
      const session = await store.session(token);
      const item = session && await events.get(id);
      if (!session || !canRead(item, session.owner, adminOwner)) return page(404, pageLang, 'not-found');
      const asset = [item.video, ...item.files].find(file => file?.id === assetId);
      const url = asset ? await sign(objectKey(id, asset), method) : item.links.find(link => linkId(link.url) === assetId)?.url;
      if (!url) return page(404, pageLang, 'not-found');
      if (method === 'GET') await recordVisit(session.owner);
      responseHeaders.Location = url;
      responseHeaders['Referrer-Policy'] = 'no-referrer';
      return send(302);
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
    if (post && (path === '/profile/confirm' || path === '/profile/open')) return page(503, pageLang, 'sign-in-unavailable');
    return read ? page(503, pageLang, 'unavailable') : send(503);
  }
  return page(404, pageLang, 'not-found');
}
