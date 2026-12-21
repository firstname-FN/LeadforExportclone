// Responsive data-table enhancement, applied server-side to every page.
//
// On a phone a ten-column table cannot be read without panning sideways. The
// design-system answer (GOV.UK, USWDS, Carbon "data table" guidance) is:
//   • keep the real <table> markup and all its semantics;
//   • label every cell with its column heading (`data-label`), so a CSS-only
//     breakpoint can stack each row into a card where the heading sits beside
//     its value;
//   • leave the header row in the accessibility tree (never `display: none`),
//     and keep it as a compact sort/select toolbar when it contains controls;
//   • give genuinely wide scroll wrappers keyboard access (focusable region).
//
// The transform is a targeted string edit — it only inserts attributes and
// never re-serialises the document, so existing entities (`&amp;` in sort
// links) and every other byte of markup stay exactly as rendered.

import { escapeHtml } from './security.mjs';

const TABLE_RE = /<table\b([^>]*)>([\s\S]*?)<\/table>/gi;
const TH_RE = /<th\b([^>]*)>([\s\S]*?)<\/th>/gi;
const TR_RE = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
const TD_OPEN_RE = /<td\b([^>]*)>/gi;

function isDataTable(attrs) {
  const cls = (attrs.match(/\bclass\s*=\s*"([^"]*)"/i) || [])[1] || '';
  return cls.split(/\s+/).includes('data');
}

function hasAttr(attrs, name) {
  return new RegExp(`\\b${name}\\s*=`, 'i').test(attrs);
}

function attrValue(attrs, name) {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'));
  return m ? m[1] : '';
}

/** Plain text of a header cell: strip tags, decode the common entities, tidy. */
export function headerText(inner) {
  return String(inner || '')
    .replace(/<span\b[^>]*class="[^"]*sr-only[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/[↑↓]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Header labels in column order, expanded over `colspan`. */
function headerLabels(theadHtml) {
  const labels = [];
  for (const m of theadHtml.matchAll(TH_RE)) {
    const span = Math.max(1, Math.min(12, Number(attrValue(m[1], 'colspan')) || 1));
    const label = headerText(m[2]);
    for (let i = 0; i < span; i++) labels.push(label);
  }
  return labels;
}

// The phone layout changes `display` on table elements, which drops their
// implicit ARIA roles in several browsers. Spell the roles out so a screen
// reader still announces a table of rows and cells.
function addRoles(html) {
  return String(html)
    .replace(/<thead\b([^>]*)>/gi, (t, a) => (/\brole\s*=/.test(a) ? t : `<thead role="rowgroup"${a}>`))
    .replace(/<tbody\b([^>]*)>/gi, (t, a) => (/\brole\s*=/.test(a) ? t : `<tbody role="rowgroup"${a}>`))
    .replace(/<tr\b([^>]*)>/gi, (t, a) => (/\brole\s*=/.test(a) ? t : `<tr role="row"${a}>`))
    .replace(/<th\b([^>]*)>/gi, (t, a) => (/\brole\s*=/.test(a) ? t : `<th role="columnheader"${a}>`));
}

function annotateRows(bodyHtml, labels) {
  return bodyHtml.replace(TR_RE, (full, rowInner) => {
    let col = 0;
    let rebuilt = '';
    let last = 0;
    let touched = false;
    for (const cell of rowInner.matchAll(TD_OPEN_RE)) {
      const before = rowInner.slice(last, cell.index);
      // A row header (`<th scope="row">`) still occupies a column.
      const thCount = (before.match(/<th\b/gi) || []).length;
      if (thCount) col += thCount;
      const tag = cell[0];
      const cellAttrs = cell[1];
      const colspan = Math.max(1, Math.min(12, Number(attrValue(cellAttrs, 'colspan')) || 1));
      // A spanning cell covers more than one heading, so it gets no single label.
      const label = colspan === 1 ? (labels[col] || '') : '';
      rebuilt += before;
      if (hasAttr(cellAttrs, 'role')) {
        rebuilt += tag;
      } else if (label && !hasAttr(cellAttrs, 'data-label')) {
        rebuilt += `<td data-label="${escapeHtml(label)}" role="cell"${cellAttrs}>`;
        touched = true;
      } else {
        rebuilt += `<td role="cell"${cellAttrs}>`;
      }
      last = cell.index + tag.length;
      col += colspan;
    }
    rebuilt += rowInner.slice(last);
    if (!touched) return full;
    const openEnd = full.indexOf('>') + 1;
    return `${full.slice(0, openEnd)}${rebuilt}</tr>`;
  });
}

/**
 * Annotate every `<table class="… data …">` in a rendered page:
 *   data-stack="1"             – enables the stacked-card CSS at phone widths
 *   data-stack-head="controls" – the header row holds sort links / checkboxes,
 *                                so it stays visible as a compact toolbar
 *   data-label="…" on each <td> – the column heading, paired with its value
 * Also flags the enclosing `.table-wrap` as `stackable` and, for wide tables,
 * makes the horizontal scroll region focusable (WCAG 2.1.1 keyboard access).
 */
export function annotateTables(html) {
  const src = String(html || '');
  if (!src.includes('<table')) return src;

  let out = '';
  let cursor = 0;
  for (const m of src.matchAll(TABLE_RE)) {
    const start = m.index;
    const attrs = m[1] || '';
    const inner = m[2] || '';
    if (!isDataTable(attrs) || !/<thead\b/i.test(inner)) continue;
    const theadEnd = inner.search(/<\/thead>/i);
    if (theadEnd === -1) continue;
    const theadHtml = inner.slice(0, theadEnd);
    const labels = headerLabels(theadHtml);
    if (!labels.length) continue;

    const rawHead = inner.slice(0, theadEnd + '</thead>'.length);
    const head = addRoles(rawHead);
    const body = addRoles(annotateRows(inner.slice(theadEnd + '</thead>'.length), labels));
    const stackHead = /sort-link|type="checkbox"|type='checkbox'/i.test(theadHtml) ? 'controls' : 'plain';
    const cleanAttrs = attrs.replace(/\s+data-stack(-head)?\s*=\s*"[^"]*"/gi, '').replace(/\s+role\s*=\s*"table"/gi, '');
    const newTable = `<table${cleanAttrs} role="table" data-stack="1" data-stack-head="${stackHead}">${head}${body}</table>`;

    let prefix = src.slice(cursor, start);
    prefix = prefix.replace(/(<div\b[^>]*\bclass="[^"]*\btable-wrap\b[^"]*"[^>]*)(>)(\s*)$/, (mm, open, close, ws) => {
      let next = open;
      if (/class="/.test(next) && !/\bstackable\b/.test(next)) next = next.replace(/class="([^"]*)"/, 'class="$1 stackable"');
      if (labels.length >= 5 && !/tabindex=/.test(next)) next += ' role="region" aria-label="Data table — scroll horizontally for more columns" tabindex="0"';
      return next + close + ws;
    });
    out += prefix + newTable;
    cursor = start + m[0].length;
  }
  out += src.slice(cursor);
  return out;
}
