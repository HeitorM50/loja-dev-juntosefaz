/* global window, document */
(function initProductPage() {
  const form = document.querySelector('[data-checkout-form]');
  if (!form || !window.LojaDev) return;

  const {
    showAlert,
    clearAlert,
    clearFieldErrors,
    setFieldErrors,
    apiRequest,
  } = window.LojaDev;

  const submitButton = form.querySelector('button[type="submit"]');
  const nameInput = form.querySelector('#payer-name');
  const emailInput = form.querySelector('#payer-email');
  const termsInput = form.querySelector('#accept-terms');

  function clearSingleFieldError(input) {
    if (!input || !input.name) return;
    input.removeAttribute('aria-invalid');
    const errorEl = form.querySelector(
      '[data-field-error="' + input.name + '"]',
    );
    if (errorEl) {
      errorEl.textContent = '';
    }
  }

  // Espelha a validação nativa do navegador no elemento data-field-error ao lado do campo
  form.addEventListener(
    'invalid',
    function (event) {
      const target = event.target;
      if (!target || !target.name) return;
      target.setAttribute('aria-invalid', 'true');
      const errorEl = form.querySelector(
        '[data-field-error="' + target.name + '"]',
      );
      if (errorEl) {
        errorEl.textContent = target.validationMessage || 'Valor inválido';
      }
    },
    true,
  );

  [nameInput, emailInput, termsInput].forEach(function (input) {
    if (!input) return;
    const evtName = input.type === 'checkbox' ? 'change' : 'input';
    input.addEventListener(evtName, function () {
      clearSingleFieldError(input);
    });
  });

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const productSlug = form.getAttribute('data-product-slug');
    if (!productSlug) return;

    clearAlert();
    clearFieldErrors(form);

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const originalText = submitButton ? submitButton.textContent : '';
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Gerando Pix...';
    }

    try {
      const result = await apiRequest('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          productSlug: productSlug,
          payer: {
            name: nameInput ? nameInput.value : '',
            email: emailInput ? emailInput.value : '',
          },
          acceptTerms: Boolean(termsInput && termsInput.checked),
        }),
      });

      if (result.status === 401) {
        window.location.assign(
          '/entrar?voltar=' + encodeURIComponent('/produtos/' + productSlug),
        );
        return;
      }

      if (!result.ok) {
        const apiErr = result.data && result.data.error;
        showAlert(
          (apiErr && apiErr.message) ||
            'Não foi possível criar o pedido agora. Tente novamente.',
          'error',
        );
        if (apiErr && Array.isArray(apiErr.details)) {
          setFieldErrors(form, apiErr.details);
        }
        return;
      }

      const orderId =
        result.data && result.data.order && result.data.order.id;
      if (orderId) {
        window.location.assign('/pedidos/' + encodeURIComponent(orderId));
      } else {
        window.location.assign('/pedidos');
      }
    } catch {
      showAlert('Erro de conexão ao criar o pedido. Tente novamente.', 'error');
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = originalText;
      }
    }
  });
})();
