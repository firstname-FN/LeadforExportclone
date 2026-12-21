// Connection form helper: plain-language form behaviour, no framework.
//  • "Show the key while I type" checkbox reveals the key field so a
//    non-technical user can check for typos (off by default, never persisted).
//  • Choosing a provider card highlights it and opens the advanced options for
//    "Any other API".
//  • Opening the "Advanced options" disclosure tells the server to save those
//    fields too (a hidden marker the form posts).
(function () {
  'use strict';

  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  // Reveal / hide the key field.
  $$('[data-show-key]').forEach(function (box) {
    var input = document.getElementById(box.getAttribute('data-show-key'));
    if (!input) return;
    box.addEventListener('change', function () {
      input.type = box.checked ? 'text' : 'password';
    });
    // Never leave a revealed key on screen after the form is submitted.
    var form = box.closest('form');
    if (form) form.addEventListener('submit', function () { input.type = 'password'; });
  });

  // Provider choice cards.
  var cards = $$('.choice-card');
  function syncCards() {
    cards.forEach(function (card) {
      var radio = card.querySelector('input[type="radio"]');
      card.classList.toggle('selected', Boolean(radio && radio.checked));
    });
  }
  cards.forEach(function (card) {
    var radio = card.querySelector('input[type="radio"]');
    if (!radio) return;
    radio.addEventListener('change', function () {
      syncCards();
      var adv = document.getElementById('connect-advanced');
      if (adv && radio.value === 'custom') adv.open = true;
    });
  });
  syncCards();

  // Delete confirmation (native <dialog> via /confirm.js; no window.confirm).
  $$('button[data-confirm]').forEach(function (btn) {
    var form = btn.closest('form');
    if (!form) return;
    form.addEventListener('submit', function (ev) {
      if (form.getAttribute('data-confirmed') === '1') return;
      if (typeof window.LFConfirm !== 'function') return;
      ev.preventDefault();
      window.LFConfirm({ title: 'Delete this connection?', body: btn.getAttribute('data-confirm'), confirmLabel: 'Delete connection' })
        .then(function (ok) {
          if (!ok) return;
          form.setAttribute('data-confirmed', '1');
          if (typeof form.requestSubmit === 'function') form.requestSubmit(); else form.submit();
        });
    });
  });

  // Advanced options marker.
  var advDetails = document.getElementById('connect-advanced');
  var advMarker = document.getElementById('connect-advanced-marker');
  if (advDetails && advMarker) {
    var syncAdvanced = function () { if (advDetails.open) advMarker.value = '1'; };
    advDetails.addEventListener('toggle', syncAdvanced);
    syncAdvanced();
  }
})();
