import { createHash } from 'node:crypto';

const text = {
  ru: {
    title: 'Материалы',
    mobileTitle: 'Личные материалы',
    intro: 'После семинаров и <a href="/consultation/">консультаций</a> я добавляю сюда записи встреч и материалы к ним.',
    enter: 'Войти в кабинет',
    logout: 'Выйти',
    expired: 'Ссылка для входа недействительна',
    retry: 'Запросить новую ссылку',
    unavailable: 'Кабинет временно недоступен',
    reload: 'Попробовать снова',
  },
  en: {
    title: 'Materials',
    mobileTitle: 'My materials',
    intro: 'After seminars and <a href="/en/consultation/">consultations</a>, I share the recordings and related materials here.',
    enter: 'Sign in to your account',
    logout: 'Sign out',
    expired: 'This sign-in link is no longer valid',
    retry: 'Request a new sign-in link',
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
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${label}</title><form method="post" action="/profile/confirm?lang=${lang}"><input type="hidden" name="token" value="${escape(token)}"><noscript><button>${label}</button></noscript></form><script>${enterScript}</script></html>`;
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
  function article(title, content, heading = title) {
    return render(title, `<h1>${heading}</h1><article class="beauty-reading" lang="${lang}">${content}${logout}</article>`);
  }
  if (view === 'expired' || view === 'sign-in-unavailable') {
    const home = lang === 'en' ? '/en/' : '/';
    return article(view === 'expired' ? t.expired : t.unavailable, `<p><a href="${home}" data-request-login>${t.retry}</a></p>`);
  }
  if (view === 'unavailable') return article(t.unavailable, `<p><a href="">${t.reload}</a></p>`);
  if (view !== 'profile') throw new Error('Unknown account page');
  const links = items.map(({ id, title }) => `<li><a href="/profile/materials/${encodeURIComponent(id)}?lang=${lang}">${escape(title)}</a></li>`).join('');
  const heading = `<span class="materials-title-desktop">${t.title}</span><span class="materials-title-mobile">${t.mobileTitle}</span>`;
  const intro = `<p${items.length ? '' : ' class="materials-empty"'}>${t.intro}</p>`;
  return article(t.title, intro + (links ? `<ul>${links}</ul>` : ''), heading);
}
