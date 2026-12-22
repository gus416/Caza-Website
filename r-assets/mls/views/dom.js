/**
 * mls/views/dom.js — tiny DOM builder. The ONLY way views create markup.
 * Text goes through createTextNode/textContent; attributes through setAttribute. Never HTML strings.
 * `doc` is injected so the same views render in extension pages and in Node tests (mini DOM).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const SAFE_ATTR = /^(?:class|id|role|title|lang|dir|tabindex|colspan|rowspan|scope|type|name|value|for|hidden|disabled|checked|selected|open|placeholder|min|max|step|width|height|alt|src|href|download|target|rel|draggable|contenteditable|spellcheck|accept|multiple|maxlength|rows|inputmode|autocomplete|viewBox|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|d|fill|stroke|stroke-width|stroke-dasharray|font-size|font-weight|text-anchor|dominant-baseline|transform|points|opacity|preserveAspectRatio|xmlns|aria-[a-z-]+|data-[a-z0-9-]+)$/;

/**
 * URLs set on src/href: explicit allow-list only — https:, http:, blob:, PNG/JPEG/WebP base64 data
 * URLs, and relative paths ("/", "./", "../", "#"). Everything else (javascript:, vbscript:, file:,
 * data:text/html, data:image/svg+xml, protocol-relative "//host", bare words) → ''.
 */
export function safeUrl(v) {
  const s = String(v ?? '').trim();
  if (/[\u0000-\u001F\u007F\\]/.test(s)) return '';
  if (/^(?:https?:\/\/|blob:)/i.test(s)) return s;
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]*$/i.test(s)) return s;
  if (/^(?:\/(?!\/)|\.\.?\/|#)/.test(s)) return s;
  return '';
}

/**
 * el(doc, 'div', { class: 'x', text: 'hello', dataset: {uid}, style: {'--v': '1'}, on: {click: fn} }, ...children)
 * Children: Node | string | number | null | arrays thereof.
 */
export function el(doc, tag, attrs = {}, ...children) {
  const svg = attrs && attrs.svg;
  const node = svg ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false || k === 'svg') continue;
    if (k === 'text') node.textContent = String(v);
    else if (k === 'dataset') for (const [dk, dv] of Object.entries(v)) { if (dv != null) node.setAttribute(`data-${dk.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}`, String(dv)); }
    else if (k === 'style') for (const [sk, sv] of Object.entries(v)) { if (sv != null) node.style.setProperty(sk, String(sv)); }
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else if (SAFE_ATTR.test(k)) node.setAttribute(k, k === 'src' || k === 'href' ? safeUrl(v) : v === true ? '' : String(v));
    else throw new Error(`el(): attribute not allow-listed: ${k}`);
  }
  append(doc, node, children);
  return node;
}

export function append(doc, node, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === 'object' ? c : doc.createTextNode(String(c)));
  }
  return node;
}

export function svgEl(doc, tag, attrs = {}, ...children) { return el(doc, tag, { ...attrs, svg: true }, ...children); }

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }
