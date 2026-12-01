import { createHash } from 'node:crypto';
import { metrikaCounter, reportDays } from './analytics.mjs';

const text = {
  ru: {
    analytics: 'Аналитика', visitors: 'Посетители', balance: 'Баланс',
    yesterday: 'за вчера', previous: 'за прошлый период', noData: 'Нет данных', noExpense: 'Нет данных о расходе',
    unknownDate: 'Дата неизвестна', next: 'Следующие пользователи', first: 'К началу списка',
    users: 'Пользователи', email: 'Пользователь', registered: 'Зарегистрировался', visited: 'Посетил',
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
    analytics: 'Analytics', visitors: 'Visitors', balance: 'Balance',
    yesterday: 'yesterday', previous: 'previous period', noData: 'No data', noExpense: 'Spending unavailable',
    unknownDate: 'Unknown date', next: 'Next users', first: 'Back to first page',
    users: 'Users', email: 'User', registered: 'Joined', visited: 'Last visited',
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

function countedHeading(title, count) {
  return `<h1>${title}&#8239;<sup class="account-count">${count}</sup></h1>`;
}

function analyticsSection({ visitors, balance, expense }, total, lang) {
  const t = text[lang];
  const locale = lang === 'ru' ? 'ru-RU' : 'en-GB';
  const days = reportDays(Date.now());
  const currencyFormat = (currency, options) => new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...options });
  const wholeBalance = balance && currencyFormat(balance.currency, { maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const balanceValue = balance && wholeBalance.formatToParts(Math.trunc(balance.value) || 0).map(({ type, value }) =>
    type === 'currency' ? `<span class="account-analytics-minor">${value}</span>` : value
  ).join('');
  function counter(key, label, href, value, note = '') {
    const id = 'account-stat-' + key;
    return `<div><dt id="${id}-label">${label}</dt>
      <dd class="${value == null ? 'account-analytics-missing' : 'account-analytics-value'}"><a id="${id}" aria-labelledby="${id}-label ${id}" href="${href}" target="_blank" rel="noopener noreferrer">${value ?? t.noData}</a></dd>${note}</div>`;
  }
  const overview = `https://metrika.yandex.ru/overview?id=${metrikaCounter}&amp;period=week`;
  const billing = 'https://center.yandex.cloud/billing/accounts/' + encodeURIComponent(process.env.BILLING_ACCOUNT_ID ?? '');
  const period = visitors ? `<dd class="account-analytics-note">${visitors.day === days.moscow ? t.yesterday : t.previous}</dd>` : '';
  const spending = expense
    ? `<dd class="account-analytics-note account-analytics-expense">${currencyFormat(expense.currency).format(-expense.value || 0).replace('-', '−')} ${expense.day === days.utc ? t.yesterday : t.previous}</dd>`
    : `<dd class="account-analytics-note">${t.noExpense}</dd>`;
  return `<h1>${t.analytics}</h1><dl class="account-analytics">
    ${counter('users', t.users, 'https://console.yandex.cloud/link/ydb', total.toLocaleString(locale))}
    ${counter('visitors', t.visitors, overview, visitors?.value.toLocaleString(locale), period)}
    ${counter('balance', t.balance, billing, balanceValue, spending)}
  </dl>`;
}

function usersTable(users, lang) {
  const t = text[lang];
  const format = new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  const date = (day, missing = '—') => day ? `<time datetime="${escape(day)}">${format.format(new Date(day + 'T00:00:00Z'))}</time>` : missing;
  const rows = users.map(user => `<tr>
    <td class="beauty-nowrap">${escape(user.email) || '—'}</td>
    <td class="beauty-align-end">${date(user.registeredOn, t.unknownDate)}</td>
    <td class="beauty-align-end">${date(user.lastVisitedOn)}</td>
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

export function enterPage(lang, token) {
  const label = text[lang].enter;
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${label}</title><form method="post" action="/profile/confirm?lang=${lang}"><input type="hidden" name="token" value="${escape(token)}"><noscript><button>${label}</button></noscript></form><script>${enterScript}</script></html>`;
}

export const unavailableMessage = lang => text[lang].unavailable;

export function accountPage(layouts, lang, view, { items = [], users = [], total = users.length, analytics = {}, after, continued, signedIn = false } = {}) {
  if (view === 'not-found') return layouts.blog('404');
  const t = text[lang];
  const render = signedIn && layouts.profile ? layouts.profile : layouts.blog;
  // Until the new shell reaches the site bucket, keep sign-out available in the page.
  const logout = signedIn && !layouts.profile
    ? `<form method="post" action="/profile/logout"><input type="hidden" name="lang" value="${lang}"><button class="account-signout">${t.logout}</button></form>`
    : '';
  function reading(content) {
    return `<article class="beauty-reading" lang="${lang}">${content}${logout}</article>`;
  }
  function article(title, content, heading = title) {
    return render(title, `<h1>${heading}</h1>` + reading(content));
  }
  if (view === 'expired' || view === 'sign-in-unavailable') {
    const home = lang === 'en' ? '/en/' : '/';
    return article(view === 'expired' ? t.expired : t.unavailable, `<p><a href="${home}" data-request-login>${t.retry}</a></p>`);
  }
  if (view === 'unavailable') return article(t.unavailable, `<p><a href="">${t.reload}</a></p>`);
  if (view === 'users') {
    const first = continued ? `<p><a href="?lang=${lang}">${t.first}</a></p>` : '';
    const next = after ? `<p><a href="?lang=${lang}&amp;after=${encodeURIComponent(after)}">${t.next}</a></p>` : '';
    const content = analyticsSection(analytics, total, lang) + countedHeading(t.users, total) + first + usersTable(users, lang) + next + countedHeading(t.title, 0);
    return render(t.users, reading(content));
  }
  if (view !== 'profile') throw new Error('Unknown account page');
  const links = items.map(({ id, title }) => `<li><a href="/profile/materials/${encodeURIComponent(id)}?lang=${lang}">${escape(title)}</a></li>`).join('');
  const heading = `<span class="materials-title-desktop">${t.title}</span><span class="materials-title-mobile">${t.mobileTitle}</span>`;
  const intro = `<p${items.length ? '' : ' class="materials-empty"'}>${t.intro}</p>`;
  return article(t.title, intro + (links ? `<ul>${links}</ul>` : ''), heading);
}
