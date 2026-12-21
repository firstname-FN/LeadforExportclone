// Hamburger menu — one category open at a time.
//
// The drawer is a native <details class="navdrawer"> that works with no
// JavaScript at all. Inside it each category is its own <details
// class="navgroup">. Modern browsers honour the shared `name` attribute
// (exclusive accordion); where that is not supported this script closes the
// other categories when one opens, so the menu always behaves the same way:
// "click a category title to expand its pages; the previously expanded
// category closes; clicking the open title collapses it."
//
// It also:
//   - closes the outer drawer on Escape (and returns focus to the Menu button);
//   - closes the outer drawer when the viewport grows to desktop width.
(function () {
  'use strict';

  var drawer = document.querySelector('details.navdrawer');
  if (!drawer) return;

  var groups = Array.prototype.slice.call(drawer.querySelectorAll('details.navgroup'));

  // Exclusive accordion: opening one category closes the others.
  groups.forEach(function (group) {
    group.addEventListener('toggle', function () {
      if (!group.open) return;
      groups.forEach(function (other) {
        if (other !== group && other.open) other.open = false;
      });
    });
  });

  // Escape closes the outer drawer and returns focus to its toggle.
  drawer.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !drawer.open) return;
    drawer.open = false;
    var summary = drawer.querySelector(':scope > summary');
    if (summary && typeof summary.focus === 'function') summary.focus();
    event.stopPropagation();
  });

  // A click on the open category's title collapses it (native <summary> does
  // this already) and a click on a closed one expands it while the `toggle`
  // handler above closes the rest — so no click handler is required here.

  // Growing to desktop width: the drawer is hidden there, so reset it so it
  // does not reappear open when the viewport shrinks again.
  if (window.matchMedia) {
    var desktop = window.matchMedia('(min-width: 1025px)');
    var onChange = function (e) { if (e.matches) drawer.open = false; };
    if (desktop.addEventListener) desktop.addEventListener('change', onChange);
    else if (desktop.addListener) desktop.addListener(onChange);
  }
})();
