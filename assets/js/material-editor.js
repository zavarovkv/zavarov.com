(() => {
  const editor = document.getElementById('material-editor');
  if (!editor) return;
  const close = editor.querySelector('.search-close');
  if (editor.tagName !== 'DIALOG') {
    editor.querySelector('[aria-invalid="true"]')?.focus();
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) close.click();
    });
    return;
  }
  const open = document.querySelector('[data-open-material-editor]');
  if (!open || typeof editor.showModal !== 'function') return;
  const form = editor.querySelector('form');
  const message = form.querySelector('[role="alert"]');
  const submit = form.querySelector('[type="submit"]');
  const viewport = window.visualViewport;
  function sizeEditor() {
    if (!viewport) return;
    editor.style.setProperty('--search-viewport-height', viewport.height + 'px');
    editor.style.setProperty('--search-viewport-top', viewport.offsetTop + 'px');
  }
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-controls', editor.id);
  open.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    editor.showModal();
    form.elements.title.focus({ preventScroll: true });
    sizeEditor();
    viewport?.addEventListener('resize', sizeEditor);
    viewport?.addEventListener('scroll', sizeEditor);
  });
  close.addEventListener('click', () => editor.close());
  editor.addEventListener('close', () => {
    viewport?.removeEventListener('resize', sizeEditor);
    viewport?.removeEventListener('scroll', sizeEditor);
    open.focus({ preventScroll: true });
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    message.hidden = true;
    for (const field of form.querySelectorAll('[aria-invalid]')) {
      field.removeAttribute('aria-invalid');
      const hint = field.getAttribute('aria-describedby').replace('link-error', '').trim();
      if (hint) field.setAttribute('aria-describedby', hint);
      else field.removeAttribute('aria-describedby');
    }
    try {
      const response = await fetch(form.action, {
        method: 'POST', headers: { Accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)), signal: AbortSignal.timeout(20000),
      });
      if (response.status === 204 || response.status === 404) {
        // A fresh profile lists the published material or shows the standard signed-out page.
        if (editor.open) history.replaceState(history.state, '', '#materials');
        location.reload();
        return;
      }
      if (response.status !== 422) throw new Error('Publication failed');
      const { error, message: feedback } = await response.json();
      const field = form.elements.namedItem(error);
      message.textContent = feedback;
      message.hidden = false;
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), 'link-error'].filter(Boolean).join(' '));
      if (editor.open) field.focus();
    } catch {
      message.textContent = form.dataset.saveError;
      message.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
})();
