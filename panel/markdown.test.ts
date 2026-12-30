import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { isSafeMarkdownUrl, renderMarkdown } from './markdown.ts';

const window = new Window();
const doc = window.document as unknown as Document;

const render = (markdown: string): string => {
  const host = doc.createElement('div');
  host.append(renderMarkdown(doc, markdown));
  return host.innerHTML;
};

describe('panel Markdown renderer', () => {
  test('renders headings, emphasis, links and lists without injecting markup', () => {
    const html = render('# Title\n\nSome **bold**, *italic* and [link](https://example.com).\n\n- one\n- two\n\n1. first\n2. second');
    expect(html).toContain('<h3>Title</h3>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
  });

  test('renders code fences, quotes, tables and nested lists', () => {
    const html = render('```js\nconst a = 1 < 2;\n```\n\n> quoted **text**\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- parent\n  - child');
    expect(html).toContain('<pre><code data-language="js">const a = 1 &lt; 2;</code></pre>');
    expect(html).toContain('<blockquote><p>quoted <strong>text</strong></p></blockquote>');
    expect(html).toContain('<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
    expect(html).toContain('<ul><li>parent<ul><li>child</li></ul></li></ul>');
  });

  test('never turns script or javascript URLs into executable links', () => {
    const html = render('[bad](javascript:alert(1)) <script>alert(1)</script> <u>under</u>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<u>under</u>');
    expect(isSafeMarkdownUrl('https://jira.example.com/browse/PROJ-1')).toBe(true);
    expect(isSafeMarkdownUrl('javascript:alert(1)')).toBe(false);
  });

  test('renders hard line breaks, images and rejects unsafe image URLs', () => {
    const html = render('line one  \nline two\n\n![safe](https://example.com/a.png) ![bad](javascript:alert(1))');
    expect(html).toContain('line one<br>line two');
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).not.toContain('src="javascript');
    expect(html).toContain('bad');
  });

  test('returns an empty fragment for blank input', () => {
    expect(render('   \n  ')).toBe('');
  });
});
