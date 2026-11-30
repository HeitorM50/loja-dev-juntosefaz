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
  const demoBtn = document.querySelector('[data-demo-login]');
  const endpoint =
    mode === 'register' ? '/api/auth/register' : '/api/auth/login';

  async function submitAuthForm() {
    clearAlert();
    clearFieldErrors(form);

    const formData = new FormData(form);
    const body = {};
    formData.forEach(function (value, key) {
      body[key] = typeof value === 'string' ? value : '';
    });

    if (submitBtn) submitBtn.disabled = true;
    if (demoBtn) demoBtn.disabled = true;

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
      if (demoBtn) demoBtn.disabled = false;
    }
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    void submitAuthForm();
  });

  if (demoBtn && mode === 'login') {
    demoBtn.addEventListener('click', function () {
      const emailInput = form.querySelector('input[name="email"]');
      const passwordInput = form.querySelector('input[name="password"]');
      if (emailInput) {
        emailInput.value = demoBtn.getAttribute('data-demo-email') || '';
      }
      if (passwordInput) {
        passwordInput.value = demoBtn.getAttribute('data-demo-password') || '';
      }
      void submitAuthForm();
    });
  }
})();
