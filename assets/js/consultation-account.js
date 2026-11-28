(function initAccount() {
  const menu = document.querySelector('.account-menu');
  if (!menu) return;

  const form = menu.querySelector('.account-form');
  const email = form.querySelector('input');
  const feedback = form.querySelector('.account-feedback');
  const messageText = feedback.querySelector('span');
  const button = form.querySelector('button[type="submit"]');
  const sendLabel = button.getAttribute('aria-label');
  const trigger = menu.querySelector('summary');
  const mobile = matchMedia('(max-width: 48rem)');
  const entry = document.querySelector('.account-mobile-entry');
  const dialog = document.getElementById('account-login');
  const burger = document.querySelector('.mobile-menu-toggle');
  const viewport = window.visualViewport;
  let lastFormFocus = email;
  let timer;

  function setButtonState(state) {
    button.dataset.state = state;
    button.setAttribute('aria-label', state === 'ready' ? sendLabel : button.dataset[state]);
    button.setAttribute('aria-disabled', String(state === 'sending' || state === 'sent'));
  }

  function resetPreview() {
    clearTimeout(timer);
    setButtonState('ready');
    email.removeAttribute('aria-invalid');
    email.removeAttribute('aria-describedby');
    messageText.replaceChildren();
    feedback.scrollTop = 0;
  }

  function resetForm() {
    form.reset();
    resetPreview();
    lastFormFocus = email;
  }

  // Only overflowing confirmations need a keyboard stop for scrolling.
  const feedbackSize = new ResizeObserver(() => {
    if (feedback.scrollHeight > feedback.clientHeight) feedback.tabIndex = 0;
    else feedback.removeAttribute('tabindex');
  });
  feedbackSize.observe(feedback);
  feedbackSize.observe(messageText);

  form.addEventListener('focusin', event => { lastFormFocus = event.target; });
  email.addEventListener('input', resetPreview);

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (button.getAttribute('aria-disabled') === 'true') return;
    if (!email.validity.valid) {
      resetPreview();
      email.setAttribute('aria-invalid', 'true');
      email.setAttribute('aria-describedby', feedback.id);
      messageText.textContent = feedback.dataset.invalid;
      email.focus();
      return;
    }
    const message = button.dataset.state === 'resend' ? feedback.dataset.resent : feedback.dataset.confirmation;
    const recipient = email.value;
    setButtonState('sending');
    // Simulate delivery locally until the blog has a sign-in service.
    timer = setTimeout(() => {
      const [before, after] = message.split('{email}');
      const address = document.createElement('strong');
      address.textContent = recipient;
      messageText.replaceChildren(before, address, after);
      feedback.scrollTop = 0;
      setButtonState('sent');
      timer = setTimeout(() => setButtonState('resend'), 2000);
    }, 350);
  });

  function sizeDialog() {
    if (!dialog.open || !viewport) return;
    dialog.style.setProperty('--search-viewport-height', viewport.height + 'px');
    dialog.style.setProperty('--search-viewport-top', viewport.offsetTop + 'px');
  }

  if (entry && typeof dialog?.showModal === 'function') {
    // The localized header supplies the dialog. Its closed mobile nav is inert.
    document.body.append(dialog);
    const dialogBody = dialog.querySelector('.account-dialog-body');
    function openMobile(focusTarget) {
      menu.open = false;
      dialogBody.append(form);
      dialog.showModal();
      focusTarget.focus({ preventScroll: true });
      sizeDialog();
      viewport?.addEventListener('resize', sizeDialog);
      viewport?.addEventListener('scroll', sizeDialog);
    }

    entry.addEventListener('click', () => {
      document.dispatchEvent(new Event('hugo-mini:close-menu'));
      openMobile(email);
    });
    dialog.querySelector('.search-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      viewport?.removeEventListener('resize', sizeDialog);
      viewport?.removeEventListener('scroll', sizeDialog);
      // A breakpoint change may already have handed the live form to the header.
      if (!dialog.contains(form)) return;
      resetForm();
      menu.append(form);
      (mobile.matches ? burger : trigger).focus({ preventScroll: true });
    });
    mobile.addEventListener('change', () => {
      if (mobile.matches && menu.open) {
        openMobile(lastFormFocus);
      } else if (!mobile.matches && dialog.open) {
        const focusTarget = lastFormFocus;
        dialog.close();
        menu.append(form);
        menu.open = true;
        focusTarget.focus({ preventScroll: true });
      }
    });
    window.addEventListener('pagehide', () => { if (dialog.open) dialog.close(); });
    entry.hidden = false;
  }

  menu.addEventListener('toggle', () => {
    if (!menu.contains(form)) return;
    if (!menu.open) resetForm();
    else if (!form.contains(document.activeElement)) email.focus({ preventScroll: true });
  });

  // Safari can leave focus on the body after a pointer click on the submit button.
  document.addEventListener('keydown', event => {
    if (!menu.open || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      menu.open = false;
      trigger.focus({ preventScroll: true });
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        event.target !== email && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      // Suppress article shortcuts while retaining native text editing in the input.
      event.preventDefault();
    }
  }, true);
  function dismissOutside(event) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  menu.hidden = false;
})();
