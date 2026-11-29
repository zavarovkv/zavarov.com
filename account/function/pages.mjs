import { createHash } from 'node:crypto';

const text = {
  ru: { title: 'Личный кабинет', enter: 'Войти в кабинет', logout: 'Выйти', expired: 'Ссылка для входа недействительна', retry: 'Запросите новую ссылку через меню кабинета.' },
  en: { title: 'My account', enter: 'Sign in to your account', logout: 'Sign out', expired: 'This sign-in link is no longer valid', retry: 'Request a new sign-in link from the account menu.' },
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

export function accountPage(render, lang, view, items = []) {
  if (view === 'not-found') return render('404');
  const t = text[lang];
  const title = view === 'profile' ? t.title : t.expired;
  let content = `<p>${t.retry}</p>`;
  if (view === 'profile') {
    const links = items.map(({ id, title }) => `<li><a href="/profile/materials/${encodeURIComponent(id)}">${escape(title)}</a></li>`).join('');
    content = `${links ? '<ul>' + links + '</ul>' : ''}<form method="post" action="/profile/logout"><input type="hidden" name="lang" value="${lang}"><button class="account-signout">${t.logout}</button></form>`;
  }
  return render(title, `<h1>${title}</h1><article class="beauty-reading" lang="${lang}">${content}</article>`);
}
