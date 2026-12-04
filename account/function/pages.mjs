import { eventCopy, eventDeleteForm, eventEditor, eventMaterials, eventTable, materialsTable } from './event-pages.mjs';
import { materialInventory } from './material-inventory.mjs';
import { calendarDate, escapeHtml as escape } from './html.mjs';
import { createHash } from 'node:crypto';
import { reportDays } from './analytics.mjs';
import { ga4Overview, ga4ReportDays } from './google-analytics.mjs';

const text = {
  ru: {
    analytics: 'Аналитика', visitors: 'Посетители', balance: 'Баланс',
    yesterday: 'за вчера', previous: 'за прошлый период', noData: 'Нет данных', noExpense: 'Нет данных о расходе',
    unknownDate: 'Дата неизвестна', next: 'Следующие пользователи', first: 'К началу списка',
    users: 'Пользователи', email: 'Пользователь', registered: 'Зарегистрировался', visited: 'Посетил',
    accountTitle: 'Личный кабинет', title: 'Материалы',
    addLink: 'Добавить ссылку', linkTitle: 'Название', titleEn: 'Название на английском (необязательно)',
    linkUrl: 'Адрес ссылки', recipients: 'Кому открыть доступ', emailHint: 'Один или несколько адресов почты, по одному в строке.',
    publish: 'Опубликовать', close: 'Закрыть',
    linkErrors: { url: 'Укажите полный адрес ссылки с https:// без логина и пароля.',
      title: 'Введите название длиной до 240 символов.', titleEn: 'Сократите английское название до 240 символов.',
      recipients: 'Проверьте адреса почты получателей.', save: 'Не удалось завершить публикацию. Повторите отправку.' },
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
    analytics: 'Analytics', visitors: 'Visitors', balance: 'Balance',
    yesterday: 'yesterday', previous: 'previous period', noData: 'No data', noExpense: 'Spending unavailable',
    unknownDate: 'Unknown date', next: 'Next users', first: 'Back to first page',
    users: 'Users', email: 'User', registered: 'Joined', visited: 'Last visited',
    accountTitle: 'My account', title: 'Materials',
    addLink: 'Add a link', linkTitle: 'Title', titleEn: 'English title (optional)',
    linkUrl: 'Link URL', recipients: 'Share with', emailHint: 'Enter one or more email addresses, one per line.',
    publish: 'Publish', close: 'Close',
    linkErrors: { url: 'Enter a full HTTPS URL without a username or password.',
      title: 'Enter a title of up to 240 characters.', titleEn: 'Shorten the English title to 240 characters.',
      recipients: 'Check the recipients’ email addresses.', save: 'Publication could not finish. Please submit again.' },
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

function analyticsCounters({ visitors, registrations, balance, expense }, total, lang) {
  const t = text[lang];
  const locale = lang === 'ru' ? 'ru-RU' : 'en-GB';
  const days = reportDays(Date.now());
  const wholeCurrency = (currency, roundingMode) => new Intl.NumberFormat(locale, {
    style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0,
    maximumFractionDigits: 0, roundingMode, signDisplay: 'negative',
  });
  const balanceValue = balance && wholeCurrency(balance.currency, 'trunc').formatToParts(balance.value).reduce((amount, { type, value }) => {
    if (type !== 'currency') return amount + value;
    const beforeUnit = amount.trimEnd();
    const space = beforeUnit === amount ? '' : '\u202f';
    return `${beforeUnit}<span class="beauty-stat-unit">${space}${value}</span>`;
  }, '');
  const missing = label => `<span class="account-analytics-empty" role="img" aria-label="${label}">無</span>`;
  function counter(key, label, href, value, note = '') {
    const id = 'account-stat-' + key;
    const external = href.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"';
    return `<div><dt class="beauty-stat-label" id="${id}-label">${label}</dt>
      <dd class="beauty-stat-value"><a id="${id}" aria-labelledby="${id}-label ${id}" href="${href}"${external}>${value ?? missing(t.noData)}</a></dd>${note}</div>`;
  }
  const billing = 'https://center.yandex.cloud/billing/accounts/' + encodeURIComponent(process.env.BILLING_ACCOUNT_ID ?? '');
  function dailyChange(value, isYesterday) {
    if (!Number.isSafeInteger(value) || value === 0) return '';
    const sign = value > 0 ? '+' : '−';
    const direction = value > 0 ? 'up' : 'down';
    return `<dd class="beauty-stat-delta account-analytics-change" data-direction="${direction}">${sign}${Math.abs(value).toLocaleString(locale)} ${isYesterday ? t.yesterday : t.previous}</dd>`;
  }
  const visitorChange = visitors && dailyChange(visitors.change, visitors.day === ga4ReportDays(visitors.timeZone).yesterday);
  let spending = '';
  if (expense && Math.abs(expense.value) >= 0.5) {
    const amount = wholeCurrency(expense.currency, 'halfExpand').format(-expense.value).replace('-', '−');
    spending = `<dd class="beauty-stat-delta account-analytics-expense" data-direction="down">${amount} ${expense.day === days.utc ? t.yesterday : t.previous}</dd>`;
  } else if (!expense && balance) {
    spending = `<dd class="beauty-stat-delta account-analytics-expense">${missing(t.noExpense)}</dd>`;
  }
  return `<dl class="account-analytics">
    ${counter('visitors', t.visitors, ga4Overview, visitors?.value.toLocaleString(locale), visitorChange || '')}
    ${counter('users', t.users, '#users', total.toLocaleString(locale), dailyChange(registrations?.value, registrations?.day === days.moscow))}
    ${counter('balance', t.balance, billing, balanceValue, spending)}
  </dl>`;
}

function usersTable(users, lang) {
  const t = text[lang];
  const rows = users.map(user => `<tr>
    <td class="beauty-nowrap">${escape(user.email) || '—'}</td>
    <td class="beauty-align-end">${calendarDate(user.registeredOn, lang, t.unknownDate)}</td>
    <td class="beauty-align-end">${calendarDate(user.lastVisitedOn, lang)}</td>
  </tr>`);
  return `<div class="beauty-scroll" role="region" aria-label="${t.users}" tabindex="0">
    <table class="account-users">
      <thead><tr>
        <th scope="col">${t.email}</th>
        <th scope="col" class="beauty-align-end" aria-sort="descending">${t.registered}</th>
        <th scope="col" class="beauty-align-end">${t.visited}</th>
      </tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>
  </div>`;
}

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

export function enterPage(lang, token, eventId) {
  const label = text[lang].enter;
  const action = eventId ? '/profile/open?lang=' + lang + '&amp;event=' + encodeURIComponent(eventId) : '/profile/confirm?lang=' + lang;
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${label}</title><form method="post" action="${action}"><input type="hidden" name="token" value="${escape(token)}"><noscript><button>${label}</button></noscript></form><script>${enterScript}</script></html>`;
}

export const unavailableMessage = lang => text[lang].unavailable;

export const linkIssueMessage = (lang, issue) => text[lang].linkErrors[issue];

function materialEditor(lang, { dialog = false, fields = {}, error }) {
  const t = text[lang];
  const tag = dialog ? 'dialog' : 'section';
  const heading = dialog ? 'h2' : 'h1';
  const back = '/profile?lang=' + lang + '#events';
  const invalid = field => error === field ? ' aria-invalid="true" aria-describedby="link-error"' : '';
  const closeIcon = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m3.5 3.5 17 17m0-17-17 17"/></svg>';
  const close = dialog
    ? `<button class="search-close" type="button" aria-label="${t.close}">${closeIcon}</button>`
    : `<a class="search-close" href="${back}" aria-label="${eventCopy(lang).back}">${closeIcon}</a>`;
  return `<${tag} id="material-editor" class="search-dialog account-dialog material-editor" aria-labelledby="material-editor-title">
    <div class="search-panel">
    <div class="search-form"><${heading} id="material-editor-title" class="no-anchor">${t.addLink}</${heading}>${close}</div>
    <form class="material-editor-form" action="/profile/admin/links?lang=${lang}" method="post" data-save-error="${t.linkErrors.save}">
      <p id="link-error" role="alert"${error ? '' : ' hidden'}>${error ? t.linkErrors[error] : ''}</p>
      <label for="link-title">${t.linkTitle}</label>
      <input id="link-title" name="title" maxlength="240" required value="${escape(fields.title ?? '')}"${invalid('title')}>
      <label for="link-url">${t.linkUrl}</label>
      <input id="link-url" type="url" name="url" maxlength="4096" placeholder="https://" required value="${escape(fields.url ?? '')}"${invalid('url')}>
      <label for="link-title-en">${t.titleEn}</label>
      <input id="link-title-en" name="titleEn" lang="en" maxlength="240" value="${escape(fields.titleEn ?? '')}"${invalid('titleEn')}>
      <label for="link-recipients">${t.recipients}</label>
      <small id="recipient-hint">${t.emailHint}</small>
      <textarea id="link-recipients" name="recipients" rows="3" required spellcheck="false" autocapitalize="none"
        aria-describedby="recipient-hint${error === 'recipients' ? ' link-error' : ''}"${error === 'recipients' ? ' aria-invalid="true"' : ''}>${escape(fields.recipients ?? '')}</textarea>
      <button type="submit">${t.publish}</button>
    </form></div></${tag}>`;
}

export function accountPage(layouts, lang, view, { items = [], events = [], objects = [], item, users = [], total = users.length, analytics = {}, after, continued, signedIn = false, fields = {}, error, linkIndex } = {}) {
  if (view === 'not-found') return layouts.blog('404');
  const t = text[lang];
  const render = signedIn && layouts.profile ? layouts.profile : layouts.blog;
  // Until the new shell reaches the site bucket, keep sign-out available in the page.
  const logout = signedIn && !layouts.profile
    ? `<form method="post" action="/profile/logout"><input type="hidden" name="lang" value="${lang}"><button class="account-signout">${t.logout}</button></form>`
    : '';
  function reading(content) {
    return `<article class="beauty-reading${view === 'users' ? ' account-dashboard' : ''}" lang="${lang}">${content}${logout}</article>`;
  }
  function article(title, content, heading = title) {
    const id = view === 'profile' ? 'materials' : view;
    return render(title, `<h1 id="${id}">${heading}</h1>` + reading(content));
  }
  if (view === 'expired' || view === 'sign-in-unavailable') {
    const home = lang === 'en' ? '/en/' : '/';
    return article(view === 'expired' ? t.expired : t.unavailable, `<p><a href="${home}" data-request-login>${t.retry}</a></p>`);
  }
  if (view === 'unavailable') return article(t.unavailable, `<p><a href="">${t.reload}</a></p>`);
  if (view === 'delete-unavailable') {
    const labels = eventCopy(lang);
    return article(labels.deleteFailed, eventDeleteForm(lang, item, true) + `<p><a href="/profile?lang=${lang}#events">${labels.back}</a></p>`);
  }
  if (view === 'event-editor') return render(item?.revision ? eventCopy(lang).edit : eventCopy(lang).add, eventEditor(lang, { item, error, linkIndex }));
  if (view === 'add-link') return render(t.addLink, materialEditor(lang, { fields, error }));
  if (view === 'users') {
    const labels = eventCopy(lang);
    const inventory = materialInventory(events, items, objects ?? [], lang);
    const first = continued ? `<p><a href="?lang=${lang}">${t.first}</a></p>` : '';
    const next = after ? `<p><a href="?lang=${lang}&amp;after=${encodeURIComponent(after)}">${t.next}</a></p>` : '';
    const content = `<section><h1 id="analytics">${t.analytics}</h1>${analyticsCounters(analytics, total, lang)}</section>
      <section><h1 id="users">${t.users}</h1>${first}${usersTable(users, lang)}${next}</section>
      <section><h1 id="events">${labels.events}</h1>${eventTable(events, lang)}</section>
      <section><h1 id="materials">${labels.materials}</h1>${objects === null ? `<p>${labels.storageUnavailable}</p>` : ''}${materialsTable(inventory, lang)}</section>`;
    return render(t.users, reading(content));
  }
  if (view !== 'profile') throw new Error('Unknown account page');
  const links = items.map(({ id, title }) => `<li><a href="/profile/materials/${encodeURIComponent(id)}?lang=${lang}" target="_blank" rel="noopener noreferrer">${escape(title)}</a></li>`).join('');
  const list = links ? `<ul>${links}</ul>` : '';
  const heading = `<span class="materials-title-desktop">${t.title}</span><span class="materials-title-mobile">${t.mobileTitle}</span>`;
  const intro = `<p${items.length || events.length ? '' : ' class="materials-empty"'}>${t.intro}</p>`;
  return article(t.accountTitle, intro + eventMaterials(events, lang) + list, heading);
}
