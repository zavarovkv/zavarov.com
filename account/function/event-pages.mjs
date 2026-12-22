import { blankEvent, eventTypes, linkId, maxUploadBytes } from './events.mjs';
import { calendarDate, closeIcon, escapeHtml as escape } from './html.mjs';
import { dayOf } from './directory.mjs';

const copy = {
  ru: {
    add: 'Добавить событие', edit: 'Редактировать событие', events: 'События', type: 'Тип', title: 'Название', untitled: 'Без названия',
    message: 'Сообщение', materials: 'Материалы', size: 'Размер, МБ',
    file: 'Файл', link: 'Ссылка', storageUnavailable: 'Не удалось загрузить список файлов из хранилища. Показаны материалы из кабинета.',
    seminar: 'Семинар', consultation: 'Консультация', participants: 'Участники', recipients: 'Почта участников',
    added: 'Добавлено', deleteEvent: 'Удалить', confirmDelete: 'Подтвердить удаление', cancel: 'Отмена',
    deleteHint: 'Участники потеряют доступ к этому событию и его материалам в кабинете.',
    deleteFailed: 'Не удалось завершить удаление', retryDelete: 'Повторить удаление',
    hint: 'По одному адресу в строке. При первом добавлении участник получит письмо со ссылкой в кабинет.',
    video: 'Видеозапись', files: 'Файлы', links: 'Ссылки', linkTitle: 'Подпись (необязательно)', url: 'Адрес ссылки', more: 'Добавить ссылку',
    addVideo: 'Добавить запись', replaceVideo: 'Заменить запись', addFiles: 'Добавить файлы',
    remove: 'Убрать', removeLink: 'Убрать ссылку {n}', save: 'Сохранить', back: 'К событиям', close: 'Закрыть',
    uploading: 'Загрузка', saving: 'Сохранение…', watch: 'Смотреть запись', noJS: 'Для загрузки файлов включите JavaScript.',
    errors: {
      size: 'Слишком много данных. Сократите сообщение, список участников или количество вложений.',
      title: 'Введите название в одну строку, до 240 символов.',
      recipients: 'Проверьте почту участников.', audience: 'В одно событие можно добавить до 500 участников.', type: 'Выберите тип события.', links: 'Укажите полный адрес ссылки, начиная с https://.', linkTitle: 'Сократите подпись до 240 символов.', linkLimit: 'Можно добавить до 50 ссылок.',
      video: 'Выберите один видеофайл до 5 ГБ.', files: 'Выберите до 50 файлов, каждый до 5 ГБ.',
      upload: 'Не удалось подтвердить загрузку файла. Проверьте файл и попробуйте еще раз.',
      conflict: 'Событие изменилось в другой вкладке. Откройте его заново, чтобы увидеть изменения.',
      deleteConflict: 'Событие изменилось. Проверьте обновленную версию перед удалением.',
      save: 'Не удалось сохранить событие. Попробуйте еще раз.' },
  },
  en: {
    add: 'Add an event', edit: 'Edit event', events: 'Events', type: 'Type', title: 'Title', untitled: 'Untitled',
    message: 'Message', materials: 'Materials', size: 'Size, MB',
    file: 'File', link: 'Link', storageUnavailable: 'Could not load the files in storage. Showing materials from the account.',
    seminar: 'Seminar', consultation: 'Consultation', participants: 'Participants', recipients: 'Participant emails',
    added: 'Added', deleteEvent: 'Delete', confirmDelete: 'Confirm deletion', cancel: 'Cancel',
    deleteHint: 'Participants will lose access to this event and its materials in their accounts.',
    deleteFailed: 'Deletion could not be completed', retryDelete: 'Retry deletion',
    hint: 'One address per line. Each participant gets an email the first time you add them to this event.',
    video: 'Recording', files: 'Files', links: 'Links', linkTitle: 'Label (optional)', url: 'Link URL', more: 'Add a link',
    addVideo: 'Add recording', replaceVideo: 'Replace recording', addFiles: 'Add files',
    remove: 'Remove', removeLink: 'Remove link {n}', save: 'Save', back: 'Back to events', close: 'Close',
    uploading: 'Uploading', saving: 'Saving…', watch: 'Watch recording', noJS: 'Enable JavaScript to upload files.',
    errors: {
      size: 'Too much data. Shorten the message or reduce the number of participants or attachments.',
      title: 'Enter a single-line title of up to 240 characters.',
      recipients: 'Check the participant email addresses.', audience: 'An event can have up to 500 participants.', type: 'Choose an event type.', links: 'Enter the full link URL starting with https://.', linkTitle: 'Keep the label to 240 characters or fewer.', linkLimit: 'You can add up to 50 links.',
      video: 'Choose one video file up to 5 GB.', files: 'Choose up to 50 files of up to 5 GB each.',
      upload: 'The file upload could not be verified. Check the file and try again.',
      conflict: 'Another tab changed this event. Reopen it to see the latest version.',
      deleteConflict: 'This event has changed. Review the updated version before deleting it.',
      save: 'The event could not be saved. Please try again.' },
  },
};
export const eventCopy = lang => copy[lang];
const editorURL = (lang, id) => '/profile/admin/events?lang=' + lang + (id ? '&amp;id=' + encodeURIComponent(id) : '');

export function eventDeleteForm(lang, item, retry = false) {
  return `<form id="event-delete-form" method="post" action="${editorURL(lang, item.id)}"${retry ? '' : ' hidden'}>
    <input type="hidden" name="action" value="delete"><input type="hidden" name="revision" value="${escape(item.revision)}">
    ${retry ? `<button type="submit">${copy[lang].retryDelete}</button>` : ''}</form>`;
}

function creationDay(timestamp) {
  return Number.isFinite(timestamp) ? dayOf(timestamp / 1000) : '';
}

export function eventTable(events, lang) {
  const t = copy[lang];
  const rows = events.map(item => `<tr id="event-${item.id}"><td><a href="${editorURL(lang, item.id)}" data-event-editor>${escape(item.title || t.untitled)}</a></td><td>${t[item.type]}</td><td class="beauty-align-end">${item.recipients.length}</td>
    <td class="beauty-align-end beauty-nowrap">${calendarDate(creationDay(item.created), lang)}</td></tr>`).join('');
  return (rows ? `<div class="beauty-scroll" role="region" aria-label="${t.events}" tabindex="0"><table class="event-table">
    <thead><tr><th scope="col">${t.title}</th><th scope="col">${t.type}</th><th scope="col" class="beauty-align-end">${t.participants}</th><th scope="col" class="beauty-align-end" aria-sort="descending">${t.added}</th></tr></thead><tbody>${rows}</tbody></table></div>` : '') +
    `<p><a href="${editorURL(lang)}" data-event-editor>${t.add}</a></p>`;
}

export function materialsTable(items, lang) {
  const t = copy[lang];
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
  function megabytes(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) return '—';
    const mb = bytes / 1_000_000;
    return mb > 0 && mb < 0.01 ? '&lt;' + number.format(0.01) : number.format(mb);
  }
  const rows = items.map(({ title, path, type, size, events, added }) => {
    const name = escape(title);
    const link = path ? `<a href="${escape(path)}?lang=${lang}" target="_blank" rel="noopener noreferrer">${name}</a>` : name;
    return `<tr><td>${link}</td><td>${t[type]}</td><td class="beauty-align-end beauty-nowrap">${megabytes(size)}</td><td class="beauty-align-end">${events}</td>
      <td class="beauty-align-end beauty-nowrap">${calendarDate(creationDay(added), lang)}</td></tr>`;
  }).join('');
  return `<div class="beauty-scroll" role="region" aria-label="${t.materials}" tabindex="0"><table>
    <thead><tr><th scope="col">${t.title}</th><th scope="col">${t.type}</th><th scope="col" class="beauty-align-end beauty-nowrap">${t.size}</th><th scope="col" class="beauty-align-end">${t.events}</th><th scope="col" class="beauty-align-end" aria-sort="descending">${t.added}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function eventMaterials(events, lang) {
  const t = copy[lang];
  return events.map(item => {
    const path = '/profile/events/' + item.id + '/';
    const date = calendarDate(creationDay(item.created), lang, '');
    const message = (item.message || '').split(/\n(?:[ \t]*\n)+/).filter(Boolean)
      .map(paragraph => '<p>' + escape(paragraph).replaceAll('\n', '<br>') + '</p>').join('');
    const links = [...item.files.map(file => [file.id, file.name]), ...item.links.map(link => [linkId(link.url), link.title || link.url])];
    const list = links.map(([id, title]) => `<li><a href="${path}${id}?lang=${lang}" target="_blank" rel="noopener noreferrer">${escape(title)}</a></li>`).join('');
    return `<section class="event-materials" id="event-${item.id}"><h2>${escape(item.title || t[item.type])}${date ? ', ' + date : ''}</h2>
      ${message}
      ${item.video || list ? `<p><strong>${t.materials}</strong></p>` : ''}
      ${item.video ? `<video controls playsinline preload="none" aria-label="${t.video}" src="${path}${item.video.id}?lang=${lang}"></video><a href="${path}${item.video.id}?lang=${lang}" target="_blank" rel="noopener noreferrer">${t.watch}</a>` : ''}
      ${list ? '<ul>' + list + '</ul>' : ''}</section>`;
  }).join('');
}

const editorGroup = { audience: 'recipients', linkTitle: 'links', linkLimit: 'links', conflict: 'form', deleteConflict: 'form', upload: 'form', save: 'form' };

export function eventEditor(lang, { item = blankEvent(), error = '', linkIndex, dialog = false } = {}) {
  const t = copy[lang];
  const heading = item.revision ? t.edit : t.add;
  const tag = dialog ? 'dialog' : 'section';
  const close = dialog ? `<button class="search-close" type="button" aria-label="${t.close}">${closeIcon}</button>`
    : `<a class="search-close" href="/profile?lang=${lang}#events" aria-label="${t.back}">${closeIcon}</a>`;
  const errorGroup = editorGroup[error] ?? error;
  const feedback = group => `<p class="event-error" data-error-for="${group}" id="event-error-${group}" role="alert" tabindex="-1"${errorGroup === group ? '' : ' hidden'}>${errorGroup === group ? t.errors[error] : ''}</p>`;
  const invalid = (group, match = true) => errorGroup === group && match ? ' aria-invalid="true"' : '';
  const row = (group, label, content, fieldId) => {
    const caption = fieldId ? `<label class="event-label" for="${fieldId}">${label}</label>`
      : `<span class="event-label" id="event-label-${group}">${label}</span>`;
    const grouping = fieldId ? '' : ` role="${group === 'type' ? 'radiogroup' : 'group'}" aria-labelledby="event-label-${group}"`;
    return `<div class="event-field" data-field="${group}"${grouping}>${caption}<div class="event-body">${content}${feedback(group)}</div></div>`;
  };
  const remove = (name = t.remove) => `<button type="button" class="event-remove" data-remove hidden aria-label="${escape(name)}" title="${t.remove}">${closeIcon}</button>`;
  const linkRow = (link, index) => {
    const bad = index === linkIndex;
    return `<div class="event-link-row">
      <label>${t.url}<input name="url" type="url" inputmode="url" spellcheck="false" autocapitalize="none" placeholder="https://" maxlength="4096" value="${escape(link.url)}" aria-describedby="event-error-links"${invalid('links', bad && error === 'links')}></label>
      <label>${t.linkTitle}<input name="linkTitle" maxlength="240" value="${escape(link.title)}" aria-describedby="event-error-links"${invalid('links', bad && error === 'linkTitle')}></label>
      ${remove()}</div>`;
  };
  const uploadField = (kind, assets, action) => {
    const video = kind === 'video';
    const name = video ? 'videoAsset' : 'fileAsset';
    const attached = assets.map(asset => `<li data-existing><label><input type="checkbox" name="${name}" value="${escape(JSON.stringify(asset))}" checked><span>${escape(asset.name)}</span></label>${remove(t.remove + ' ' + asset.name)}</li>`).join('');
    return row(kind, t[kind], `<ul class="event-files" role="list">${attached}</ul>
      <label class="event-picker event-text-action" hidden><input type="file" data-pick="${kind}" ${video ? 'accept="video/*"' : 'multiple'} aria-describedby="event-error-${kind}"${invalid(kind)}><span>${action}</span></label>
      ${video ? '' : '<noscript>' + t.noJS + '</noscript>'}`);
  };
  const types = eventTypes.map(type => `<label><input type="radio" name="type" value="${type}"${item.type === type ? ' checked' : ''} aria-describedby="event-error-type"${invalid('type')} required>${t[type]}</label>`).join('');
  return `<${tag} id="event-editor" class="search-dialog account-dialog material-editor" aria-labelledby="event-heading"><div class="search-panel">
    <div class="search-form"><h1 id="event-heading" class="no-anchor">${heading}</h1>${close}</div>
    <form class="material-editor-form event-form" method="post" action="${editorURL(lang, item.revision ? item.id : '')}"
      data-uploading="${t.uploading}" data-saving="${t.saving}" data-save-error="${t.errors.save}" data-upload-error="${t.errors.upload}"
      data-video-error="${t.errors.video}" data-files-error="${t.errors.files}" data-max-size="${maxUploadBytes}"
      data-add-video="${t.addVideo}" data-replace-video="${t.replaceVideo}" data-remove-label="${t.remove}" data-remove-link="${t.removeLink}">
      <input type="hidden" name="id" value="${escape(item.id)}"><input type="hidden" name="revision" value="${escape(item.revision)}">
      ${row('type', t.type, `<div class="event-types">${types}</div>`)}
      ${row('title', t.title, `<input type="text" id="event-title" name="title" maxlength="240" required value="${escape(item.title ?? '')}" aria-describedby="event-error-title"${invalid('title')}>`, 'event-title')}
      ${row('message', t.message, `<textarea id="event-message" name="message" rows="3">${escape(item.message ?? '')}</textarea>`, 'event-message')}
      ${uploadField('video', item.video ? [item.video] : [], item.video ? t.replaceVideo : t.addVideo)}
      ${uploadField('files', item.files, t.addFiles)}
      ${row('links', t.links, `<div data-links>${item.links.map(linkRow).join('')}${linkRow({ title: '', url: '' }, -1)}</div><button type="button" class="event-text-action" data-more hidden>${t.more}</button>`)}
      ${row('recipients', t.recipients, `<textarea id="event-recipients" name="recipients" rows="3" spellcheck="false" autocapitalize="none" aria-describedby="event-email-hint event-error-recipients"${invalid('recipients')}>${escape(item.recipients.join('\n'))}</textarea>
        <small id="event-email-hint">${t.hint}</small>`, 'event-recipients')}
      <template data-file-row><li><span></span>${remove()}</li></template>
      <div class="event-actions">${feedback('form')}<button type="submit">${t.save}</button>
        ${item.revision ? `<details class="event-delete"><summary class="event-text-action">${t.deleteEvent}</summary>
          <p>${t.deleteHint}</p><div class="event-delete-buttons"><button type="submit" form="event-delete-form">${t.confirmDelete}</button>
          <button type="button" class="event-text-action" data-cancel-delete hidden>${t.cancel}</button></div></details>` : ''}
        <span role="status" aria-live="polite"></span>
      </div>
    </form>${item.revision ? eventDeleteForm(lang, item) : ''}</div></${tag}>`;
}
