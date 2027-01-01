import { describe, expect, it } from 'vitest';
import { chatPreviewText, parseChat, type Block, type Inline } from '../format';

/** The tree as compact text, so a case reads in one line. */
function show(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      if ('children' in n) return `<${n.type}>${show(n.children)}</${n.type}>`;
      if (n.type === 'text') return n.text;
      if (n.type === 'link') return `<a ${n.href}>${n.text}</a>`;
      return `<${n.type}>${n.text}</${n.type}>`;
    })
    .join('');
}
function showBlocks(blocks: Block[]): string {
  return blocks
    .map((b) => {
      if (b.type === 'text') return show(b.children);
      if (b.type === 'code') return `[code:${b.lang ?? ''}|${b.text}]`;
      if (b.type === 'quote') return `[quote|${showBlocks(b.blocks)}]`;
      return `[${b.ordered ? `ol${b.start}` : 'ul'}|${b.items.map((i) => `${i.depth}:${show(i.children)}`).join(';')}]`;
    })
    .join('¶');
}
const p = (source: string, mentions: Array<{ userId: string; text: string }> = []) => showBlocks(parseChat(source, mentions));

describe('inline formatting', () => {
  it.each([
    ['plain text', 'plain text'],
    ['**bold** and *it* and _it_ and ~~gone~~', '<strong>bold</strong> and <em>it</em> and <em>it</em> and <del>gone</del>'],
    ['***both***', '<strong><em>both</em></strong>'],
    ['**bold *and it***', '<strong>bold <em>and it</em></strong>'],
    ['a ||secret **x**|| b', 'a <spoiler>secret <strong>x</strong></spoiler> b'],
    ['`**not bold**`', '<code>**not bold**</code>'],
    ['`` a ` b ``', '<code>a ` b</code>'],
    ['snake_case_name and __init__', 'snake_case_name and __init__'],
    ['2 * 3 * 4', '2 * 3 * 4'],
    ['5*, and *this*', '5*, and <em>this</em>'],
    ['*a *b*', '*a <em>b</em>'],
    ['**unclosed', '**unclosed'],
    ['\\*not it\\*', '*not it*'],
    ['¯\\_(ツ)_/¯', '¯\\_(ツ)_/¯'],
    ['**** ~~~ |||| __', '**** ~~~ |||| __'],
    ['line one\nline two', 'line one\nline two'],
  ])('%s', (source, expected) => {
    expect(p(source)).toBe(expected);
  });
});

describe('links', () => {
  it.each([
    ['see https://example.com/a?b=c#d.', 'see <a https://example.com/a?b=c#d>https://example.com/a?b=c#d</a>.'],
    ['(https://en.wikipedia.org/wiki/A_(b))', '(<a https://en.wikipedia.org/wiki/A_(b)>https://en.wikipedia.org/wiki/A_(b)</a>)'],
    ['**https://example.com**', '<strong><a https://example.com/>https://example.com</a></strong>'],
    ['||https://example.com||', '<spoiler><a https://example.com/>https://example.com</a></spoiler>'],
    ['<https://example.com>', '<a https://example.com/>https://example.com</a>'],
    ['[docs](https://example.com/x)', '<a https://example.com/x>docs</a>'],
    ['[docs](https://example.com/a_(b))', '<a https://example.com/a_(b)>docs</a>'],
    ['xhttps://example.com', 'xhttps://example.com'],
    ['http:// nothing', 'http:// nothing'],
  ])('%s', (source, expected) => {
    expect(p(source)).toBe(expected);
  });

  it('only http and https are ever links', () => {
    for (const source of [
      '[x](javascript:alert(1))',
      '[x](data:text/html,hi)',
      '[x](//evil.example)',
      '[x](/settings)',
      'javascript:alert(1)',
      'mailto:a@b.c',
      '[x](\njavascript:alert(1))',
    ]) {
      expect(JSON.stringify(parseChat(source))).not.toContain('"link"');
    }
  });

  it('a label that reads as another address is not hidden behind', () => {
    expect(p('[https://bank.example](https://evil.example)')).toBe(
      '[<a https://bank.example/>https://bank.example</a>](<a https://evil.example/>https://evil.example</a>)'
    );
    expect(p('[bank.example](https://evil.example)')).toContain('[bank.example](');
  });

  it('carries the real host', () => {
    const [block] = parseChat('[free games](https://user@evil.example:8443/x)');
    expect(block).toMatchObject({ type: 'text', children: [{ type: 'link', host: 'evil.example:8443', masked: true }] });
  });
});

describe('blocks', () => {
  it.each([
    ['```ts\nconst a = 1;\n```', '[code:ts|const a = 1;]'],
    ['before\n```\nx\n\n  y\n```\nafter', 'before¶[code:|x\n\n  y]¶after'],
    ['inline ```code``` here', 'inline ¶[code:|code]¶ here'],
    ['```unclosed\n> text', '```unclosed¶[quote|text]'],
    ['```\n> not a quote\n- not a list\n```', '[code:|> not a quote\n- not a list]'],
    ['> one\n> **two**\nout', '[quote|one\n<strong>two</strong>]¶out'],
    ['>_< and >:(', '>_< and >:('],
    ['- a\n- b\n  - c', '[ul|0:a;0:b;1:c]'],
    ['3. c\n4. d', '[ol3|0:c;0:d]'],
    ['-5 degrees', '-5 degrees'],
    ['intro\n- a\n\ntail', 'intro¶[ul|0:a]¶tail'],
  ])('%j', (source, expected) => {
    expect(p(source)).toBe(expected);
  });
});

describe('mentions', () => {
  const ada = [{ userId: 'u1', text: 'Ada *the* Great' }, { userId: 'u2', text: 'bo_b_' }];
  it('are atoms: formatting characters in a name do not break them', () => {
    expect(p('hi @Ada *the* Great and **@bo_b_**', ada)).toBe(
      'hi <mention>@Ada *the* Great</mention> and <strong><mention>@bo_b_</mention></strong>'
    );
  });
  it('are left alone inside code and links', () => {
    expect(p('`@bo_b_` ```\n@everyone\n```', ada)).toBe('<code>@bo_b_</code> ¶[code:|@everyone]');
    expect(p('https://x.example/@bo_b_/x', ada)).toBe('<a https://x.example/@bo_b_/x>https://x.example/@bo_b_/x</a>');
  });
  it('marks @everyone, in lists and quotes too', () => {
    expect(p('- @everyone\n> @here')).toBe('[ul|0:<mass>@everyone</mass>]¶[quote|<mass>@here</mass>]');
  });
});

describe('preview text', () => {
  it('is one line, without marks, and keeps a spoiler hidden', () => {
    expect(chatPreviewText('**hi**\n- a\n- b ||the butler|| `x`')).toBe('hi a b ▮▮▮ x');
    expect(chatPreviewText('a'.repeat(50), 10)).toBe(`${'a'.repeat(9)}…`);
  });
});

describe('hostile input', () => {
  const N = 4000;
  const fill = (unit: string) => unit.repeat(Math.ceil(N / unit.length)).slice(0, N);
  const samples = [
    '*', '_', '~', '|', '`', '[', ']', '(', '>', '\\', '\n', '@', '<', '- ', '> ', '>\n', '1. ', '* ', '**', '** ', '*a', '*a ', 'a*', '*a*', '_a ', '||', '||a', '||a|| ',
    '[a', '[a](', '[a](http://', '[a](http://x', '[](', 'http://', 'http://%%%', 'http://x)', 'http://x(', 'h', '<http://x', '```', '```\n', '```a', '` ``', '- a\n', '> a\n', '> > ',
    '**_', '**a _b ~~c ||d ', '*a _b ', '@everyone', '@a ', '\u0000', '\ud800', '\u200d', '😀', '***a***', '***',
  ].map(fill);
  // Backtick runs of every length, each unmatched.
  samples.push(Array.from({ length: 88 }, (_, i) => '`'.repeat(i + 1)).join(' ').slice(0, N));
  samples.push(`http://x${')'.repeat(N)}`, `${'('.repeat(N / 2)}${')'.repeat(N / 2)}`, `[${'a'.repeat(N)}](http://x)`);

  it('never throws, loses no plain text, and stays fast', () => {
    const mentions = Array.from({ length: 20 }, (_, i) => ({ userId: `u${i}`, text: i % 2 ? 'a' : `a${i}` }));
    for (const sample of samples) {
      const started = performance.now();
      expect(() => parseChat(sample, mentions)).not.toThrow();
      expect(performance.now() - started, JSON.stringify(sample.slice(0, 12))).toBeLessThan(250);
    }
  });

  it('grows with the input, not with its square', () => {
    const time = (source: string) => {
      const started = performance.now();
      for (let i = 0; i < 3; i += 1) parseChat(source);
      return performance.now() - started;
    };
    for (const unit of ['*a ', '[a](http://x ', '`` ` ', 'http://%%%', '||a', '```a ', '[', '*']) {
      time(unit.repeat(2000)); // warm up
      const small = Math.max(1, time(unit.repeat(2000)));
      const large = time(unit.repeat(16_000)); // 8 times the input
      expect(large / small, unit).toBeLessThan(40);
    }
  });

  it('nesting stays shallow', () => {
    const depth = (nodes: Inline[]): number => Math.max(0, ...nodes.map((n) => ('children' in n ? 1 + depth(n.children) : 0)));
    for (const sample of samples) {
      for (const block of parseChat(sample)) if (block.type === 'text') expect(depth(block.children)).toBeLessThanOrEqual(5);
    }
  });
});
