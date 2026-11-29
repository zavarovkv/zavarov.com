// These private pages are rendered per request and contain no analytics or external resources.
const text = {
  ru: { title: 'Личный кабинет', confirm: 'Подтвердить вход', logout: 'Выйти', home: 'На главную', expired: 'Ссылка для входа недействительна', retry: 'Откройте кабинет на главной и запросите новую ссылку.' },
  en: { title: 'My account', confirm: 'Confirm sign-in', logout: 'Sign out', home: 'Home', expired: 'This sign-in link is no longer valid', retry: 'Open the account menu on the home page to request a new link.' },
};
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function accountPage(lang, view, data) {
  const t = text[lang];
  const title = view === 'profile' ? t.title : view === 'confirm' ? t.confirm : t.expired;
  const home = lang === 'en' ? '/en/' : '/';
  let content;
  if (view === 'profile') {
    const links = data.items.map(({ id, title }) => `<li><a href="/profile/materials/${encodeURIComponent(id)}">${escape(title)}</a></li>`).join('');
    content = `${links ? '<ul>' + links + '</ul>' : ''}<form method="post" action="/profile/logout"><button>${t.logout}</button></form>`;
  } else if (view === 'confirm') {
    content = `<p>${escape(data.email)}</p><form method="post" action="/profile/confirm"><input type="hidden" name="token" value="${escape(data.token)}"><button>${t.confirm}</button></form>`;
  } else {
    content = `<p>${t.retry}</p>`;
  }
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${title} · zavarov.com</title>
<style>body{max-width:45rem;margin:clamp(2rem,8vh,6rem) auto;padding:0 1.25rem;font:1.125rem/1.55 system-ui,sans-serif}h1{line-height:1.15}p,li{overflow-wrap:anywhere}li+li{margin-top:.5em}button{font:inherit;cursor:pointer;padding:.25em .75em}</style>
<main><a href="${home}">${t.home}</a><h1>${title}</h1>${content}</main></html>`;
}
