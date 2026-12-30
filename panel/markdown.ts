// Safe Markdown renderer for the Jira panel's descriptions and comments.
// Jira wiki markup is converted to Markdown by the service; this renders the
// common subset (headings, lists, quotes, code, tables, links, emphasis) into
// DOM nodes without innerHTML so issue content can never inject markup.

const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const SAFE_IMAGE = /^https?:\/\//i;

type InlineParent = Element | DocumentFragment;

const textNode = (doc: Document, text: string): Text => doc.createTextNode(text);

const containsUnsafe = (value: string): boolean => /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);

const appendLink = (doc: Document, parent: InlineParent, label: string, rawUrl: string): void => {
  const url = rawUrl.trim();
  if (!SAFE_URL.test(url) || containsUnsafe(url)) {
    appendInline(doc, parent, label);
    return;
  }
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  appendInline(doc, anchor, label);
  parent.append(anchor);
};

const appendImage = (doc: Document, parent: InlineParent, alt: string, rawUrl: string): void => {
  const url = rawUrl.trim();
  if (!SAFE_IMAGE.test(url) || containsUnsafe(url)) {
    parent.append(textNode(doc, alt));
    return;
  }
  const image = doc.createElement('img');
  image.src = url;
  image.alt = alt;
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  parent.append(image);
};

const appendInline = (doc: Document, parent: InlineParent, text: string): void => {
  let index = 0;
  let buffer = '';
  const flush = (): void => {
    if (buffer === '') return;
    parent.append(textNode(doc, buffer));
    buffer = '';
  };
  const push = (node: Node): void => {
    flush();
    parent.append(node);
  };

  while (index < text.length) {
    const rest = text.slice(index);

    if (rest.startsWith('\\') && index + 1 < text.length) {
      buffer += text[index + 1] ?? '';
      index += 2;
      continue;
    }

    const code = /^`([^`\n]+)`/.exec(rest);
    if (code) {
      const node = doc.createElement('code');
      node.textContent = code[1] ?? '';
      push(node);
      index += code[0].length;
      continue;
    }

    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(rest);
    if (image) {
      const holder = doc.createElement('span');
      appendImage(doc, holder, image[1] ?? '', image[2] ?? '');
      push(holder);
      index += image[0].length;
      continue;
    }

    const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
    if (link) {
      const holder = doc.createElement('span');
      appendLink(doc, holder, link[1] ?? '', link[2] ?? '');
      push(holder);
      index += link[0].length;
      continue;
    }

    const bare = /^(https?:\/\/[^\s<>()]+)/i.exec(rest);
    if (bare) {
      const url = bare[1] ?? '';
      const trimmed = url.replace(/[.,;:!?]+$/, '');
      const holder = doc.createElement('span');
      appendLink(doc, holder, trimmed, trimmed);
      push(holder);
      if (trimmed.length < url.length) buffer += url.slice(trimmed.length);
      index += url.length;
      continue;
    }

    const strong = /^(\*\*|__)([\s\S]+?)\1/.exec(rest);
    if (strong) {
      const node = doc.createElement('strong');
      appendInline(doc, node, strong[2] ?? '');
      push(node);
      index += strong[0].length;
      continue;
    }

    const strike = /^~~([\s\S]+?)~~/.exec(rest);
    if (strike) {
      const node = doc.createElement('s');
      appendInline(doc, node, strike[1] ?? '');
      push(node);
      index += strike[0].length;
      continue;
    }

    const emphasis = /^(\*|_)([^\s*_][^*_]*?)\1/.exec(rest);
    if (emphasis) {
      const node = doc.createElement('em');
      appendInline(doc, node, emphasis[2] ?? '');
      push(node);
      index += emphasis[0].length;
      continue;
    }

    const simpleTag = /^<(sup|sub|u)>([^<\n]+)<\/\1>/.exec(rest);
    if (simpleTag) {
      const node = doc.createElement(simpleTag[1] ?? 'span');
      appendInline(doc, node, simpleTag[2] ?? '');
      push(node);
      index += simpleTag[0].length;
      continue;
    }

    buffer += text[index] ?? '';
    index += 1;
  }
  flush();
};

const appendParagraph = (doc: Document, parent: Element, lines: string[]): void => {
  const paragraph = doc.createElement('p');
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) {
      const previous = lines[lineIndex - 1] ?? '';
      paragraph.append(previous.endsWith('  ') ? doc.createElement('br') : textNode(doc, '\n'));
    }
    appendInline(doc, paragraph, line.replace(/\s+$/, ''));
  });
  parent.append(paragraph);
};

const LIST_LINE = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const isSeparatorLine = (line: string): boolean => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
const ORDERED_MARKER = /^\d+\.$/;
const BLOCK_START = /^\s*(```|#{1,6}\s|>|[-*+]\s|\d+\.\s|-{3,}\s*$|\|)/;

const appendList = (doc: Document, parent: Element, lines: string[]): void => {
  interface Level {
    indent: number;
    list: HTMLElement;
    ordered: boolean;
  }
  const stack: Level[] = [];
  const top = (): Level | null => stack[stack.length - 1] ?? null;

  for (const line of lines) {
    const match = LIST_LINE.exec(line);
    if (!match) continue;
    const rawIndent = (match[1] ?? '').replace(/\t/g, '    ').length;
    const indent = rawIndent >= 2 ? Math.floor(rawIndent / 2) * 2 : 0;
    const marker = match[2] ?? '-';
    const ordered = ORDERED_MARKER.test(marker);
    const content = match[3] ?? '';

    while (stack.length > 0 && indent < (top()?.indent ?? 0)) stack.pop();
    let current = top();
    if (!current || current.indent < indent) {
      const list = doc.createElement(ordered ? 'ol' : 'ul');
      if (current) {
        const lastItem = current.list.lastElementChild;
        if (lastItem) lastItem.append(list);
        else parent.append(list);
      } else {
        parent.append(list);
      }
      current = { indent, list, ordered };
      stack.push(current);
    } else if (current.ordered !== ordered) {
      stack.pop();
      const list = doc.createElement(ordered ? 'ol' : 'ul');
      parent.append(list);
      current = { indent, list, ordered };
      stack.push(current);
    }
    const item = doc.createElement('li');
    appendInline(doc, item, content);
    current.list.append(item);
  }
};

const appendTable = (doc: Document, parent: Element, lines: string[]): void => {
  const split = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
  const isSeparator = (line: string): boolean => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  const rows = lines.filter((line) => !isSeparator(line)).map(split);
  if (rows.length === 0) return;
  const table = doc.createElement('table');
  const body = doc.createElement('tbody');
  rows.forEach((cells, rowIndex) => {
    const row = doc.createElement('tr');
    for (const cell of cells) {
      const node = doc.createElement(rowIndex === 0 && rows.length > 1 ? 'th' : 'td');
      appendInline(doc, node, cell);
      row.append(node);
    }
    body.append(row);
  });
  table.append(body);
  parent.append(table);
};

const appendBlocks = (doc: Document, parent: Element, lines: string[]): void => {
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (line.trim() === '') {
      index += 1;
      continue;
    }

    const fence = /^\s*(```+)\s*([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      const marker = fence[1] ?? '```';
      const language = fence[2] ?? '';
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith(marker)) {
        body.push(lines[index] ?? '');
        index += 1;
      }
      if (index < lines.length) index += 1;
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      if (language !== '') code.dataset.language = language;
      code.textContent = body.join('\n');
      pre.append(code);
      parent.append(pre);
      continue;
    }

    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(6, (heading[1] ?? '#').length + 2);
      const node = doc.createElement(`h${level}`);
      appendInline(doc, node, (heading[2] ?? '').trim());
      parent.append(node);
      index += 1;
      continue;
    }

    if (/^\s*-{3,}\s*$/.test(line)) {
      parent.append(doc.createElement('hr'));
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index] ?? '')) {
        quoted.push((lines[index] ?? '').replace(/^\s*>\s?/, ''));
        index += 1;
      }
      const quote = doc.createElement('blockquote');
      appendBlocks(doc, quote, quoted);
      parent.append(quote);
      continue;
    }

    if (line.trim().startsWith('|') && lines.slice(index + 1, index + 2).some(isSeparatorLine)) {
      const tableLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
        tableLines.push(lines[index] ?? '');
        index += 1;
      }
      appendTable(doc, parent, tableLines);
      continue;
    }

    if (LIST_LINE.test(line)) {
      const listLines: string[] = [];
      while (index < lines.length) {
        const current = lines[index] ?? '';
        if (LIST_LINE.test(current)) {
          listLines.push(current);
          index += 1;
          continue;
        }
        if (current.trim() !== '' && /^\s+/.test(current) && !BLOCK_START.test(current)) {
          listLines.push(`  ${current.trim()}`);
          index += 1;
          continue;
        }
        break;
      }
      appendList(doc, parent, listLines);
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (current.trim() === '') break;
      if (paragraph.length > 0 && (BLOCK_START.test(current) || /^\s*-{3,}\s*$/.test(current))) break;
      paragraph.push(current);
      index += 1;
    }
    if (paragraph.length > 0) appendParagraph(doc, parent, paragraph);
  }
};

export const renderMarkdown = (doc: Document, input: string): DocumentFragment => {
  const fragment = doc.createDocumentFragment();
  if (typeof input !== 'string' || input.trim() === '') return fragment;
  const host = doc.createElement('div');
  const lines = input.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  appendBlocks(doc, host, lines);
  while (host.firstChild) fragment.append(host.firstChild);
  return fragment;
};

export const isSafeMarkdownUrl = (url: string): boolean => SAFE_URL.test(url.trim()) && !containsUnsafe(url);
