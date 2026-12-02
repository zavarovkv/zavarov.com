import { blankEvent, eventTypes, linkId, maxUploadBytes } from './events.mjs';

export const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const copy = {
  ru: {
    add: 'Добавить событие', edit: 'Редактировать событие', events: 'События', type: 'Тип',
    seminar: 'Семинар', consultation: 'Консультация', participants: 'Участники', recipients: 'Почта участников',
    hint: 'По одному адресу в строке. Новым участникам придет письмо со ссылкой в кабинет.',
    video: 'Видеозапись', files: 'Файлы', links: 'Ссылки', linkTitle: 'Подпись ссылки', url: 'Адрес ссылки', more: 'Еще ссылка',
    remove: 'Убрать', save: 'Сохранить', back: 'К материалам', close: 'Закрыть',
    uploading: 'Загрузка', saving: 'Сохранение…', watch: 'Смотреть запись', noJS: 'Для загрузки файлов включите JavaScript.',
    errors: {
      recipients: 'Проверьте почту участников.', audience: 'В одно событие можно добавить до 500 участников.', type: 'Выберите тип события.', links: 'Укажите HTTPS-адрес для каждой ссылки и подпись до 240 символов. Можно добавить до 50 ссылок.',
      video: 'Выберите один видеофайл до 5 ГБ.', files: 'Выберите до 50 файлов, каждый до 5 ГБ.',
      upload: 'Не удалось подтвердить загрузку файла. Проверьте файл и попробуйте еще раз.',
      conflict: 'Событие изменилось в другой вкладке. Откройте его заново, чтобы увидеть изменения.',
      save: 'Не удалось сохранить событие. Попробуйте еще раз.' },
  },
  en: {
    add: 'Add an event', edit: 'Edit event', events: 'Events', type: 'Type',
    seminar: 'Seminar', consultation: 'Consultation', participants: 'Participants', recipients: 'Participant emails',
    hint: 'One address per line. New participants will receive an email with a link to their account.',
    video: 'Recording', files: 'Files', links: 'Links', linkTitle: 'Link label', url: 'Link URL', more: 'Add another link',
    remove: 'Remove', save: 'Save', back: 'Back to materials', close: 'Close',
    uploading: 'Uploading', saving: 'Saving…', watch: 'Watch recording', noJS: 'Enable JavaScript to upload files.',
    errors: {
      recipients: 'Check the participant email addresses.', audience: 'An event can have up to 500 participants.', type: 'Choose an event type.', links: 'Give each link an HTTPS URL and a label of up to 240 characters. You can add up to 50 links.',
      video: 'Choose one video file up to 5 GB.', files: 'Choose up to 50 files of up to 5 GB each.',
      upload: 'The file upload could not be verified. Check the file and try again.',
      conflict: 'Another tab changed this event. Reopen it to see the latest version.',
      save: 'The event could not be saved. Please try again.' },
  },
};
export const eventCopy = lang => copy[lang];
const editorURL = (lang, id) => '/profile/admin/events?lang=' + lang + (id ? '&amp;id=' + encodeURIComponent(id) : '');
const closeIcon = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m3.5 3.5 17 17m0-17-17 17"/></svg>';

export function eventTable(events, lang) {
  const t = copy[lang];
  const rows = events.map(item => `<tr id="event-${item.id}"><td><a href="${editorURL(lang, item.id)}" data-event-editor>${t[item.type]}</a></td><td class="beauty-align-end">${item.recipients.length}</td></tr>`).join('');
  return (rows ? `<div class="beauty-scroll" role="region" aria-label="${t.events}" tabindex="0"><table class="event-table">
    <thead><tr><th scope="col">${t.type}</th><th scope="col" class="beauty-align-end">${t.participants}</th></tr></thead><tbody>${rows}</tbody></table></div>` : '') +
    `<p><a href="${editorURL(lang)}" data-event-editor>${t.add}</a></p>`;
}

export function eventMaterials(events, lang) {
  const t = copy[lang];
  return events.map(item => {
    const path = '/profile/events/' + item.id + '/';
    const links = [...item.files.map(file => [file.id, file.name]), ...item.links.map(link => [linkId(link.url), link.title || link.url])];
    const list = links.map(([id, title]) => `<li><a href="${path}${id}?lang=${lang}">${escape(title)}</a></li>`).join('');
    return `<section class="event-materials" id="event-${item.id}"><h2>${t[item.type]}</h2>
      ${item.video ? `<video controls playsinline preload="none" aria-label="${t.video}" src="${path}${item.video.id}?lang=${lang}"></video><a href="${path}${item.video.id}?lang=${lang}">${t.watch}</a>` : ''}
      ${list ? '<ul>' + list + '</ul>' : ''}</section>`;
  }).join('');
}

export function eventEditor(lang, { item = blankEvent(), error = '', dialog = false } = {}) {
  const t = copy[lang];
  const heading = item.revision ? t.edit : t.add;
  const tag = dialog ? 'dialog' : 'section';
  const close = dialog ? `<button class="search-close" type="button" aria-label="${t.close}">${closeIcon}</button>`
    : `<a class="search-close" href="/profile?lang=${lang}#materials" aria-label="${t.back}">${closeIcon}</a>`;
  const invalid = key => error === key ? ' aria-invalid="true" aria-describedby="event-error"' : '';
  const row = link => `<div class="event-link-row"><label>${t.linkTitle}<input name="linkTitle" maxlength="240" value="${escape(link.title)}"></label><label>${t.url}<input name="url" type="url" placeholder="https://" value="${escape(link.url)}"${invalid('links')}></label><button type="button" data-remove-link hidden>${t.remove}</button></div>`;
  const existing = (file, name) => `<label class="event-existing"><input type="checkbox" name="${name}" value="${escape(JSON.stringify(file))}" checked> ${escape(file.name)}</label>`;
  return `<${tag} id="event-editor" class="search-dialog account-dialog material-editor" aria-labelledby="event-heading"><div class="search-panel">
    <div class="search-form"><h1 id="event-heading" class="no-anchor">${heading}</h1>${close}</div>
    <form class="material-editor-form event-form" method="post" action="${editorURL(lang, item.revision ? item.id : '')}"
      data-uploading="${t.uploading}" data-saving="${t.saving}" data-save-error="${t.errors.save}" data-upload-error="${t.errors.upload}"
      data-video-error="${t.errors.video}" data-files-error="${t.errors.files}" data-max-size="${maxUploadBytes}">
      <input type="hidden" name="id" value="${escape(item.id)}"><input type="hidden" name="revision" value="${escape(item.revision)}">
      <div class="event-field"><label for="event-type">${t.type}</label><select id="event-type" name="type"${invalid('type')}>${eventTypes.map(type => `<option value="${type}"${item.type === type ? ' selected' : ''}>${t[type]}</option>`).join('')}</select></div>
      <fieldset><legend>${t.video}</legend>${item.video ? existing(item.video, 'videoAsset') : ''}<input hidden type="file" data-pick="video" accept="video/*" aria-label="${t.video}"></fieldset>
      <fieldset><legend>${t.files}</legend>${item.files.map(file => existing(file, 'fileAsset')).join('')}<input hidden type="file" data-pick="files" multiple aria-label="${t.files}"><noscript>${t.noJS}</noscript></fieldset>
      <fieldset data-links><legend>${t.links}</legend>${[...item.links, {title:'',url:''}].map(row).join('')}<button type="button" data-more hidden>${t.more}</button></fieldset>
      <label>${t.recipients}<textarea name="recipients" rows="3" spellcheck="false" autocapitalize="none" aria-describedby="event-email-hint"${error === 'recipients' ? ' aria-invalid="true"' : ''}>${escape(item.recipients.join('\n'))}</textarea></label>
      <small id="event-email-hint">${t.hint}</small>
      <p id="event-error" role="alert"${error ? '' : ' hidden'}>${t.errors[error] ?? ''}</p>
      <div class="event-actions"><button type="submit">${t.save}</button><span role="status" aria-live="polite"></span></div>
    </form></div></${tag}>`;
}
