// Promise-based confirmation built on the native <dialog> element.
// Replaces window.confirm(): focus is trapped and restored by the browser,
// Esc cancels, the title/body are wired with aria-labelledby/aria-describedby,
// and it works under CSP `script-src 'self'` because this is an external file.
//
//   const ok = await window.LFConfirm({ title: 'Delete this lead?', body: '…', confirmLabel: 'Delete' });
(function () {
  'use strict';

  var dlg = null;

  function ensure() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'confirm';
    dlg.setAttribute('aria-labelledby', 'lf-confirm-title');
    dlg.setAttribute('aria-describedby', 'lf-confirm-body');
    dlg.innerHTML =
      '<form method="dialog">' +
        '<h2 id="lf-confirm-title"></h2>' +
        '<p id="lf-confirm-body"></p>' +
        '<div class="dialog-actions">' +
          '<button type="submit" value="cancel" class="btn ghost small" data-confirm-cancel>Cancel</button>' +
          '<button type="submit" value="confirm" class="btn danger small" data-confirm-ok>Delete</button>' +
        '</div>' +
      '</form>';
    document.body.appendChild(dlg);
    return dlg;
  }

  window.LFConfirm = function (opts) {
    opts = opts || {};
    var d = ensure();
    var title = d.querySelector('#lf-confirm-title');
    var body = d.querySelector('#lf-confirm-body');
    var ok = d.querySelector('[data-confirm-ok]');
    var cancel = d.querySelector('[data-confirm-cancel]');
    title.textContent = opts.title || 'Are you sure?';
    body.textContent = opts.body || '';
    body.hidden = !opts.body;
    ok.textContent = opts.confirmLabel || 'Delete';
    ok.classList.toggle('danger', opts.tone !== 'neutral');
    if (opts.tone === 'neutral') ok.classList.remove('primary');
    cancel.textContent = opts.cancelLabel || 'Cancel';

    return new Promise(function (resolve) {
      function onClose() {
        d.removeEventListener('close', onClose);
        resolve(d.returnValue === 'confirm');
      }
      d.addEventListener('close', onClose);
      d.returnValue = 'cancel';
      if (typeof d.showModal === 'function') d.showModal();
      else resolve(window.confirm((opts.title || '') + (opts.body ? ' ' + opts.body : '')));
      // Focus the safe choice by default so Enter does not destroy data.
      if (cancel && typeof cancel.focus === 'function') cancel.focus();
    });
  };
})();
