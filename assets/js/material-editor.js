(() => {
  const selector = '[data-event-editor]';
  let dialog;
  let previousURL;
  let opening = false;
  let opener;
  const viewport = window.visualViewport;

  function resize() {
    if (!viewport) return;
    dialog.style.setProperty('--search-viewport-height', viewport.height + 'px');
    dialog.style.setProperty('--search-viewport-top', viewport.offsetTop + 'px');
  }
  async function open(link) {
    if (opening) return;
    opening = true;
    try {
      if (!dialog || previousURL !== link.href) {
        const response = await fetch(link.href, { headers: { Accept: 'text/vnd.zavarov.event+html' }, signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('Editor unavailable');
        const next = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('dialog#event-editor');
        if (!next) throw new Error('Invalid editor');
        dialog?.remove();
        dialog = document.body.appendChild(next);
        previousURL = link.href;
        setup(dialog);
        dialog.querySelector('.search-close').addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => {
          viewport?.removeEventListener('resize', resize);
          viewport?.removeEventListener('scroll', resize);
          opener.focus({ preventScroll: true });
        });
      }
      opener = link;
      dialog.showModal();
      dialog.querySelector('[name="type"]:checked, select[name="type"]').focus({ preventScroll: true });
      resize();
      viewport?.addEventListener('resize', resize);
      viewport?.addEventListener('scroll', resize);
    } catch { location.assign(link.href); }
    finally { opening = false; }
  }
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target.closest(selector) || event.target.closest('.event-table tbody tr')?.querySelector(selector);
    if (!link || !window.HTMLDialogElement?.prototype.showModal || window.getSelection()?.toString()) return;
    event.preventDefault();
    open(link);
  });

  function setupLinks(form) {
    const list = form.querySelector('[data-links]');
    const more = form.querySelector('[data-more]');
    // The last blank row also serves browsers that submit the standalone form without JS.
    const template = list.lastElementChild;
    template.remove();
    const rows = () => Array.from(list.children);
    const refresh = () => {
      more.disabled = rows().length >= 50;
      for (const [i, row] of rows().entries()) {
        const remove = row.querySelector('[data-remove]');
        remove.hidden = false;
        remove.setAttribute('aria-label', form.dataset.removeLink.replace('{n}', i + 1));
      }
    };
    more.hidden = false;
    refresh();
    more.addEventListener('click', () => {
      let row = rows().find(row => !row.querySelector('[name=url]').value && !row.querySelector('[name=linkTitle]').value);
      if (!row) {
        row = template.cloneNode(true);
        list.append(row);
        refresh();
      }
      row.querySelector('[name=url]').focus();
    });
    list.addEventListener('click', event => {
      const row = event.target.closest('[data-remove]')?.closest('.event-link-row');
      if (!row) return;
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      refresh();
      (next?.querySelector('[name=url]') || more).focus();
      list.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return index => rows().filter(row => Array.from(row.querySelectorAll('input')).some(input => input.value.trim()))[index];
  }

  function setupPicker(form, kind) {
    const input = form.querySelector('[data-pick="' + kind + '"]');
    const field = input.closest('[data-field]');
    const list = field.querySelector('.event-files');
    const label = input.closest('label');
    const template = form.querySelector('[data-file-row]');
    const video = kind === 'video';
    const pending = new Map();
    function refresh() {
      if (!video) return;
      const original = list.querySelector('[data-existing]');
      if (original) original.hidden = pending.size > 0;
      label.querySelector('span').textContent = pending.size || original ? form.dataset.replaceVideo : form.dataset.addVideo;
    }
    label.hidden = false;
    for (const node of list.querySelectorAll('[data-existing]')) {
      const retained = node.querySelector('input');
      if (!retained.checked) { node.remove(); continue; }
      retained.type = 'hidden';
      node.querySelector('[data-remove]').hidden = false;
    }
    input.addEventListener('change', () => {
      const files = Array.from(input.files);
      if (!files.length) return;
      if (video) {
        for (const node of pending.keys()) node.remove();
        pending.clear();
      }
      for (const file of files) {
        if (Array.from(pending.values()).some(f => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) continue;
        const node = template.content.firstElementChild.cloneNode(true);
        node.querySelector('span').textContent = file.name;
        const remove = node.querySelector('button');
        remove.hidden = false;
        remove.setAttribute('aria-label', form.dataset.removeLabel + ' ' + file.name);
        list.append(node);
        pending.set(node, file);
      }
      input.value = '';
      refresh();
    });
    list.addEventListener('click', event => {
      const node = event.target.closest('[data-remove]')?.closest('li');
      if (!node) return;
      const next = node.nextElementSibling || node.previousElementSibling;
      pending.delete(node);
      node.remove();
      refresh();
      (next?.querySelector('button') || input).focus();
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    refresh();
    return { input, files: () => Array.from(pending.values()) };
  }

  function setup(editor) {
    const form = editor.querySelector('form');
    if (!form.querySelector('[data-file-row]')) return; // A cached editor can still post the original HTML form.
    const status = form.querySelector('[role="status"]');
    const close = editor.querySelector('.search-close');
    const linkAt = setupLinks(form);
    const videoPicker = setupPicker(form, 'video');
    const filePicker = setupPicker(form, 'files');
    const uploaded = new WeakMap();
    let attempt;
    let committing = false;
    form.noValidate = true;
    const deletion = form.querySelector('.event-delete');
    if (deletion) {
      const cancel = deletion.querySelector('[data-cancel-delete]');
      cancel.hidden = false;
      cancel.addEventListener('click', () => {
        deletion.open = false;
        deletion.querySelector('summary').focus();
      });
      editor.addEventListener('close', () => { deletion.open = false; });
    }

    function clearError(field = form) {
      for (const message of field.querySelectorAll('[role=alert]:not([hidden])')) {
        message.hidden = true;
        message.textContent = '';
      }
      for (const control of field.querySelectorAll('[aria-invalid]')) control.removeAttribute('aria-invalid');
    }
    function showError(text, control) {
      const message = control?.closest('[data-field]')?.querySelector('[role=alert]') || form.querySelector('[data-error-for=form]');
      message.textContent = text;
      message.hidden = false;
      if (control) control.setAttribute('aria-invalid', 'true');
      (control || message).focus();
    }
    form.addEventListener('input', event => clearError(event.target.closest('[data-field]') || form));
    function dismiss(event) {
      if (committing) { event.preventDefault(); event.stopImmediatePropagation(); }
      else attempt?.abort();
    }
    editor.addEventListener('cancel', dismiss);
    close.addEventListener('click', dismiss);
    async function upload(file, video, signal, position) {
      if (uploaded.has(file)) return uploaded.get(file);
      status.textContent = [form.dataset.uploading, position, file.name].filter(Boolean).join(' · ');
      const ticket = await fetch('/profile/admin/events/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: form.elements.id.value, name: file.name, size: file.size }), signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
      if (!ticket.ok) throw new Error(form.dataset.uploadError);
      const { asset, url } = await ticket.json();
      let contentType = 'application/octet-stream';
      if (video) contentType = file.type;
      else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) contentType = 'application/pdf';
      const response = await fetch(url, { method: 'PUT', body: file, credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': contentType, 'If-None-Match': '*' }, signal });
      if (!response.ok) throw new Error(form.dataset.uploadError);
      uploaded.set(file, asset);
      return asset;
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (attempt) return;
      clearError();
      const data = new FormData(form);
      const [video] = videoPicker.files();
      const files = filePicker.files();
      const attachments = video ? [video, ...files] : files;
      const validSize = file => file.size > 0 && file.size <= Number(form.dataset.maxSize);
      if (video && (!validSize(video) || !video.type.startsWith('video/'))) return showError(form.dataset.videoError, videoPicker.input);
      if (!files.every(validSize) || files.length + data.getAll('fileAsset').length > 50) return showError(form.dataset.filesError, filePicker.input);
      attempt = new AbortController();
      const { signal } = attempt;
      const controls = Array.from(form.elements).filter(el => !el.disabled);
      if (deletion) controls.push(deletion.querySelector('[type=submit]'));
      controls.forEach(el => { el.disabled = true; });
      let invalid, failure;
      async function postEvent(url, fields) {
        const response = await fetch(url, { method: 'POST', headers: { Accept: 'application/json' },
          body: new URLSearchParams(fields), signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]) });
        if (response.status === 204) return;
        if ([409, 422].includes(response.status)) {
          const result = await response.json();
          if (result.error === 'conflict') previousURL = undefined;
          const link = linkAt(result.linkIndex);
          if (link) invalid = link.querySelector(result.error === 'linkTitle' ? '[name=linkTitle]' : '[name=url]');
          else if (result.error === 'title') invalid = form.elements.namedItem('title');
          else if (['recipients', 'audience'].includes(result.error)) invalid = form.elements.recipients;
          else if (result.error === 'video') invalid = videoPicker.input;
          else if (result.error === 'files') invalid = filePicker.input;
          throw new Error(result.message);
        }
        throw new Error(form.dataset.saveError);
      }
      try {
        if (attachments.some(file => !uploaded.has(file))) {
          const validation = new URL(form.action);
          validation.searchParams.set('validate', '1');
          status.textContent = form.dataset.saving;
          await postEvent(validation, data);
        }
        for (const [index, file] of attachments.entries()) {
          const isVideo = file === video;
          invalid = isVideo ? videoPicker.input : filePicker.input;
          const position = attachments.length > 1 ? (index + 1) + '/' + attachments.length : '';
          const asset = JSON.stringify(await upload(file, isVideo, signal, position));
          if (isVideo) data.set('videoAsset', asset);
          else data.append('fileAsset', asset);
        }
        invalid = undefined;
        committing = true;
        status.textContent = form.dataset.saving;
        await postEvent(form.action, data);
        if (editor.tagName === 'DIALOG') {
          history.replaceState(history.state, '', '#events');
          location.reload();
        } else location.assign('/profile?lang=' + document.documentElement.lang + '#events');
      } catch (error) {
        if (!signal.aborted) failure = error instanceof TypeError || error instanceof DOMException
          ? (invalid === videoPicker.input || invalid === filePicker.input ? form.dataset.uploadError : form.dataset.saveError)
          : error.message;
      } finally {
        controls.forEach(el => { el.disabled = false; });
        attempt = undefined;
        committing = false;
        status.textContent = '';
        if (failure) showError(failure, invalid);
      }
    });
  }
  const standalone = document.querySelector('section#event-editor');
  if (standalone) {
    setup(standalone);
    (standalone.querySelector('[aria-invalid="true"]') || standalone.querySelector('[role=alert]:not([hidden])'))?.focus();
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) standalone.querySelector('.search-close').click();
    });
  }
})();
