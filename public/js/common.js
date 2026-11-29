/* global window, document, fetch */
(function initCommon() {
  function getAlertElement() {
    return document.getElementById('page-alert');
  }

  function showAlert(message, type) {
    const el = getAlertElement();
    if (!el) return;
    el.textContent = message;
    el.className = 'alert alert--' + (type || 'error');
    el.hidden = false;
  }

  function clearAlert() {
    const el = getAlertElement();
    if (!el) return;
    el.textContent = '';
    el.className = 'alert';
    el.hidden = true;
  }

  function clearFieldErrors(form) {
    if (!form) return;
    const errorEls = form.querySelectorAll('[data-field-error]');
    errorEls.forEach(function (el) {
      el.textContent = '';
    });
    const invalidInputs = form.querySelectorAll('[aria-invalid="true"]');
    invalidInputs.forEach(function (input) {
      input.removeAttribute('aria-invalid');
    });
  }

  function setFieldErrors(form, details) {
    if (!form || !Array.isArray(details)) return;
    details.forEach(function (item) {
      if (!item || !item.field) return;
      const errorEl = form.querySelector(
        '[data-field-error="' + item.field + '"]',
      );
      if (errorEl) {
        errorEl.textContent = item.message || 'Valor inválido';
      }
      const input = form.querySelector('[name="' + item.field + '"]');
      if (input) {
        input.setAttribute('aria-invalid', 'true');
      }
    });
  }

  function isSafeReturnUrl(url) {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!trimmed.startsWith('/')) return false;
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return false;
    if (trimmed.includes('\\') || /[\r\n\t\0]/.test(trimmed)) return false;
    const firstSlashIndex = trimmed.indexOf('/');
    const firstColonIndex = trimmed.indexOf(':');
    if (firstColonIndex !== -1 && firstColonIndex < firstSlashIndex) {
      return false;
    }
    return true;
  }

  async function apiRequest(url, options) {
    const fetchOptions = Object.assign(
      {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
      },
      options || {},
    );

    const response = await fetch(url, fetchOptions);
    if (response.status === 204) {
      return { ok: true, status: 204, data: null };
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    return {
      ok: response.ok,
      status: response.status,
      data: payload,
    };
  }

  window.LojaDev = {
    showAlert: showAlert,
    clearAlert: clearAlert,
    clearFieldErrors: clearFieldErrors,
    setFieldErrors: setFieldErrors,
    isSafeReturnUrl: isSafeReturnUrl,
    apiRequest: apiRequest,
  };

  // Botão "Sair" no topo (UI-11)
  const logoutBtn = document.querySelector('[data-action="logout"]');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async function () {
      logoutBtn.disabled = true;
      clearAlert();
      try {
        await apiRequest('/api/auth/logout', { method: 'POST' });
        window.location.assign('/');
      } catch {
        showAlert('Não foi possível encerrar a sessão. Tente novamente.', 'error');
        logoutBtn.disabled = false;
      }
    });
  }
})();
