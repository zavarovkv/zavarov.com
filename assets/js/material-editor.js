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
      dialog.querySelector('[name="title"]').focus({ preventScroll: true });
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

  function setup(editor) {
    const form = editor.querySelector('form');
    const message = form.querySelector('[role="alert"]');
    const status = form.querySelector('[role="status"]');
    const button = form.querySelector('[type="submit"]');
    const links = form.querySelector('[data-links]');
    const more = links.querySelector('[data-more]');
    const template = links.querySelector('.event-link-row').cloneNode(true);
    const uploaded = new WeakMap(); // Retry a save without re-uploading a completed file.
    more.hidden = false;
    for (const control of form.querySelectorAll('[data-remove-link],[data-pick]')) control.hidden = false;
    links.addEventListener('click', event => {
      if (event.target === more) {
        const row = template.cloneNode(true);
        for (const input of row.querySelectorAll('input')) input.value = '';
        row.querySelector('button').hidden = false;
        more.before(row);
        row.querySelector('input').focus();
      } else if (event.target.matches('[data-remove-link]')) {
        event.target.closest('.event-link-row').remove();
        more.focus();
      }
    });
    async function upload(file, video) {
      if (uploaded.has(file)) return uploaded.get(file);
      status.textContent = form.dataset.uploading + ' · ' + file.name;
      const ticket = await fetch('/profile/admin/events/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: form.elements.id.value, name: file.name, size: file.size }), signal: AbortSignal.timeout(12000) });
      if (!ticket.ok) throw new Error(form.dataset.uploadError);
      const { asset, url } = await ticket.json();
      const response = await fetch(url, { method: 'PUT', body: file, credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': video ? file.type : 'application/octet-stream', 'If-None-Match': '*' } });
      if (!response.ok) throw new Error(form.dataset.uploadError);
      uploaded.set(file, asset);
      return asset;
    }
    const picker = name => form.querySelector('[data-pick="' + name + '"]');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled) return;
      const data = new FormData(form);
      const [video] = picker('video').files;
      const files = Array.from(picker('files').files);
      const validSize = file => file.size > 0 && file.size <= Number(form.dataset.maxSize);
      const controls = Array.from(form.elements).filter(el => !el.disabled);
      controls.forEach(el => { el.disabled = true; });
      message.hidden = true;
      for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
      let invalid;
      async function postEvent(url, fields) {
        const response = await fetch(url, { method: 'POST', headers: { Accept: 'application/json' },
          body: new URLSearchParams(fields), signal: AbortSignal.timeout(35000) });
        if (response.status === 204) return;
        if ([409, 422].includes(response.status)) {
          const result = await response.json();
          if (result.error === 'conflict') previousURL = undefined;
          invalid = form.elements.namedItem(result.error) || (result.error === 'links' && links.querySelector('[name="url"]'));
          throw new Error(result.message);
        }
        throw new Error(form.dataset.saveError);
      }
      try {
        if (video && (!validSize(video) || !video.type.startsWith('video/'))) throw new Error(form.dataset.videoError);
        if (!files.every(validSize) || files.length + data.getAll('fileAsset').length > 50) throw new Error(form.dataset.filesError);
        if ([video, ...files].some(file => file && !uploaded.has(file))) {
          const validation = new URL(form.action);
          validation.searchParams.set('validate', '1');
          await postEvent(validation, data);
        }
        if (video) data.set('videoAsset', JSON.stringify(await upload(video, true)));
        for (const file of files) data.append('fileAsset', JSON.stringify(await upload(file, false)));
        status.textContent = form.dataset.saving;
        await postEvent(form.action, data);
        if (editor.tagName === 'DIALOG') {
          history.replaceState(history.state, '', '#materials');
          location.reload();
        } else location.assign('/profile?lang=' + document.documentElement.lang + '#materials');
      } catch (error) {
        message.textContent = error instanceof TypeError || error instanceof DOMException ? form.dataset.saveError : error.message;
        message.hidden = false;
      } finally {
        controls.forEach(el => { el.disabled = false; });
        status.textContent = '';
        if (invalid) {
          invalid.setAttribute('aria-invalid', 'true');
          invalid.focus();
        }
      }
    });
  }
  const standalone = document.querySelector('section#event-editor');
  if (standalone) {
    setup(standalone);
    standalone.querySelector('[aria-invalid="true"]')?.focus();
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) standalone.querySelector('.search-close').click();
    });
  }
})();
