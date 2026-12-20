// Theme toggle — external file so it runs under `script-src 'self'` (no inline JS).
// Resolution order: stored choice -> OS preference -> light.
// The <html data-theme="…"> attribute is what the CSS keys off (see styles.css 1b).
(function () {
  'use strict';

  var KEY = 'lf-theme';
  var root = document.documentElement;

  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }

  function apply(theme) {
    if (theme === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    var btns = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < btns.length; i++) {
      var dark = theme === 'dark';
      btns[i].setAttribute('aria-pressed', dark ? 'true' : 'false');
      btns[i].setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
      var ico = btns[i].querySelector('.ico');
      if (ico) ico.textContent = dark ? '☀' : '☾';
    }
  }

  function current() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  // Resolve once on load (before paint for the first frame if this file is in <head>).
  var s = stored();
  if (s === 'dark' || s === 'light') apply(s);
  else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) apply('dark');
  else apply('light');

  // Keep following the OS while the user has not chosen explicitly.
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChange = function (e) { if (!stored()) apply(e.matches ? 'dark' : 'light'); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  // Buttons are server-rendered after this script runs, so sync labels once parsed.
  document.addEventListener('DOMContentLoaded', function () { apply(current()); });

  document.addEventListener('click', function (event) {
    var btn = event.target && event.target.closest ? event.target.closest('[data-theme-toggle]') : null;
    if (!btn) return;
    var next = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (e) { /* private mode: session-only */ }
    apply(next);
  });
})();
