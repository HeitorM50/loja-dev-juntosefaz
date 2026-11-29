/* global window, document */
(function initProductPage() {
  const buyButton = document.querySelector('[data-action="buy-product"]');
  if (!buyButton || !window.LojaDev) return;

  const { showAlert, clearAlert, apiRequest } = window.LojaDev;

  buyButton.addEventListener('click', async function () {
    const productSlug = buyButton.getAttribute('data-product-slug');
    if (!productSlug) return;

    clearAlert();
    const originalText = buyButton.textContent;
    buyButton.disabled = true;
    buyButton.textContent = 'Gerando Pix...';

    try {
      const result = await apiRequest('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ productSlug: productSlug }),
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
      buyButton.disabled = false;
      buyButton.textContent = originalText;
    }
  });
})();
