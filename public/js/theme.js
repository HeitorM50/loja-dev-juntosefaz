/* global document, localStorage */
// Tema claro/escuro. Carregado no <head> SEM defer, antes do CSS, para aplicar
// o tema salvo antes da primeira pintura (sem piscar o tema errado).
// Sem escolha salva = automático (segue o sistema via prefers-color-scheme).
(function initTheme() {
  var CHAVE = 'ld-tema';
  var MODOS = ['auto', 'claro', 'escuro'];
  var ATRIBUTO = { claro: 'light', escuro: 'dark' };
  var ROTULO = { auto: 'automático', claro: 'claro', escuro: 'escuro' };

  function lerModo() {
    try {
      var salvo = localStorage.getItem(CHAVE);
      return salvo === 'claro' || salvo === 'escuro' ? salvo : 'auto';
    } catch {
      return 'auto';
    }
  }

  function aplicar(modo) {
    var raiz = document.documentElement;
    if (modo === 'auto') raiz.removeAttribute('data-theme');
    else raiz.setAttribute('data-theme', ATRIBUTO[modo]);
  }

  aplicar(lerModo());

  // O botão só existe depois que o <body> carrega
  document.addEventListener('DOMContentLoaded', function () {
    var botao = document.querySelector('[data-action="toggle-theme"]');
    if (!botao) return;

    function mostrar(modo) {
      botao.setAttribute('data-mode', modo);
      botao.setAttribute(
        'aria-label',
        'Tema: ' + ROTULO[modo] + '. Clique para trocar.',
      );
      var texto = botao.querySelector('[data-theme-label]');
      if (texto) texto.textContent = modo;
    }

    mostrar(lerModo());
    botao.hidden = false;

    botao.addEventListener('click', function () {
      var proximo = MODOS[(MODOS.indexOf(lerModo()) + 1) % MODOS.length];
      try {
        if (proximo === 'auto') localStorage.removeItem(CHAVE);
        else localStorage.setItem(CHAVE, proximo);
      } catch {
        // Navegação privada: o tema troca só nesta página
      }
      aplicar(proximo);
      mostrar(proximo);
    });
  });
})();
