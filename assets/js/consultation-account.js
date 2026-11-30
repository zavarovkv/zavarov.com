(function () {
  const menu = document.querySelector('.account-menu');
  if (!menu) return;

  const form = menu.querySelector('.account-form');
  const trigger = menu.querySelector('summary');
  const mobile = matchMedia('(max-width: 48rem)');
  const entry = document.querySelector('.account-mobile-entry');
  const dialog = document.getElementById('account-login');
  const viewport = window.visualViewport;
  const email = form.querySelector('input');
  const signIn = initSignInForm(form, email);
  let sessionCheck;
  let opener;

  function restoreFocus() {
    const target = opener?.getClientRects().length ? opener : mobile.matches ? entry : trigger;
    opener = undefined;
    target?.focus({ preventScroll: true });
  }

  function cancelSessionCheck() {
    sessionCheck?.abort();
    sessionCheck = undefined;
  }

  async function openAccount(control, showSignIn) {
    if (sessionCheck) return;
    const check = new AbortController();
    sessionCheck = check;
    const timeout = setTimeout(() => check.abort(), 5000);
    let guest = false;
    const lang = form.dataset.lang;
    let profileURL = '/profile?lang=' + lang;
    try {
      const response = await fetch('/profile', { method: 'HEAD', cache: 'no-store', redirect: 'error', signal: check.signal });
      guest = response.status === 404;
      if (response.headers.get('Content-Language') === lang) profileURL = '/profile';
    } catch {
      // An inconclusive probe leaves the access decision to the profile GET.
    } finally {
      clearTimeout(timeout);
    }
    if (sessionCheck !== check) return;
    sessionCheck = undefined;
    if (mobile.matches) document.dispatchEvent(new Event('hugo-mini:close-menu'));
    if (guest) { opener = control; showSignIn(); }
    else location.assign(profileURL);
  }

  function sizeDialog() {
    if (!dialog.open || !viewport) return;
    dialog.style.setProperty('--search-viewport-height', viewport.height + 'px');
    dialog.style.setProperty('--search-viewport-top', viewport.offsetTop + 'px');
  }

  function openMobile(focusTarget) {
    menu.open = false;
    dialog.querySelector('.account-dialog-body').append(form);
    dialog.showModal();
    signIn.focus(focusTarget);
    sizeDialog();
    viewport?.addEventListener('resize', sizeDialog);
    viewport?.addEventListener('scroll', sizeDialog);
  }

  if (entry && typeof dialog?.showModal === 'function') {
    // The localized header supplies the dialog. Its closed mobile nav is inert.
    document.body.append(dialog);
    entry.addEventListener('click', () => {
      openAccount(entry, () => openMobile(email));
    });
    dialog.querySelector('.search-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      viewport?.removeEventListener('resize', sizeDialog);
      viewport?.removeEventListener('scroll', sizeDialog);
      // A breakpoint change may already have handed the live form to the header.
      if (!dialog.contains(form)) return;
      signIn.reset();
      menu.append(form);
      restoreFocus();
    });
    mobile.addEventListener('change', () => {
      if (mobile.matches && menu.open) {
        openMobile(signIn.lastFocus);
      } else if (!mobile.matches && dialog.open) {
        const focusTarget = signIn.lastFocus;
        dialog.close();
        menu.append(form);
        menu.open = true;
        signIn.focus(focusTarget);
      }
    });
    entry.hidden = false;
  }

  trigger.addEventListener('click', event => {
    if (menu.open) return;
    event.preventDefault();
    openAccount(trigger, () => { menu.open = true; });
  });
  document.querySelector('[data-request-login]')?.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const control = mobile.matches ? entry : trigger;
    if (!control || control.hidden) return;
    event.preventDefault();
    opener = event.currentTarget;
    if (mobile.matches) openMobile(email);
    else menu.open = true;
  });
  mobile.addEventListener('change', cancelSessionCheck);
  window.addEventListener('pagehide', () => {
    cancelSessionCheck();
    menu.open = false;
    if (dialog?.open) dialog.close();
    signIn.reset();
  });
  document.addEventListener('hugo-mini:close-menu', cancelSessionCheck);
  menu.addEventListener('toggle', () => {
    if (!menu.contains(form)) return;
    if (!menu.open) signIn.reset();
    else if (!form.contains(document.activeElement)) email.focus({ preventScroll: true });
  });

  // Safari can leave focus on the body after a pointer click on the submit button.
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Escape') {
      cancelSessionCheck();
      if (!dialog?.open && !menu.open) return;
      event.preventDefault();
      event.stopPropagation();
      if (dialog?.open) dialog.close();
      else {
        menu.open = false;
        restoreFocus();
      }
      return;
    }
    // The input owns its editing keys. Elsewhere in the disclosure, keep site
    // shortcuts from moving focus away and discarding the draft.
    if ((!menu.open && !dialog?.open) || event.target === email) return;
    const articleKey = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key);
    const searchKey = !event.altKey && ((event.ctrlKey || event.metaKey)
      ? event.key.toLowerCase() === 'k'
      : event.key === '/' && !event.shiftKey);
    if (articleKey || searchKey) event.preventDefault();
  }, true);
  function dismissOutside(event) {
    if (sessionCheck && !menu.contains(event.target) && !entry?.contains(event.target)) cancelSessionCheck();
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  menu.hidden = false;

  function initSignInForm(form, email) {
    const button = form.querySelector('button[type="submit"]');
    const sendLabel = button.getAttribute('aria-label');
    const feedback = form.querySelector('.account-feedback');
    const messageText = feedback.querySelector('span');
    const hint = messageText.textContent;
    let lastFocus = email;
    let timer;
    let delivery;

    function setButtonState(state) {
      button.dataset.state = state;
      button.setAttribute('aria-label', state === 'ready' ? sendLabel : button.dataset[state]);
      button.setAttribute('aria-disabled', String(state === 'sending' || state === 'sent'));
    }

    function resetFeedback(message = hint) {
      delivery?.abort();
      delivery = undefined;
      clearTimeout(timer);
      setButtonState('ready');
      email.removeAttribute('aria-invalid');
      if (messageText.textContent !== message) messageText.textContent = message;
      feedback.scrollTop = 0;
    }

    function reset() {
      form.reset();
      resetFeedback();
      lastFocus = email;
    }

    // Only overflowing confirmations need a keyboard stop for scrolling.
    function updateFeedbackTabStop() {
      if (feedback.scrollHeight > feedback.clientHeight) {
        feedback.tabIndex = 0;
        return feedback;
      }
      feedback.removeAttribute('tabindex');
      return button;
    }

    const feedbackSize = new ResizeObserver(() => {
      const wasFocused = document.activeElement === feedback;
      const target = updateFeedbackTabStop();
      if (wasFocused && target !== feedback) target.focus({ preventScroll: true });
    });
    feedbackSize.observe(feedback);
    feedbackSize.observe(messageText);

    form.addEventListener('focusin', event => { lastFocus = event.target; });
    email.addEventListener('input', () => resetFeedback());

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.getAttribute('aria-disabled') === 'true') return;
      if (!email.validity.valid) {
        resetFeedback(feedback.dataset.invalid);
        email.setAttribute('aria-invalid', 'true');
        email.focus();
        return;
      }
      const message = button.dataset.state === 'resend' ? feedback.dataset.resent : feedback.dataset.confirmation;
      const recipient = email.value;
      setButtonState('sending');
      const request = new AbortController();
      delivery = request;
      // Allow the production function its 30-second execution window.
      const timeout = setTimeout(() => request.abort(), 35_000);
      try {
        const response = await fetch(form.action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: recipient, lang: form.dataset.lang }),
          signal: request.signal,
        });
        if (delivery !== request) return;
        if (response.status !== 202) {
          const field = { 422: 'invalid', 429: 'limited', 504: 'unconfirmed' }[response.status] ?? 'unavailable';
          resetFeedback(feedback.dataset[field]);
          if (response.status === 422) email.setAttribute('aria-invalid', 'true');
          return;
        }
        const [before, after] = message.split('{email}');
        const address = document.createElement('strong');
        address.textContent = recipient;
        messageText.replaceChildren(before, address, after);
        feedback.scrollTop = 0;
        setButtonState('sent');
        timer = setTimeout(() => setButtonState('resend'), 2000);
      } catch {
        if (delivery === request) resetFeedback(feedback.dataset.unconfirmed);
      } finally {
        clearTimeout(timeout);
        if (delivery === request) delivery = undefined;
      }
    });

    return {
      reset,
      get lastFocus() { return lastFocus; },
      focus(control) {
        const target = control === feedback ? updateFeedbackTabStop() : control;
        target.focus({ preventScroll: true });
      },
    };
  }
})();
