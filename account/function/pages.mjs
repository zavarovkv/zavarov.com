import { createHash } from 'node:crypto';

const text = {
  ru: {
    title: 'Личный кабинет',
    enter: 'Войти в кабинет',
    logout: 'Выйти',
    expired: 'Ссылка для входа недействительна',
    retry: 'Запросите новую ссылку через меню кабинета.',
    unavailable: 'Кабинет временно недоступен',
    reload: 'Попробовать снова',
  },
  en: {
    title: 'My account',
    enter: 'Sign in to your account',
    logout: 'Sign out',
    expired: 'This sign-in link is no longer valid',
    retry: 'Request a new sign-in link from the account menu.',
    unavailable: 'Account temporarily unavailable',
    reload: 'Try again',
  },
};
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// Read-only email previews never submit a form. A background tab waits until
// it is visible. Keep the link token out of the address bar and browser history.
const enterScript = `function enter() {
  if (document.visibilityState !== 'visible') return;
  document.removeEventListener('visibilitychange', enter);
  history.replaceState(null, '', location.pathname);
  document.forms[0].submit();
}
document.addEventListener('visibilitychange', enter);
enter();`;
export const enterScriptSource = "'sha256-" + createHash('sha256').update(enterScript).digest('base64') + "'";

export function enterPage(lang, token) {
  const label = text[lang].enter;
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${label}</title><form method="post" action="/profile/confirm"><input type="hidden" name="token" value="${escape(token)}"><noscript><button>${label}</button></noscript></form><script>${enterScript}</script></html>`;
}

export const unavailableMessage = lang => text[lang].unavailable;

export function accountPage(layouts, lang, view, { items = [], signedIn = false } = {}) {
  if (view === 'not-found') return layouts.blog('404');
  const t = text[lang];
  const render = signedIn && layouts.profile ? layouts.profile : layouts.blog;
  // Until the new shell reaches the site bucket, keep sign-out available in the page.
  const logout = signedIn && !layouts.profile
    ? `<form method="post" action="/profile/logout"><input type="hidden" name="lang" value="${lang}"><button class="account-signout">${t.logout}</button></form>`
    : '';
  function article(title, content) {
    return render(title, `<h1>${title}</h1><article class="beauty-reading" lang="${lang}">${content}${logout}</article>`);
  }
  if (view === 'expired') return article(t.expired, `<p>${t.retry}</p>`);
  if (view === 'unavailable') return article(t.unavailable, `<p><a href="">${t.reload}</a></p>`);
  if (view !== 'profile') throw new Error('Unknown account page');
  const links = items.map(({ id, title }) => `<li><a href="/profile/materials/${encodeURIComponent(id)}">${escape(title)}</a></li>`).join('');
  return article(t.title, links ? '<ul>' + links + '</ul>' : '');
}
