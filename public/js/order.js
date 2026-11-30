/* global window, document, navigator, setInterval, clearInterval, setTimeout */
(function initOrderDetailPage() {
  const root = document.querySelector('[data-order-id]');
  if (!root || !window.LojaDev) return;

  const { showAlert, clearAlert, apiRequest } = window.LojaDev;

  const STATUS_LABELS = {
    pending: 'Aguardando pagamento',
    approved: 'Pago',
    declined: 'Recusado',
    failed: 'Falhou',
    expired: 'Expirado',
    refunded: 'Estornado',
    cancelled: 'Cancelado',
  };

  const STATUS_CLASSES = {
    pending: 'badge--pending',
    approved: 'badge--approved',
    declined: 'badge--declined',
    failed: 'badge--failed',
    expired: 'badge--expired',
    refunded: 'badge--refunded',
    cancelled: 'badge--cancelled',
  };

  const SOURCE_LABELS = {
    api: 'API',
    webhook: 'Webhook',
    gateway: 'Gateway',
  };

  // Status finais em que o polling para e o pedido não aceita mais pagamento nem download
  const FINAL_STATUSES = {
    declined: true,
    failed: true,
    expired: true,
    refunded: true,
    cancelled: true,
  };

  const orderId = root.getAttribute('data-order-id');
  const productSlug = root.getAttribute('data-product-slug') || '';
  const pollIntervalMs =
    Number(root.getAttribute('data-poll-interval')) || 5000;
  let currentStatus = root.getAttribute('data-order-status') || 'pending';
  let pollTimer = null;

  const statusBadge = root.querySelector('[data-status-badge]');
  const pollingIndicator = root.querySelector('[data-polling-indicator]');
  const pendingSection = root.querySelector('[data-pending-section]');
  const approvedSlot = root.querySelector('[data-approved-slot]');
  const historyList = root.querySelector('[data-order-history]');

  function bindRefundButton(button) {
    if (!button || button.dataset.bound === 'true') return;
    button.dataset.bound = 'true';
    button.addEventListener('click', async function () {
      clearAlert();
      button.disabled = true;
      try {
        const result = await apiRequest(
          '/api/orders/' + encodeURIComponent(orderId) + '/refund',
          { method: 'POST' },
        );
        if (!result.ok) {
          const apiErr = result.data && result.data.error;
          showAlert(
            (apiErr && apiErr.message) ||
              'Não foi possível estornar o pedido.',
            'error',
          );
          button.disabled = false;
          return;
        }
        if (result.data && result.data.order) {
          applyOrderStatus(result.data.order);
        }
        await refreshOrderStatus();
        showAlert('Pedido estornado com sucesso.', 'info');
      } catch {
        showAlert('Erro de conexão ao solicitar estorno.', 'error');
        button.disabled = false;
      }
    });
  }

  function ensureApprovedSection() {
    let section = root.querySelector('[data-approved-section]');
    if (section) {
      section.hidden = false;
      return;
    }
    if (!approvedSlot) return;

    section = document.createElement('section');
    section.className = 'panel download-panel';
    section.setAttribute('data-approved-section', '');
    section.setAttribute('aria-labelledby', 'download-heading');

    const title = document.createElement('h2');
    title.id = 'download-heading';
    title.className = 'panel__title';
    title.textContent = 'Material liberado';

    const subtitle = document.createElement('p');
    subtitle.className = 'panel__subtitle';
    subtitle.textContent =
      'Seu pagamento foi confirmado. Clique no botão abaixo para baixar o arquivo.';

    const actions = document.createElement('div');
    actions.className = 'download-actions';

    const downloadLink = document.createElement('a');
    downloadLink.className = 'btn btn-primary';
    downloadLink.href = '/api/orders/' + encodeURIComponent(orderId) + '/download';
    downloadLink.setAttribute('download', '');
    downloadLink.textContent = 'Baixar arquivo';

    const refundBtn = document.createElement('button');
    refundBtn.type = 'button';
    refundBtn.className = 'btn btn-ghost';
    refundBtn.setAttribute('data-action', 'refund-order');
    refundBtn.textContent = 'Solicitar estorno';
    bindRefundButton(refundBtn);

    actions.appendChild(downloadLink);
    actions.appendChild(refundBtn);
    section.appendChild(title);
    section.appendChild(subtitle);
    section.appendChild(actions);
    approvedSlot.appendChild(section);
  }

  function ensureFinalSection(order) {
    let section = root.querySelector('[data-final-section]');
    const label = STATUS_LABELS[currentStatus] || currentStatus;
    if (section) {
      const heading = section.querySelector('#final-heading');
      if (heading) {
        heading.textContent = 'Status final: ' + label;
      }
      section.hidden = false;
      return;
    }

    const slot = approvedSlot || root.querySelector('.history-panel');
    if (!slot) return;

    section = document.createElement('section');
    section.className = 'panel final-panel';
    section.setAttribute('data-final-section', '');
    section.setAttribute('aria-labelledby', 'final-heading');

    const title = document.createElement('h2');
    title.id = 'final-heading';
    title.className = 'panel__title';
    title.textContent = 'Status final: ' + label;

    const subtitle = document.createElement('p');
    subtitle.className = 'panel__subtitle';
    subtitle.textContent =
      'Este pedido não está disponível para download. Se quiser, você pode iniciar uma nova compra.';

    section.appendChild(title);
    section.appendChild(subtitle);

    const slug = (order && order.product && order.product.slug) || productSlug;
    if (slug) {
      const buyAgain = document.createElement('a');
      buyAgain.className = 'btn btn-primary';
      buyAgain.href = '/produtos/' + encodeURIComponent(slug);
      buyAgain.textContent = 'Comprar novamente';
      section.appendChild(buyAgain);
    }

    if (approvedSlot) {
      approvedSlot.appendChild(section);
    } else {
      slot.parentNode.insertBefore(section, slot);
    }
  }

  function formatDateTime(isoString) {
    try {
      return new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Sao_Paulo',
      }).format(new Date(isoString));
    } catch {
      return isoString || '';
    }
  }

  function renderHistory(history) {
    if (!historyList || !Array.isArray(history) || history.length === 0) return;
    historyList.innerHTML = '';

    history.forEach(function (ev) {
      const li = document.createElement('li');
      li.className = 'timeline__item';

      const dot = document.createElement('span');
      dot.className = 'timeline__dot';
      dot.setAttribute('aria-hidden', 'true');

      const content = document.createElement('div');
      content.className = 'timeline__content';

      const title = document.createElement('strong');
      const toLabel = STATUS_LABELS[ev.to] || ev.to;
      if (ev.from) {
        const fromLabel = STATUS_LABELS[ev.from] || ev.from;
        title.textContent = fromLabel + ' → ' + toLabel;
      } else {
        title.textContent = toLabel;
      }

      const meta = document.createElement('span');
      meta.className = 'timeline__meta';
      const sourceLabel = SOURCE_LABELS[ev.source] || ev.source;
      meta.textContent =
        'Origem: ' + sourceLabel + ' · ' + formatDateTime(ev.createdAt);

      content.appendChild(title);
      content.appendChild(meta);
      li.appendChild(dot);
      li.appendChild(content);
      historyList.appendChild(li);
    });
  }

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (pollingIndicator) {
      pollingIndicator.hidden = true;
    }
  }

  function applyOrderStatus(order) {
    if (!order || !order.status) return;
    currentStatus = order.status;
    root.setAttribute('data-order-status', currentStatus);

    if (statusBadge) {
      statusBadge.textContent = STATUS_LABELS[currentStatus] || currentStatus;
      statusBadge.className =
        'badge badge--lg ' + (STATUS_CLASSES[currentStatus] || 'badge--neutral');
    }

    if (order.history) {
      renderHistory(order.history);
    }

    if (currentStatus !== 'pending') {
      stopPolling();
      if (pendingSection) {
        pendingSection.remove();
      }
    }

    if (currentStatus === 'approved') {
      ensureApprovedSection();
    } else {
      const existingApproved = root.querySelector('[data-approved-section]');
      if (existingApproved) {
        existingApproved.remove();
      }
    }

    if (FINAL_STATUSES[currentStatus]) {
      ensureFinalSection(order);
    }
  }

  async function refreshOrderStatus() {
    try {
      const result = await apiRequest(
        '/api/orders/' + encodeURIComponent(orderId),
        { method: 'GET' },
      );
      if (!result.ok) {
        if (result.status === 401 || result.status === 404) {
          stopPolling();
        }
        return;
      }
      if (result.data && result.data.order) {
        applyOrderStatus(result.data.order);
      }
    } catch {
      // Falha transitória de rede no polling: tenta novamente no próximo ciclo
    }
  }

  // Botão copiar código Pix (UI-07)
  const copyBtn = root.querySelector('[data-action="copy-pix"]');
  if (copyBtn) {
    copyBtn.addEventListener('click', async function () {
      const pixCode = copyBtn.getAttribute('data-pix-code') || '';
      const input = document.getElementById('pix-code-input');
      const originalText = copyBtn.textContent;

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(pixCode);
        } else if (input) {
          input.select();
          document.execCommand('copy');
        }
        copyBtn.textContent = 'Código copiado!';
        showAlert('Código Pix copiado para a área de transferência.', 'success');
        setTimeout(function () {
          copyBtn.textContent = originalText;
        }, 2500);
      } catch {
        showAlert('Não foi possível copiar automaticamente. Selecione e copie o código.', 'info');
      }
    });
  }

  // Botões de simular pagamento (UI-07)
  const simulateButtons = root.querySelectorAll(
    '[data-action="simulate-payment"]',
  );
  simulateButtons.forEach(function (button) {
    button.addEventListener('click', async function () {
      // 'approved' ou 'declined', direto do data-result do botão
      const simulationResult = button.getAttribute('data-result');
      if (!simulationResult) return;

      clearAlert();
      simulateButtons.forEach(function (b) {
        b.disabled = true;
      });

      try {
        const result = await apiRequest(
          '/api/orders/' + encodeURIComponent(orderId) + '/simulate-payment',
          {
            method: 'POST',
            body: JSON.stringify({ result: simulationResult }),
          },
        );

        if (!result.ok) {
          const apiErr = result.data && result.data.error;
          showAlert(
            (apiErr && apiErr.message) ||
              'Não foi possível simular o pagamento.',
            'error',
          );
          simulateButtons.forEach(function (b) {
            b.disabled = false;
          });
          return;
        }

        if (result.data && result.data.order) {
          applyOrderStatus(result.data.order);
        }
        await refreshOrderStatus();
        showAlert(
          simulationResult === 'approved'
            ? 'Pagamento aprovado! Seu download já está liberado.'
            : 'Pagamento recusado simulado com sucesso.',
          simulationResult === 'approved' ? 'success' : 'info',
        );
      } catch {
        showAlert('Erro de conexão ao simular o pagamento.', 'error');
        simulateButtons.forEach(function (b) {
          b.disabled = false;
        });
      }
    });
  });

  // Botão de cancelamento com confirmação em dois cliques na própria página (D37, UI-21)
  const cancelBtn = root.querySelector('[data-action="cancel-order"]');
  const cancelConfirm = root.querySelector('[data-cancel-confirm]');
  const confirmCancelBtn = root.querySelector(
    '[data-action="confirm-cancel-order"]',
  );
  const abortCancelBtn = root.querySelector(
    '[data-action="abort-cancel-order"]',
  );

  if (cancelBtn && cancelConfirm && confirmCancelBtn) {
    cancelBtn.addEventListener('click', function () {
      clearAlert();
      cancelBtn.hidden = true;
      cancelConfirm.hidden = false;
      confirmCancelBtn.focus();
    });

    if (abortCancelBtn) {
      abortCancelBtn.addEventListener('click', function () {
        cancelConfirm.hidden = true;
        cancelBtn.hidden = false;
        cancelBtn.focus();
      });
    }

    confirmCancelBtn.addEventListener('click', async function () {
      clearAlert();
      confirmCancelBtn.disabled = true;
      if (abortCancelBtn) abortCancelBtn.disabled = true;
      simulateButtons.forEach(function (b) {
        b.disabled = true;
      });

      try {
        const result = await apiRequest(
          '/api/orders/' + encodeURIComponent(orderId) + '/cancel',
          { method: 'POST' },
        );

        if (!result.ok) {
          const apiErr = result.data && result.data.error;
          showAlert(
            (apiErr && apiErr.message) ||
              'Não foi possível cancelar o pedido.',
            'error',
          );
          confirmCancelBtn.disabled = false;
          if (abortCancelBtn) abortCancelBtn.disabled = false;
          simulateButtons.forEach(function (b) {
            b.disabled = false;
          });
          return;
        }

        if (result.data && result.data.order) {
          applyOrderStatus(result.data.order);
        }
        await refreshOrderStatus();
        showAlert('Pedido cancelado com sucesso.', 'info');
      } catch {
        showAlert('Erro de conexão ao cancelar o pedido.', 'error');
        confirmCancelBtn.disabled = false;
        if (abortCancelBtn) abortCancelBtn.disabled = false;
        simulateButtons.forEach(function (b) {
          b.disabled = false;
        });
      }
    });
  }

  // Botão de estorno (opcional quando aprovado)
  bindRefundButton(root.querySelector('[data-action="refund-order"]'));

  // Polling automático a cada 5s enquanto o pedido estiver aguardando (D6, UI-07)
  if (currentStatus === 'pending') {
    pollTimer = setInterval(refreshOrderStatus, pollIntervalMs);
  }
})();
