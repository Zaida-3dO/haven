/**
 * Draw the guide's Markdown tree as DOM.
 *
 * The only way anything reaches the page here is `el()` (which sets
 * `textContent` and `setAttribute`) and `doc.createTextNode`. There is no
 * `innerHTML`, no parse step, and no node type in `markdown.js` that could ask
 * for one — `no-markup-sinks.test.js` pins that for this folder.
 *
 * An `href` is set only from `safeHref`, which the parser has already applied;
 * a link that failed it arrives here with `href: null` and is drawn as its
 * text. An image is only ever an `<img>` from this site's own files route —
 * `![alt](https://…)` was turned into a link by the parser, so the guide never
 * makes a request to a third party just by being opened.
 */

import { el } from '../page-dom.js';
import { IMAGE_NAME, parseMarkdown } from './markdown.js';

const text = (value, doc) => doc.createTextNode(value);

/** The plain text inside inline nodes, for places that cannot hold markup. */
export function plainText(nodes) {
  let out = '';
  for (const node of nodes ?? []) {
    if (node.type === 'text' || node.type === 'code') out += node.value;
    else if (node.type === 'break') out += ' ';
    else if (node.type === 'wikilink') out += node.label;
    else if (node.type === 'embed') out += node.name;
    else out += plainText(node.children);
  }
  return out;
}

/** What a `==Owner to fill: …==` highlight says, without the "to fill:" lead-in. */
function gapText(children) {
  const full = plainText(children).trim();
  const at = full.toLowerCase().indexOf('to fill');
  if (at < 0) return full;
  const rest = full.slice(at + 'to fill'.length).replace(/^[\s:]+/, '');
  return rest === '' ? full : rest;
}

/** The URL of a guide page, for a node from the index. */
export function guideHref(node) {
  return node.path ? `/guide/${node.path.split('/').map(encodeURIComponent).join('/')}` : '/guide';
}

function renderInline(nodes, ctx) {
  const { doc, model } = ctx;
  const out = [];

  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out.push(text(node.value, doc));
        break;
      case 'break':
        out.push(el('br', {}, doc));
        break;
      case 'strong':
        out.push(el('strong', { children: renderInline(node.children, ctx) }, doc));
        break;
      case 'em':
        out.push(el('em', { children: renderInline(node.children, ctx) }, doc));
        break;
      case 'code':
        out.push(el('code', { text: node.value }, doc));
        break;
      case 'highlight':
        if (node.gap) {
          out.push(
            el(
              'span',
              {
                class: 'guide-gap',
                children: [
                  el('span', { class: 'guide-gap__label', text: 'Still to fill in' }, doc),
                  text(' ', doc),
                  text(gapText(node.children), doc),
                ],
              },
              doc
            )
          );
        } else {
          out.push(el('mark', { children: renderInline(node.children, ctx) }, doc));
        }
        break;
      case 'link': {
        const children = renderInline(node.children, ctx);
        if (!node.href) {
          out.push(...children);
          break;
        }
        const internal = node.href === '/guide' || node.href.startsWith('/guide/');
        out.push(
          el(
            'a',
            {
              class: 'guide-link',
              attrs: {
                href: node.href,
                ...(internal ? {} : { target: '_blank', rel: 'noopener noreferrer' }),
              },
              children,
            },
            doc
          )
        );
        break;
      }
      case 'wikilink': {
        const target = model?.nodeByName?.(node.target) ?? null;
        if (!target) {
          out.push(text(node.label, doc));
          break;
        }
        out.push(
          el(
            'a',
            { class: 'guide-link', text: node.label, attrs: { href: guideHref(target) } },
            doc
          )
        );
        break;
      }
      case 'embed':
        if (!IMAGE_NAME.test(node.name)) {
          out.push(text(node.name, doc));
          break;
        }
        out.push(
          el(
            'img',
            {
              class: 'guide-image',
              attrs: {
                src: `/api/guide/files/${encodeURIComponent(node.name)}`,
                alt: '',
                loading: 'lazy',
              },
            },
            doc
          )
        );
        break;
      default:
        break;
    }
  }

  return out;
}

function renderBlocks(blocks, ctx) {
  const { doc } = ctx;
  const out = [];

  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        out.push(el(`h${block.level}`, { children: renderInline(block.children, ctx) }, doc));
        break;
      case 'paragraph':
        out.push(el('p', { children: renderInline(block.children, ctx) }, doc));
        break;
      case 'rule':
        out.push(el('hr', {}, doc));
        break;
      case 'code':
        out.push(el('pre', { children: [el('code', { text: block.text }, doc)] }, doc));
        break;
      case 'quote':
        out.push(el('blockquote', { children: renderBlocks(block.children, ctx) }, doc));
        break;
      case 'callout':
        out.push(
          el(
            'aside',
            {
              class: `guide-callout guide-callout--${block.kind}`,
              attrs: { role: 'note' },
              children: [
                el('p', { class: 'guide-callout__title', text: block.title ?? block.label }, doc),
                ...renderBlocks(block.children, ctx),
              ],
            },
            doc
          )
        );
        break;
      case 'list':
        out.push(renderList(block, ctx));
        break;
      case 'table':
        out.push(renderTable(block, ctx));
        break;
      default:
        break;
    }
  }

  return out;
}

function renderList(block, ctx) {
  const { doc } = ctx;
  const tasks = block.items.some((item) => item.checked !== null);

  const items = block.items.map((item) => {
    const lead = [];
    if (item.checked !== null) {
      // A read-only step tick. The glyph is decoration; the words are for a
      // screen reader, so the state is never only a symbol.
      lead.push(
        el(
          'span',
          { class: 'guide-tick', text: item.checked ? '☑' : '☐', attrs: { 'aria-hidden': 'true' } },
          doc
        ),
        el('span', { class: 'guide-sr', text: item.checked ? 'Done: ' : 'To do: ' }, doc)
      );
    }
    return el(
      'li',
      {
        class: item.checked === null ? '' : 'guide-step',
        children: [...lead, ...renderInline(item.inline, ctx), ...renderBlocks(item.blocks, ctx)],
      },
      doc
    );
  });

  return el(
    block.ordered ? 'ol' : 'ul',
    {
      class: tasks ? 'guide-steps' : '',
      attrs:
        block.ordered && block.start !== null && block.start !== 1 ? { start: block.start } : {},
      children: items,
    },
    doc
  );
}

function renderTable(block, ctx) {
  const { doc } = ctx;
  const labels = block.header.map((cell) => plainText(cell).trim());
  const head = el(
    'thead',
    {
      children: [
        el(
          'tr',
          {
            children: block.header.map((cell) =>
              el('th', { attrs: { scope: 'col' }, children: renderInline(cell, ctx) }, doc)
            ),
          },
          doc
        ),
      ],
    },
    doc
  );
  const body = el(
    'tbody',
    {
      children: block.rows.map((row) =>
        el(
          'tr',
          {
            children: row.map((cell, at) =>
              // The column's name rides on each cell, so a phone can stack the row.
              el(
                'td',
                { children: renderInline(cell, ctx), attrs: { 'data-label': labels[at] || null } },
                doc
              )
            ),
          },
          doc
        )
      ),
    },
    doc
  );
  // A wrapper that scrolls sideways, so a wide table never widens the page.
  return el(
    'div',
    { class: 'guide-table', children: [el('table', { children: [head, body] }, doc)] },
    doc
  );
}

/**
 * Render guide Markdown (or an already parsed tree) into a container.
 *
 * @param {string|object[]} source
 * @param {{ model?: object, doc?: Document }} [options] `model.nodeByName` resolves `[[wikilinks]]`
 * @returns {HTMLElement}
 */
export function renderMarkdown(source, { model = null, doc = globalThis.document } = {}) {
  const blocks = typeof source === 'string' ? parseMarkdown(source) : source;
  return el('div', { class: 'guide-prose', children: renderBlocks(blocks, { doc, model }) }, doc);
}
