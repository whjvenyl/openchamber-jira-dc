import { describe, expect, test } from 'bun:test';

import { markdownToWiki, wikiToMarkdown } from './wiki.ts';

describe('Jira wiki markup conversion', () => {
  test('converts headings, inline marks, links, lists and tables to Markdown', () => {
    const wiki = [
      'h1. Heading',
      'This is *bold* and _italic_ and {{mono}} and [OpenChamber|https://example.com].',
      '* item one',
      '** nested item',
      '# numbered item',
      '||Name||Value||',
      '|one|two|',
      '',
      'See [PROJ-123] and [~mona].',
    ].join('\n');
    const markdown = wikiToMarkdown(wiki);
    expect(markdown).toContain('# Heading');
    expect(markdown).toContain('**bold**');
    expect(markdown).toContain('*italic*');
    expect(markdown).toContain('`mono`');
    expect(markdown).toContain('[OpenChamber](https://example.com)');
    expect(markdown).toContain('- item one');
    expect(markdown).toContain('  - nested item');
    expect(markdown).toContain('1. numbered item');
    expect(markdown).toContain('| Name | Value |');
    expect(markdown).toContain('| --- | --- |');
    expect(markdown).toContain('| one | two |');
    expect(markdown).toContain('See PROJ-123 and @mona.');
  });

  test('converts code blocks, quotes, panels and images', () => {
    const wiki = [
      '{code:java}',
      'int x = 1;',
      '{code}',
      '{quote}',
      'quoted *text*',
      '{quote}',
      '{panel:title=Info}',
      'inside _panel_',
      '{panel}',
      '!https://example.com/image.png!',
    ].join('\n');
    const markdown = wikiToMarkdown(wiki);
    expect(markdown).toContain('```java\nint x = 1;\n```');
    expect(markdown).toContain('> quoted **text**');
    expect(markdown).toContain('**Info**');
    expect(markdown).toContain('inside *panel*');
    expect(markdown).toContain('[image](https://example.com/image.png)');
  });

  test('converts Markdown comments to Jira wiki markup', () => {
    const markdown = [
      '## Notes',
      '**Bold** and *italic* and `code` and [OpenChamber](https://example.com).',
      '- one',
      '  - two',
      '1. first',
      '> quoted text',
      '{unused}',
    ].join('\n');
    const wiki = markdownToWiki(markdown);
    expect(wiki).toContain('h2. Notes');
    expect(wiki).toContain('*Bold* and _italic_ and {{code}} and [OpenChamber|https://example.com]');
    expect(wiki).toContain('* one');
    expect(wiki).toContain('** two');
    expect(wiki).toContain('# first');
    expect(wiki).toContain('{quote}\nquoted text\n{quote}');
  });

  test('round-trips fenced code and tables', () => {
    const markdown = '```ts\nconst x = 1;\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |';
    const wiki = markdownToWiki(markdown);
    expect(wiki).toContain('{code:ts}\nconst x = 1;\n{code}');
    expect(wiki).toContain('||A||B||');
    expect(wiki).toContain('|1|2|');
    const back = wikiToMarkdown(wiki);
    expect(back).toContain('```ts\nconst x = 1;\n```');
    expect(back).toContain('| A | B |');
    expect(back).toContain('| 1 | 2 |');
  });

  test('normalizes spaced and nested wiki emphasis so Markdown renders it', () => {
    expect(wikiToMarkdown('Lieferobjekt: * Generelle Strategie * Wieviele')).toBe('Lieferobjekt: **Generelle Strategie** Wieviele');
    expect(wikiToMarkdown('jedes dieser: *_Was wird versendet?_* Schema')).toBe('jedes dieser: ***Was wird versendet?*** Schema');
    expect(wikiToMarkdown('A _ spaced _ word and -struck- text')).toBe('A *spaced* word and ~~struck~~ text');
    expect(wikiToMarkdown('* \n* real item')).toBe('- real item');
  });

  test('resolves attachments and relative links against Jira', () => {
    const attachments = new Map([
      ['log.png', 'https://jira.example.com/secure/attachment/1/log.png'],
      ['notes.pdf', 'https://jira.example.com/secure/attachment/2/notes.pdf'],
    ]);
    const markdown = wikiToMarkdown('h2. Doc\n!log.png|thumbnail!\nSee [^notes.pdf] and [browse|/browse/PROJ-1].', {
      baseUrl: 'https://jira.example.com',
      attachments,
    });
    expect(markdown).toContain('[log.png](https://jira.example.com/secure/attachment/1/log.png)');
    expect(markdown).toContain('[notes.pdf](https://jira.example.com/secure/attachment/2/notes.pdf)');
    expect(markdown).toContain('[browse](https://jira.example.com/browse/PROJ-1)');
  });

  test('links issue keys, user mentions, macros and line breaks', () => {
    const markdown = wikiToMarkdown('[PROJ-123] [~mona] {status:Green} ??cite?? ^sup^ ~sub~', {
      baseUrl: 'https://jira.example.com',
    });
    expect(markdown).toContain('[PROJ-123](https://jira.example.com/browse/PROJ-123)');
    expect(markdown).toContain('[@mona](https://jira.example.com/secure/ViewProfile.jspa?name=mona)');
    expect(markdown).toContain('**Green**');
    expect(markdown).toContain('*cite*');
    expect(markdown).toContain('<sup>sup</sup>');
    expect(markdown).toContain('<sub>sub</sub>');
    const slash = String.fromCharCode(92);
    expect(wikiToMarkdown(`line${slash}${slash}\nnext`)).toBe('line  \nnext');
  });

  test('keeps Jira user mention syntax when converting Markdown comments', () => {
    expect(markdownToWiki('Hi [~arivera] and **bold**')).toBe('Hi [~arivera] and *bold*');
    expect(wikiToMarkdown('Hi [~arivera]')).toBe('Hi @arivera');
  });
});
