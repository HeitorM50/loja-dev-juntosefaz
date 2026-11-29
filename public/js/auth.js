/* global window, document, FormData */
(function initAuthForms() {
  const form = document.querySelector('[data-auth-form]');
  if (!form || !window.LojaDev) return;

  const {
    showAlert,
    clearAlert,
    clearFieldErrors,
    setFieldErrors,
    isSafeReturnUrl,
    apiRequest,
  } = window.LojaDev;

  const mode = form.getAttribute('data-auth-form');
  const submitBtn = form.querySelector('button[type="submit"]');
  const endpoint =
    mode === 'register' ? '/api/auth/register' : '/api/auth/login';

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    clearAlert();
    clearFieldErrors(form);

    const formData = new FormData(form);
    const body = {};
    formData.forEach(function (value, key) {
      body[key] = typeof value === 'string' ? value : '';
    });

    if (submitBtn) submitBtn.disabled = true;

    try {
      const result = await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      if (!result.ok) {
        const apiErr = result.data && result.data.error;
        showAlert(
          (apiErr && apiErr.message) ||
            'Não foi possível concluir a autenticação.',
          'error',
        );
        if (apiErr && Array.isArray(apiErr.details)) {
          setFieldErrors(form, apiErr.details);
        }
        return;
      }

      const voltar = form.getAttribute('data-voltar') || '';
      const destino = isSafeReturnUrl(voltar) ? voltar : '/pedidos';
      window.location.assign(destino);
    } catch {
      showAlert('Erro de conexão. Verifique sua internet e tente novamente.', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
})();
