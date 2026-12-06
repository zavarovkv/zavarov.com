export function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

const dates = Object.fromEntries(['ru', 'en'].map(lang => [lang, new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-GB',
  { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })]));
export function calendarDate(day, lang, missing = '—') {
  return day ? `<time datetime="${escapeHtml(day)}">${dates[lang].format(new Date(day + 'T00:00:00Z'))}</time>` : missing;
}

// The site stylesheet paints the shared theme icon. Older shells show the glyph.
export const closeIcon = '<span class="editor-close-icon" aria-hidden="true">×</span>';
