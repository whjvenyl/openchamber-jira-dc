// Jira Data Center REST v2 returns wiki markup for descriptions and comments,
// while OpenChamber renders Markdown and sends Markdown comments. These helpers
// translate the common Jira wiki syntax in both directions.

const PLACEHOLDER = (index: number): string => `\u0000WIKI${index}\u0000`;
const INLINE_PLACEHOLDER = (index: number): string => `\u0000WI${index}\u0000`;

export type WikiToMarkdownOptions = {
  baseUrl?: string;
  attachments?: ReadonlyMap<string, string>;
};

const resolveWikiTarget = (raw: string, options: WikiToMarkdownOptions): string => {
  const target = raw.trim();
  if (target === '') return target;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('~')) return target;
  if (!options.baseUrl) return target;
  try {
    const base = new URL(options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`);
    return new URL(target, base).href;
  } catch {
    return target;
  }
};

const escapeMarkdownCell = (value: string): string => value.replace(/\|/g, '\\|');

const parseMacroHeader = (raw: string): { name: string; params: Record<string, string> } => {
  const trimmed = raw.trim().replace(/^\{/, '').replace(/\}$/, '');
  const colon = trimmed.indexOf(':');
  const name = (colon < 0 ? trimmed : trimmed.slice(0, colon)).trim().toLowerCase();
  const params: Record<string, string> = {};
  if (colon >= 0) {
    for (const part of trimmed.slice(colon + 1).split('|')) {
      const equal = part.indexOf('=');
      if (equal < 0) {
        const key = part.trim().toLowerCase();
        if (key !== '') params[key] = '';
      } else {
        params[part.slice(0, equal).trim().toLowerCase()] = part.slice(equal + 1).trim();
      }
    }
  }
  return { name, params };
};

const codeLanguageOf = (header: string): string => {
  const { params } = parseMacroHeader(header);
  const bare = Object.keys(params).find((key) => key !== 'title' && key !== 'linenumbers' && key !== 'collapse' && key !== 'theme');
  if (bare && params[bare] === '') return bare.replace(/[^a-z0-9+#-]/gi, '');
  const title = params.title;
  if (title && /^[a-z0-9+#-]+$/i.test(title)) return title;
  return '';
};

type StoredBlock = string;

const inlineWikiToMarkdown = (input: string, options: WikiToMarkdownOptions = {}): string => {
  const inlineCode: string[] = [];
  const stashInline = (text: string): string => INLINE_PLACEHOLDER(inlineCode.push(text) - 1);
  const hardBreak = input.endsWith('\\\\');
  let text = hardBreak ? input.slice(0, -2) : input;
  text = text.replace(/\{\{([^{}]+)\}\}/g, (_match, code: string) => {
    const safe = code.replace(/`/g, '\\`');
    return stashInline(`\`${safe}\``);
  });

  text = text.replace(/\{color:[^}]*\}([\s\S]*?)\{color\}/gi, '$1');
  text = text.replace(/\{status:([^}]*)\}/gi, (_match, status: string) => stashInline(`**${status.trim()}**`));
  text = text.replace(/\{anchor:[^}]*\}|\{toc(?::[^}]*)?\}/gi, '');
  text = text.replace(/\?\?([^?\n]+)\?\?/g, (_match, content: string) => {
    const core = content.trim();
    return core === '' ? content : stashInline(`*${core}*`);
  });
  text = text.replace(/\^([^^\n]+)\^/g, (_match, content: string) => `<sup>${content.trim()}</sup>`);
  text = text.replace(/(^|[^\w~])~([^~\n]+)~(?=[^\w~]|$)/g, (_match, before: string, content: string) => `${before}<sub>${content.trim()}</sub>`);

  const base = options.baseUrl?.replace(/\/+$/, '') ?? '';
  // Jira links: [text|url], [^attachment], [url], [~mention], [ISSUE-1].
  text = text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, (_match, label: string, target: string) => {
    const url = resolveWikiTarget(target, options);
    return stashInline(`[${label.trim()}](${url})`);
  });
  text = text.replace(/\[\^([^\]]+)\]/g, (_match, rawName: string) => {
    const name = rawName.trim();
    const url = options.attachments?.get(name) ?? resolveWikiTarget(name, options);
    return stashInline(`[${name}](${url})`);
  });
  text = text.replace(/\[~([^\]]+)\]/g, (_match, rawUser: string) => {
    const user = rawUser.trim();
    if (base === '') return `@${user}`;
    return stashInline(`[@${user}](${base}/secure/ViewProfile.jspa?name=${encodeURIComponent(user)})`);
  });
  text = text.replace(/\[([^\]]+)\]/g, (_match, body: string) => {
    const value = body.trim();
    if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(value)) {
      if (base === '') return value;
      return stashInline(`[${value}](${base}/browse/${encodeURIComponent(value.toUpperCase())})`);
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.startsWith('/')) {
      const url = resolveWikiTarget(value, options);
      return stashInline(`[${value}](${url})`);
    }
    return value;
  });

  text = text.replace(/!([^!\s]+)!/g, (_match, rawTarget: string) => {
    const target = rawTarget.split('|')[0]?.trim() ?? '';
    if (target === '') return _match;
    const attachmentUrl = options.attachments?.get(target);
    const url = attachmentUrl ?? resolveWikiTarget(target, options);
    const label = attachmentUrl ? target : 'image';
    return stashInline(`[${label}](${url})`);
  });
  const trimInline = (content: string): string => content.trim();
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, (_match, before: string, content: string) => {
    const core = trimInline(content);
    return core === '' ? `${before}${content}` : `${before}**${core}**`;
  });
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, (_match, before: string, content: string) => {
    const core = trimInline(content);
    return core === '' ? `${before}${content}` : `${before}*${core}*`;
  });
  text = text.replace(/(^|\s)-([^\s-][^-\n]*?)-(?=\s|[.,;:!?]|$)/g, (_match, before: string, content: string) => {
    const core = trimInline(content);
    return core === '' ? `${before}${content}` : `${before}~~${core}~~`;
  });
  text = text.replace(/(^|\s)\+([^\s+][^+\n]*?)\+(?=\s|[.,;:!?]|$)/g, (_match, before: string, content: string) => {
    const core = trimInline(content);
    return core === '' ? `${before}${content}` : `${before}<u>${core}</u>`;
  });

  text = text.replace(/\u0000WI(\d+)\u0000/g, (_match, index: string) => inlineCode[Number(index)] ?? '');
  return hardBreak ? `${text}  ` : text;
};

const splitTableCells = (line: string): string[] | null => {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const header = trimmed.startsWith('||');
  const separator = header ? '||' : '|';
  let body = trimmed;
  if (body.startsWith(separator)) body = body.slice(separator.length);
  if (body.endsWith(separator)) body = body.slice(0, -separator.length);
  return body.split(separator).map((cell) => cell.trim());
};

const convertTable = (lines: readonly string[], options: WikiToMarkdownOptions): string => {
  const rows = lines.map(splitTableCells).filter((cells): cells is string[] => cells !== null);
  if (rows.length === 0) return lines.join('\n');
  const width = Math.max(...rows.map((row) => row.length));
  const normalized = rows.map((row) => [...row, ...Array<string>(width - row.length).fill('')]);
  const firstIsHeader = lines[0]?.trim().startsWith('||') ?? false;
  const header = firstIsHeader ? normalized[0] ?? [] : Array<string>(width).fill('');
  const data = firstIsHeader ? normalized.slice(1) : normalized;
  const format = (row: readonly string[]) => `| ${row.map((cell) => escapeMarkdownCell(inlineWikiToMarkdown(cell, options))).join(' | ')} |`;
  return [format(header), `| ${Array<string>(width).fill('---').join(' | ')} |`, ...data.map(format)].join('\n');
};

const collectMacro = (lines: readonly string[], start: number, name: string): { content: string[]; header: string; next: number } | null => {
  const opening = lines[start] ?? '';
  if (!new RegExp(`^\\{${name}(?::[^}]*)?\\}$`, 'i').test(opening.trim())) return null;
  const content: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (new RegExp(`^\\{${name}\\}$`, 'i').test(line.trim())) {
      return { content, header: opening.trim(), next: index + 1 };
    }
    content.push(line);
  }
  return { content, header: opening.trim(), next: lines.length };
};

const wikiBlocksToMarkdown = (lines: readonly string[], blocks: readonly StoredBlock[], depth: number, options: WikiToMarkdownOptions): string[] => {
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';

    const blockMatch = /^\u0000WIKI(\d+)\u0000$/.exec(line.trim());
    if (blockMatch) {
      out.push(blocks[Number(blockMatch[1])] ?? '');
      index += 1;
      continue;
    }

    const quote = collectMacro(lines, index, 'quote');
    if (quote) {
      const inner = depth < 4 ? wikiToMarkdownDepth(quote.content.join('\n'), blocks, depth + 1, options) : quote.content.join('\n');
      out.push(...inner.split('\n').map((value) => (value === '' ? '>' : `> ${value}`)));
      index = quote.next;
      continue;
    }

    let macroHandled = false;
    for (const macro of ['panel', 'expand'] as const) {
      const found = collectMacro(lines, index, macro);
      if (!found) continue;
      const { params } = parseMacroHeader(found.header);
      const title = params.title ?? params.name ?? '';
      if (title !== '') out.push(`**${inlineWikiToMarkdown(title, options)}**`);
      if (depth < 4) out.push(...wikiToMarkdownDepth(found.content.join('\n'), blocks, depth + 1, options).split('\n'));
      else out.push(...found.content);
      index = found.next;
      macroHandled = true;
      break;
    }
    if (macroHandled) continue;

    const quoteLine = /^bq\.\s?(.*)$/.exec(line);
    if (quoteLine) {
      out.push(`> ${inlineWikiToMarkdown(quoteLine[1] ?? '', options)}`);
      index += 1;
      continue;
    }

    const heading = /^h([1-6])\.\s+(.*)$/.exec(line);
    if (heading) {
      const level = Number(heading[1]);
      out.push(`${'#'.repeat(level)} ${inlineWikiToMarkdown(heading[2] ?? '', options)}`);
      index += 1;
      continue;
    }

    if (line.trim().startsWith('|')) {
      const tableLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
        tableLines.push(lines[index] ?? '');
        index += 1;
      }
      out.push(convertTable(tableLines, options));
      continue;
    }

    const list = /^([*#]+)\s+(.*)$/.exec(line);
    if (list) {
      const content = (list[2] ?? '').trim();
      index += 1;
      if (content === '') continue;
      const marker = list[1] ?? '*';
      const level = Math.max(0, marker.length - 1);
      const ordered = marker.endsWith('#');
      out.push(`${'  '.repeat(level)}${ordered ? '1.' : '-'} ${inlineWikiToMarkdown(content, options)}`);
      continue;
    }

    if (/^-{4,}$/.test(line.trim())) {
      out.push('---');
      index += 1;
      continue;
    }

    out.push(inlineWikiToMarkdown(line, options));
    index += 1;
  }
  return out;
};

const wikiToMarkdownDepth = (input: string, blocks: readonly StoredBlock[], depth: number, options: WikiToMarkdownOptions): string => {
  const normalized = input.replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  const lines = normalized.split('\n');
  return wikiBlocksToMarkdown(lines, blocks, depth, options).join('\n');
};

export const wikiToMarkdown = (input: string, options: WikiToMarkdownOptions = {}): string => {
  if (input.trim() === '') return '';
  const normalized = input.replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  const blocks: StoredBlock[] = [];
  let text = normalized;

  const stashBlock = (value: string): string => {
    blocks.push(value);
    return PLACEHOLDER(blocks.length - 1);
  };

  text = text.replace(/\{code([^}]*)\}([\s\S]*?)\{code\}/gi, (_match, header: string, content: string) => {
    const rawHeader = header.startsWith(':') ? `code${header}` : `code${header}`;
    const language = codeLanguageOf(rawHeader);
    const body = content.replace(/^\n+|\n+$/g, '');
    return `\n${stashBlock(`\`\`\`${language}\n${body}\n\`\`\``)}\n`;
  });
  text = text.replace(/\{noformat\}([\s\S]*?)\{noformat\}/gi, (_match, content: string) => {
    const body = content.replace(/^\n+|\n+$/g, '');
    return `\n${stashBlock(`\`\`\`\n${body}\n\`\`\``)}\n`;
  });

  return wikiToMarkdownDepth(text, blocks, 0, options).replace(/\n{3,}/g, '\n\n').trim();
};

const inlineMarkdownToWiki = (input: string): string => {
  const inlineCode: string[] = [];
  const stashInline = (text: string): string => INLINE_PLACEHOLDER(inlineCode.push(text) - 1);
  let text = input.replace(/`([^`\n]+)`/g, (_match, code: string) => stashInline(`{{${code}}}`));

  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_match, _alt: string, url: string) => `!${url}!`);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, url: string) => {
    const clean = label.trim();
    return clean === url || clean === '' ? `[${url}]` : `[${clean}|${url}]`;
  });
  text = text.replace(/<((?:https?:\/\/)[^>]+)>/g, (_match, url: string) => `[${url}]`);

  text = text.replace(/~~([^~\n]+)~~/g, (_match, content: string) => `-${content}-`);
  text = text.replace(/<u>([^<\n]+)<\/u>/g, (_match, content: string) => `+${content}+`);
  text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, (_match, content: string) => stashInline(`*_${content}_*`));
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, (_match, before: string, content: string) => `${before}_${content}_`);
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, (_match, before: string, content: string) => `${before}_${content}_`);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, (_match, content: string) => `*${content}*`);
  text = text.replace(/__([^_\n]+)__/g, (_match, content: string) => `*${content}*`);

  text = text.replace(/\u0000WI(\d+)\u0000/g, (_match, index: string) => inlineCode[Number(index)] ?? '');
  return text;
};

const splitMarkdownTableRow = (line: string): string[] | null => {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  return trimmed.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
};

const isTableSeparator = (line: string): boolean => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);

const markdownLinesToWiki = (lines: readonly string[], blocks: readonly StoredBlock[]): string[] => {
  const out: string[] = [];
  let index = 0;
  let inQuote = false;
  while (index < lines.length) {
    const line = lines[index] ?? '';

    const blockMatch = /^\u0000WIKI(\d+)\u0000$/.exec(line.trim());
    if (blockMatch) {
      if (inQuote) { out.push('{quote}'); inQuote = false; }
      out.push(blocks[Number(blockMatch[1])] ?? '');
      index += 1;
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      if (!inQuote) { out.push('{quote}'); inQuote = true; }
      out.push(inlineMarkdownToWiki(quote[1] ?? ''));
      index += 1;
      continue;
    }
    if (inQuote) {
      out.push('{quote}');
      inQuote = false;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? '#').length;
      out.push(`h${level}. ${inlineMarkdownToWiki(heading[2] ?? '')}`);
      index += 1;
      continue;
    }

    if (line.trim().startsWith('|') && (isTableSeparator(line) || (lines[index + 1] && isTableSeparator(lines[index + 1] ?? '')))) {
      const tableLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
        tableLines.push(lines[index] ?? '');
        index += 1;
      }
      let headerEmitted = false;
      for (const tableLine of tableLines) {
        if (isTableSeparator(tableLine)) continue;
        const cells = splitMarkdownTableRow(tableLine);
        if (!cells) continue;
        const marker = headerEmitted ? '|' : '||';
        const rendered = cells.map((cell) => inlineMarkdownToWiki(cell)).join(marker);
        out.push(`${marker}${rendered}${marker}`);
        headerEmitted = true;
      }
      continue;
    }

    if (isTableSeparator(line)) {
      index += 1;
      continue;
    }

    const unordered = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (unordered) {
      const indent = Math.floor((unordered[1] ?? '').replace(/\t/g, '  ').length / 2);
      out.push(`${'*'.repeat(Math.min(6, indent + 1))} ${inlineMarkdownToWiki(unordered[2] ?? '')}`);
      index += 1;
      continue;
    }

    const ordered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      const indent = Math.floor((ordered[1] ?? '').replace(/\t/g, '  ').length / 2);
      out.push(`${'#'.repeat(Math.min(6, indent + 1))} ${inlineMarkdownToWiki(ordered[2] ?? '')}`);
      index += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('----');
      index += 1;
      continue;
    }

    out.push(inlineMarkdownToWiki(line));
    index += 1;
  }
  if (inQuote) out.push('{quote}');
  return out;
};

export const markdownToWiki = (input: string): string => {
  if (input.trim() === '') return '';
  const normalized = input.replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  const blocks: StoredBlock[] = [];
  const stashBlock = (value: string): string => {
    blocks.push(value);
    return PLACEHOLDER(blocks.length - 1);
  };
  let text = normalized.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_match, language: string, content: string) => {
    const lang = language.trim().replace(/[^a-z0-9+#-]/gi, '');
    const body = content.replace(/\n$/, '');
    const macro = lang === '' ? `{code}\n${body}\n{code}` : `{code:${lang}}\n${body}\n{code}`;
    return `\n${stashBlock(macro)}\n`;
  });
  text = text.replace(/(^|\n)((?:    .*\n?)+)/g, (match, _before: string, block: string) => {
    const lines = block.split('\n').filter((line) => line.startsWith('    ')).map((line) => line.slice(4));
    if (lines.length === 0) return match;
    return `\n${stashBlock(`{noformat}\n${lines.join('\n')}\n{noformat}`)}\n`;
  });
  return markdownLinesToWiki(text.split('\n'), blocks).join('\n').replace(/\n{3,}/g, '\n\n').trim();
};
