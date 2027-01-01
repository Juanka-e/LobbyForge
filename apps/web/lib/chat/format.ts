import { splitMentions, type StoredMention } from '@/lib/mentions';

/**
 * Chat formatting: a message's text as a small tree of plain objects, never
 * HTML. `app/lobby/chat/MessageContent.tsx` turns the tree into React
 * elements, so whatever someone types reaches the page as text.
 *
 * - blocks: fenced code, block quotes (`> `), bullet and numbered lists;
 * - inline: **bold**, *italic* / _italic_, ~~strike~~, ||spoiler||,
 *   `code`, bare http(s) URLs, [text](https://…), member mentions.
 *
 * The documents renderer (`lib/markdown`) is not reused: it follows
 * CommonMark for trusted files (headings, tables, images, character
 * references) and drops single line breaks, which a chat must keep.
 *
 * Two rules matter here, because anyone can post anything: it never throws,
 * and it takes linear time. Every scan either consumes what it read or is
 * answered from a table built in one pass; a delimiter is pushed and popped
 * once; nesting is at most one of each kind deep.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; host: string; text: string; masked: boolean }
  | { type: 'mention'; text: string; userId: string }
  | { type: 'mass'; text: string }
  | { type: 'strong' | 'em' | 'del' | 'spoiler'; children: Inline[] };

export interface ListItem {
  /** 0–2: how far the item is indented. */
  depth: number;
  children: Inline[];
}

export type Block =
  | { type: 'text'; children: Inline[] }
  | { type: 'code'; lang: string | null; text: string }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] };

export function parseChat(source: string, mentions: readonly StoredMention[] = []): Block[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n'), mentions, 0);
}

// ---------------------------------------------------------------------------
// Blocks

const FENCE = '```';
const MAX_QUOTE_DEPTH = 2;
/** `> text`; a bare `>` continues a quote. Without the space it is an emoticon (`>_<`). */
const QUOTE_LINE = /^>(?: |$)/;
const BULLET = /^( {0,8})[-*•] +(?=\S)/;
const NUMBER = /^( {0,8})(\d{1,3})[.)] +(?=\S)/;
const FENCE_LANG = /^([A-Za-z0-9+#._-]{1,20})[ \t]*\n/;

function parseBlocks(src: string, mentions: readonly StoredMention[], quoteDepth: number): Block[] {
  const blocks: Block[] = [];
  let text = '';
  /** Once no closing fence follows, none follows later either. */
  let fencesLeft = true;

  // Line breaks next to a block are the block's own edge, not blank lines.
  const flush = (beforeBlock: boolean) => {
    let out = text;
    text = '';
    if (beforeBlock && out.endsWith('\n')) out = out.slice(0, -1);
    if (blocks.length > 0 && out.startsWith('\n')) out = out.slice(1);
    if (out.trim()) blocks.push({ type: 'text', children: parseInline(out, mentions) });
  };

  let pos = 0;
  while (pos < src.length) {
    const atLineStart = pos === 0 || src[pos - 1] === '\n';
    let lineEnd = src.indexOf('\n', pos);
    if (lineEnd < 0) lineEnd = src.length;
    const line = src.slice(pos, lineEnd);

    if (atLineStart && quoteDepth < MAX_QUOTE_DEPTH && QUOTE_LINE.test(line) && line.trim() !== '>') {
      const inner: string[] = [];
      let at = pos;
      while (at < src.length) {
        let end = src.indexOf('\n', at);
        if (end < 0) end = src.length;
        const next = src.slice(at, end);
        if (!QUOTE_LINE.test(next)) break;
        inner.push(next.replace(QUOTE_LINE, ''));
        at = end + 1;
      }
      flush(true);
      blocks.push({ type: 'quote', blocks: parseBlocks(inner.join('\n'), mentions, quoteDepth + 1) });
      pos = Math.min(at, src.length);
      continue;
    }

    if (atLineStart) {
      const ordered = NUMBER.test(line);
      if (ordered || BULLET.test(line)) {
        const marker = ordered ? NUMBER : BULLET;
        const start = ordered ? Number(NUMBER.exec(line)![2]) : 1;
        const items: ListItem[] = [];
        let at = pos;
        while (at < src.length) {
          let end = src.indexOf('\n', at);
          if (end < 0) end = src.length;
          const next = src.slice(at, end);
          const match = marker.exec(next);
          if (!match) break;
          items.push({
            depth: Math.min(2, Math.floor(match[1]!.length / 2)),
            children: parseInline(next.slice(match[0].length), mentions),
          });
          at = end + 1;
        }
        flush(true);
        blocks.push({ type: 'list', ordered, start, items });
        pos = Math.min(at, src.length);
        continue;
      }
    }

    const fenceAt = fencesLeft ? line.indexOf(FENCE) : -1;
    if (fenceAt >= 0) {
      const open = pos + fenceAt;
      const close = src.indexOf(FENCE, open + FENCE.length);
      if (close < 0) {
        fencesLeft = false;
      } else {
        let body = src.slice(open + FENCE.length, close);
        const lang = FENCE_LANG.exec(body);
        if (lang) body = body.slice(lang[0].length);
        else if (body.startsWith('\n')) body = body.slice(1);
        if (body.endsWith('\n')) body = body.slice(0, -1);
        if (body.trim()) {
          text += src.slice(pos, open);
          flush(true);
          blocks.push({ type: 'code', lang: lang ? lang[1]!.toLowerCase() : null, text: body });
        } else {
          text += src.slice(pos, close + FENCE.length);
        }
        pos = close + FENCE.length;
        continue;
      }
    }

    text += line;
    if (lineEnd < src.length) text += '\n';
    pos = lineEnd + 1;
  }
  flush(false);
  return blocks;
}

// ---------------------------------------------------------------------------
// Inline

type Wrap = 'strong' | 'em_' | 'em*' | 'del' | 'spoiler';
type Mark = {
  kind: 'mark';
  wrap: Wrap;
  text: string;
  open: boolean;
  close: boolean;
  /** The `**` of a `***` run: the `*` after it belongs to the same run. */
  triple?: boolean;
};
type Token = { kind: 'node'; node: Inline } | Mark;

const WORD = /[\p{L}\p{N}_]/u;
const SPACE = /\s/;
const PUNCT = /[\p{P}\p{S}]/u;
const ESCAPABLE = new Set('`*_~|[]<>-');
const URL_START = /https?:\/\//iy;
const SHRUG = '¯\\_(ツ)_/¯';
const MAX_LABEL = 300;

function isWord(char: string | undefined): boolean {
  return char !== undefined && WORD.test(char);
}

/** Can a run of marks between these two characters start / end an emphasis? (CommonMark's flanking rule.) */
function flanks(before: string | undefined, after: string | undefined): { opens: boolean; closes: boolean } {
  const spaceBefore = before === undefined || SPACE.test(before);
  const spaceAfter = after === undefined || SPACE.test(after);
  const punctBefore = before !== undefined && PUNCT.test(before);
  const punctAfter = after !== undefined && PUNCT.test(after);
  return {
    opens: !spaceAfter && (!punctAfter || spaceBefore || punctBefore),
    closes: !spaceBefore && (!punctBefore || spaceAfter || punctAfter),
  };
}

function runLength(src: string, at: number): number {
  const char = src[at];
  let end = at + 1;
  while (end < src.length && src[end] === char) end += 1;
  return end - at;
}

/** For each run of backticks: where the next run of the same length starts. */
function backtickClosers(src: string): Map<number, number> {
  const closers = new Map<number, number>();
  const lastOfLength = new Map<number, number>();
  const runs: Array<[number, number]> = [];
  for (let i = src.indexOf('`'); i >= 0; i = src.indexOf('`', i)) {
    const length = runLength(src, i);
    runs.push([i, length]);
    i += length;
  }
  for (let r = runs.length - 1; r >= 0; r -= 1) {
    const [at, length] = runs[r]!;
    const next = lastOfLength.get(length);
    if (next !== undefined) closers.set(at, next);
    lastOfLength.set(length, at);
  }
  return closers;
}

interface FoundUrl {
  /** Where the scan stopped, a valid address or not — never read twice. */
  end: number;
  href: string | null;
  host: string;
}

/** An http(s) URL starting exactly at `at`, without the punctuation that follows it in a sentence. */
function urlAt(src: string, at: number, stop?: string): FoundUrl | null {
  URL_START.lastIndex = at;
  const scheme = URL_START.exec(src);
  if (!scheme) return null;
  let end = at + scheme[0].length;
  let round = 0;
  let square = 0;
  while (end < src.length) {
    const char = src[end]!;
    if (SPACE.test(char) || char === '<' || char === '>' || char === '`' || char === '"') break;
    if (char === '|' && src[end + 1] === '|') break;
    if (stop === ')' && char === ')' && round === 0) break;
    // `[https://a.example](…`: the bracket belongs to the sentence.
    if (char === ']' && square === 0) break;
    if (char === '(') round += 1;
    else if (char === ')') round -= 1;
    else if (char === '[') square += 1;
    else if (char === ']') square -= 1;
    end += 1;
  }
  if (!stop) {
    for (; end > at; end -= 1) {
      const char = src[end - 1]!;
      if (char === ')' && round < 0) round += 1;
      else if (!'.,;:!?\'*_~|…'.includes(char)) break;
    }
  }
  try {
    const url = new URL(src.slice(at, end));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { end, href: null, host: '' };
    return { end, href: url.href, host: url.host };
  } catch {
    return { end, href: null, host: '' };
  }
}

/** A label that reads as an address would hide where the link goes: it is not masked. */
function looksLikeAddress(label: string): boolean {
  return /:\/\/|^\s*www\.|^\s*[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+([/?#:]|\s*$)/iu.test(label);
}

/** `[text](https://…)` at `at`. The label stops at the next `[`, so a row of them stays linear. */
function maskedLinkAt(src: string, at: number): { end: number; node: Inline } | null {
  let close = at + 1;
  const limit = Math.min(src.length, at + 1 + MAX_LABEL);
  while (close < limit && src[close] !== ']' && src[close] !== '[' && src[close] !== '\n') close += 1;
  if (src[close] !== ']' || src[close + 1] !== '(') return null;
  const label = src.slice(at + 1, close).trim();
  if (!label || looksLikeAddress(label)) return null;
  const url = urlAt(src, close + 2, ')');
  if (!url?.href || src[url.end] !== ')') return null;
  return { end: url.end + 1, node: { type: 'link', href: url.href, host: url.host, text: label, masked: true } };
}

function parseInline(src: string, mentions: readonly StoredMention[]): Inline[] {
  const tokens = tokenize(src, mentions);
  matchMarks(tokens);
  return buildTree(tokens);
}

function tokenize(src: string, mentions: readonly StoredMention[]): Token[] {
  const tokens: Token[] = [];
  const closers = backtickClosers(src);

  // Mentions, by where they start.
  const named = new Map<number, Inline & { text: string }>();
  let offset = 0;
  for (const segment of splitMentions(src, mentions)) {
    if (segment.kind === 'mention') named.set(offset, { type: 'mention', text: segment.text, userId: segment.userId });
    else if (segment.kind === 'mass') named.set(offset, { type: 'mass', text: segment.text });
    offset += segment.text.length;
  }

  let plain = '';
  const node = (value: Inline) => {
    if (plain) tokens.push({ kind: 'node', node: { type: 'text', text: plain } });
    plain = '';
    tokens.push({ kind: 'node', node: value });
  };
  const mark = (wrap: Wrap, text: string, can: { opens: boolean; closes: boolean }, triple = false) => {
    if (plain) tokens.push({ kind: 'node', node: { type: 'text', text: plain } });
    plain = '';
    tokens.push({ kind: 'mark', wrap, text, open: can.opens, close: can.closes, ...(triple ? { triple } : {}) });
  };

  let i = 0;
  while (i < src.length) {
    const char = src[i]!;

    if (char === '@') {
      const hit = named.get(i);
      if (hit) {
        node(hit);
        i += hit.text.length;
        continue;
      }
    } else if (char === '`') {
      const length = runLength(src, i);
      const close = closers.get(i);
      if (close !== undefined) {
        const code = src.slice(i + length, close);
        // One space of padding lets code start or end with a backtick.
        node({ type: 'code', text: /^ .*\S.* $/s.test(code) && code.length < 4096 ? code.slice(1, -1) : code });
        i = close + length;
      } else {
        plain += src.slice(i, i + length);
        i += length;
      }
      continue;
    } else if (char === '¯' && src.startsWith(SHRUG, i)) {
      plain += SHRUG;
      i += SHRUG.length;
      continue;
    } else if (char === '\\' && i + 1 < src.length && ESCAPABLE.has(src[i + 1]!)) {
      plain += src[i + 1]!;
      i += 2;
      continue;
    } else if (char === '<') {
      const url = urlAt(src, i + 1);
      if (url?.href && src[url.end] === '>') {
        node({ type: 'link', href: url.href, host: url.host, text: src.slice(i + 1, url.end), masked: false });
        i = url.end + 1;
        continue;
      }
    } else if (char === '[') {
      const link = maskedLinkAt(src, i);
      if (link) {
        node(link.node);
        i = link.end;
        continue;
      }
    } else if ((char === 'h' || char === 'H') && !isWord(src[i - 1])) {
      const url = urlAt(src, i);
      if (url) {
        if (url.href) node({ type: 'link', href: url.href, host: url.host, text: src.slice(i, url.end), masked: false });
        else plain += src.slice(i, url.end);
        i = url.end;
        continue;
      }
    } else if (char === '*' || char === '_' || char === '~' || char === '|') {
      const length = runLength(src, i);
      const text = src.slice(i, i + length);
      const before = src[i - 1];
      const after = src[i + length];
      const can = flanks(before, after);
      if (char === '*' && length <= 3) {
        // `***`: bold and italic at once; the matcher turns a closing run round.
        if (length === 1) mark('em*', '*', can);
        else if (length === 2) mark('strong', '**', can);
        else {
          mark('strong', '**', can, true);
          mark('em*', '*', can);
        }
      } else if (char === '_' && length === 1) {
        // Not inside a word: snake_case_names stay as they are.
        mark('em_', '_', { opens: can.opens && !isWord(before), closes: can.closes && !isWord(after) });
      } else if (char === '~' && length === 2) {
        mark('del', '~~', can);
      } else if (char === '|' && length === 2) {
        mark('spoiler', '||', { opens: true, closes: true });
      } else {
        plain += text;
      }
      i += length;
      continue;
    }
    plain += char;
    i += 1;
  }
  if (plain) tokens.push({ kind: 'node', node: { type: 'text', text: plain } });
  return tokens;
}

/**
 * Pair the marks. `open`/`close` say what a mark may do on the way in and
 * what it turned out to be on the way out. At most one of each kind is open
 * at a time (a second opener replaces the first, which stays text), so the
 * tree is never deeper than the number of kinds.
 */
function matchMarks(tokens: Token[]): void {
  const stack: number[] = [];
  const openAt = new Map<Wrap, number>();
  for (let i = 0; i < tokens.length; i += 1) {
    let token = tokens[i]!;
    if (token.kind !== 'mark') continue;
    // `***both***`: what opened last closes first.
    if (token.triple && token.close && (openAt.get('em*') ?? -1) > (openAt.get('strong') ?? -1)) {
      tokens[i] = tokens[i + 1]!;
      tokens[i + 1] = { ...token, triple: false };
      token = tokens[i] as Mark;
    }
    const mayOpen = token.open;
    const mayClose = token.close;
    token.open = false;
    token.close = false;
    const opener = openAt.get(token.wrap);
    // `||||`-like emptiness: an opener right before its closer wraps nothing.
    if (mayClose && opener !== undefined && opener < i - 1) {
      for (;;) {
        const top = stack.pop()!;
        const popped = tokens[top] as Mark;
        if (openAt.get(popped.wrap) === top) openAt.delete(popped.wrap);
        if (top === opener) break;
      }
      (tokens[opener] as Mark).open = true;
      token.close = true;
    } else if (mayOpen) {
      openAt.set(token.wrap, i);
      stack.push(i);
    }
  }
}

const WRAP_TYPE: Record<Wrap, 'strong' | 'em' | 'del' | 'spoiler'> = {
  strong: 'strong',
  'em*': 'em',
  em_: 'em',
  del: 'del',
  spoiler: 'spoiler',
};

function pushInline(into: Inline[], node: Inline): void {
  const last = into[into.length - 1];
  // Unmatched marks fall back to text: join them with their neighbours.
  if (node.type === 'text' && last?.type === 'text') last.text += node.text;
  else into.push(node);
}

function buildTree(tokens: Token[]): Inline[] {
  const root: Inline[] = [];
  const levels: Inline[][] = [root];
  for (const token of tokens) {
    const here = levels[levels.length - 1]!;
    if (token.kind === 'node') {
      pushInline(here, token.node);
    } else if (token.open) {
      const children: Inline[] = [];
      here.push({ type: WRAP_TYPE[token.wrap], children });
      levels.push(children);
    } else if (token.close && levels.length > 1) {
      levels.pop();
    } else {
      pushInline(here, { type: 'text', text: token.text });
    }
  }
  return root;
}

// ---------------------------------------------------------------------------
// Plain text

/** Text without its marks. A spoiler is blanked unless `reveal`. */
export function inlineText(nodes: readonly Inline[], reveal = false): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'spoiler' && !reveal) out += '▮▮▮';
    else if ('children' in node) out += inlineText(node.children, reveal);
    else out += node.text;
  }
  return out;
}

function blockText(blocks: readonly Block[]): string {
  return blocks
    .map((block) => {
      if (block.type === 'code') return block.text;
      if (block.type === 'quote') return blockText(block.blocks);
      if (block.type === 'list') return block.items.map((item) => inlineText(item.children)).join(' ');
      return inlineText(block.children);
    })
    .join(' ');
}

/** One line of plain text for a reply preview or a notification. A spoiler stays hidden. */
export function chatPreviewText(source: string, maxLength = 200): string {
  const text = blockText(parseChat(source)).replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}
