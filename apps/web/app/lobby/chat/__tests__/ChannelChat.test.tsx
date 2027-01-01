// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { interactionStore } from '@/lib/bots/interaction-store';
import { __resetComposerLinkForTests } from '@/lib/chat/composer-link';
import { __resetDraftsForTests } from '@/lib/chat/drafts';
import { LobbyComposer } from '../../LobbyComposer';
import { LobbyLiveRoster, type JumpTarget } from '../../LobbyLiveRoster';

/**
 * The transcript and its composer together, against a stubbed API: blocks,
 * replies, reactions, editing, sending, images, unread, going to a message.
 */

const subscribers = new Map<string, (envelope: unknown) => void>();
const onLive = new Map<string, () => void>();
vi.mock('@/lib/realtime-client', () => ({
  getRealtimeClient: () => ({
    subscribe: (topic: string, handler: (envelope: unknown) => void, options?: { onLive?: () => void }) => {
      if (options?.onLive) onLive.set(topic, options.onLive);
      else subscribers.set(topic, handler);
      return () => {
        if (!options?.onLive) subscribers.delete(topic);
      };
    },
  }),
}));

const ME = 'u1';
const BASE = '/api/servers/srv-1/channels/ch-1';
const TOPIC = 'chat:srv-1:ch-1';

type Answer = { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>;
interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
}
let calls: Call[] = [];
let routes: Array<[method: string, match: (url: string) => boolean, answer: (call: Call) => Answer]> = [];
let history: unknown[] = [];

function on(method: string, match: string | ((url: string) => boolean), answer: (call: Call) => Answer) {
  routes.unshift([method, typeof match === 'string' ? (url) => url === match : match, answer]);
}
const sentTo = (method: string, part: string) => calls.filter((call) => call.method === method && call.url.includes(part));

const time = (minute: number) => new Date(Date.UTC(2026, 9, 10, 10, minute)).toISOString();
function msg(id: string, minute: number, content: string, extra: Record<string, unknown> = {}) {
  return { id, userId: 'u2', content, createdAt: time(minute), metadata: {}, blocked: false, ...extra };
}

/** XMLHttpRequest for uploads: each waits until `finish`. */
const uploads: Array<{ url: string; headers: Record<string, string>; finish: (status: number, body: unknown) => void; aborted: boolean }> = [];
class FakeXhr {
  upload: { onprogress?: (event: unknown) => void } = {};
  status = 0;
  responseText = '';
  withCredentials = false;
  onload?: () => void;
  onerror?: () => void;
  private entry = { url: '', headers: {} as Record<string, string>, finish: (_s: number, _b: unknown) => {}, aborted: false };
  open(_method: string, url: string) {
    this.entry.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.entry.headers[name] = value;
  }
  send() {
    this.entry.finish = (status, body) => {
      this.status = status;
      this.responseText = JSON.stringify(body);
      this.onload?.();
    };
    uploads.push(this.entry);
  }
  abort() {
    this.entry.aborted = true;
  }
}

beforeEach(() => {
  subscribers.clear();
  interactionStore.reset();
  __resetDraftsForTests();
  __resetComposerLinkForTests();
  window.localStorage.clear();
  calls = [];
  uploads.length = 0;
  history = [msg('m2', 1, 'second'), msg('m1', 0, 'first')];
  routes = [
    ['GET', (url) => url.startsWith(`${BASE}/messages?`), () => ({ body: { messages: history } })],
    ['GET', (url) => url.endsWith('/unread'), () => ({ body: { channels: [] } })],
    ['GET', (url) => url.endsWith('/typing'), () => ({ body: { typers: [] } })],
    ['POST', () => true, () => ({ body: { ok: true } })],
  ];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? 'GET',
        url: String(input),
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      };
      calls.push(call);
      const route = routes.find(([method, match]) => method === call.method && match(call.url));
      const { status = 200, body = {} } = route ? await route[2](call) : { status: 404 };
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    })
  );
  if (!URL.createObjectURL) URL.createObjectURL = () => 'blob:x';
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
});
afterEach(() => vi.unstubAllGlobals());

const jumpHandled = vi.fn();
function ui(jumpTo: JumpTarget | null = null, channelId = 'ch-1') {
  return (
    <I18nProvider {...providerPropsFor('en')}>
      <main>
        <LobbyLiveRoster
          key={`r-${channelId}`}
          jumpTo={jumpTo}
          onJumpHandled={jumpHandled}
          data={{
            serverId: 'srv-1',
            channelId,
            channelName: 'general',
            currentUserId: ME,
            initialMessages: [],
            knownNames: { u1: 'Owner', u2: 'Ada', u3: 'Bo' },
            canManageMessages: false,
          }}
        />
        <LobbyComposer channelName="general" serverId="srv-1" channelId={channelId} live members={[]} />
      </main>
    </I18nProvider>
  );
}
async function open(jumpTo: JumpTarget | null = null) {
  const view = render(ui(jumpTo));
  await waitFor(() => expect(sentTo('GET', '/messages?').length).toBeGreaterThan(0));
  await screen.findByRole('log');
  await act(async () => {});
  return view;
}
const row = (id: string) => document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!;
const field = () => screen.getByRole<HTMLTextAreaElement>('combobox');
const emit = (envelope: unknown) => act(async () => subscribers.get(TOPIC)!(envelope));

describe('the list', () => {
  it('reads top to bottom and gives a block one header', async () => {
    history = [msg('m4', 3, 'other', { userId: 'u3' }), msg('m3', 2, 'third'), msg('m2', 1, 'second'), msg('m1', 0, 'first')];
    await open();
    expect([...document.querySelectorAll('[data-message-id]')].map((el) => el.getAttribute('data-message-id'))).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(row('m1')).toHaveAttribute('data-group-start', 'true');
    expect(row('m2')).not.toHaveAttribute('data-group-start');
    expect(screen.getAllByTestId('chat-author').map((el) => el.textContent)).toEqual(['Ada', 'Bo']);
  });

  it('is one Tab stop; the arrows go from message to message and Escape to the composer', async () => {
    await open();
    expect(row('m2').tabIndex).toBe(0);
    expect(row('m1').tabIndex).toBe(-1);
    act(() => row('m2').focus());
    fireEvent.keyDown(row('m2'), { key: 'ArrowUp' });
    expect(row('m1')).toHaveFocus();
    expect(row('m1').tabIndex).toBe(0);
    fireEvent.keyDown(row('m1'), { key: 'Escape' });
    expect(field()).toHaveFocus();
  });

  it('puts the divider above the first unread message, then marks the channel read', async () => {
    on('GET', (url) => url.endsWith('/unread'), () => ({ body: { channels: [{ channelId: 'ch-1', unread: 1, mentions: 0 }] } }));
    await open();
    await waitFor(() => expect(document.querySelector('[data-new-divider]')).not.toBeNull());
    expect(document.querySelector('[data-new-divider]')!.nextElementSibling).toBe(row('m2'));
    await waitFor(() => expect(sentTo('POST', '/read')).toHaveLength(1));
    const order = calls.map((call) => call.url);
    expect(order.findIndex((url) => url.endsWith('/unread'))).toBeLessThan(order.findIndex((url) => url.endsWith('/read')));
  });

  it('counts what arrives below the reader instead of moving them, and the pill goes there', async () => {
    await open();
    const scroller = screen.getByRole('log');
    scroller.scrollTop = -500;
    fireEvent.scroll(scroller);
    await emit({ type: 'message', message: msg('m3', 3, 'new one') });
    await emit({ type: 'message', message: msg('m4', 4, 'new two') });
    expect(scroller.scrollTop).toBe(-500);
    const pill = screen.getByRole('button', { name: '2 new messages' });
    expect(document.querySelector('[data-new-divider]')!.nextElementSibling).toBe(row('m3'));
    fireEvent.click(pill);
    expect(scroller.scrollTop).toBe(0);
    expect(screen.queryByTestId('chat-jump-latest')).toBeNull();
  });

  it('reads a new message out in one line', async () => {
    await open();
    await emit({ type: 'message', message: msg('m3', 3, '**hey** ||secret||') });
    const announcer = document.querySelector('[data-chat-announcer]')!;
    expect(announcer).toHaveTextContent('Ada: hey');
    expect(announcer.textContent).not.toContain('secret');
  });
});

describe('going to a message', () => {
  const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => msg(`p${from + i}`, -(from + i), `old ${from + i}`));

  // The parent forgets it then: the chat is mounted again each time its
  // channel is opened, and would jump to an old search result every time.
  it('reports a jump as handled, once the history is in', async () => {
    jumpHandled.mockClear();
    let finish!: (answer: { body: unknown }) => void;
    on('GET', (url) => url.startsWith(`${BASE}/messages?`), () => new Promise((resolve) => (finish = resolve)));
    render(ui({ messageId: 'm1', createdAt: time(0), nonce: 1 }));
    await act(async () => {});
    expect(jumpHandled).not.toHaveBeenCalled();
    await act(async () => finish({ body: { messages: history } }));
    expect(jumpHandled).toHaveBeenCalledTimes(1);
  });

  it('lights a loaded one', async () => {
    await open({ messageId: 'm1', createdAt: time(0), nonce: 1 });
    await waitFor(() => expect(row('m1').className).toContain('bg-primary/15'));
    expect(sentTo('GET', 'before=')).toHaveLength(0);
  });

  it('pages back in hundreds until it is there', async () => {
    history = page(1, 50);
    let older = 51;
    on('GET', (url) => url.includes('before='), () => {
      const body = { messages: page(older, 100) };
      older += 100;
      return { body };
    });
    await open({ messageId: 'p200', createdAt: time(-200), nonce: 1 });
    await waitFor(() => expect(row('p200')?.className).toContain('bg-primary/15'));
    expect(sentTo('GET', 'before=').map((call) => call.url)).toEqual([expect.stringContaining('limit=100'), expect.stringContaining('limit=100')]);
  });

  it('stops once it is past the date and says so', async () => {
    history = page(1, 50);
    on('GET', (url) => url.includes('before='), () => ({ body: { messages: page(51, 100) } }));
    await open({ messageId: 'gone', createdAt: time(-60), nonce: 1 });
    expect(await screen.findByText("That message couldn't be found.")).toBeInTheDocument();
    expect(sentTo('GET', 'before=')).toHaveLength(1);
  });

  it('looks at most five pages back for a reply', async () => {
    history = [msg('r', 5, 'answer', { replyToId: 'far', replyTo: { id: 'far', userId: 'u3', authorName: 'Bo', content: 'long ago' } }), ...page(1, 49)];
    let older = 51;
    on('GET', (url) => url.includes('before='), () => {
      const body = { messages: page(older, 100) };
      older += 100;
      return { body };
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Go to the message from Bo: long ago' }));
    expect(await screen.findByText("That message couldn't be found.")).toBeInTheDocument();
    expect(sentTo('GET', 'before=')).toHaveLength(5);
  });
});

describe('replies', () => {
  function reply(id: string) {
    fireEvent.pointerEnter(row(id), { pointerType: 'mouse' });
    fireEvent.click(within(row(id)).getByRole('button', { name: 'Reply' }));
  }

  it('shows what is answered, and what became of it', async () => {
    history = [
      msg('r3', 5, 'c', { replyToId: 'b', replyTo: { id: 'b', userId: null, authorName: null, content: '', blocked: true } }),
      msg('r2', 4, 'b', { replyToId: 'd', replyTo: { id: 'd', userId: null, authorName: null, content: '', deleted: true } }),
      msg('r1', 3, 'a', { replyToId: 'm1', replyTo: { id: 'm1', userId: 'u2', authorName: 'Ada', content: 'first' } }),
      msg('m1', 0, 'first'),
    ];
    await open();
    expect(within(row('r1')).getByRole('button', { name: 'Go to the message from Ada: first' })).toBeInTheDocument();
    expect(row('r2')).toHaveTextContent('The original message was deleted');
    expect(row('r3')).toHaveTextContent('Message from someone you blocked');
    await emit({ type: 'message_delete', id: 'm1' });
    expect(row('r1')).toHaveTextContent('The original message was deleted');
  });

  it('names the target above the composer, sends it along, and Escape drops it', async () => {
    const user = userEvent.setup();
    on('POST', `${BASE}/messages`, (call) => ({ status: 201, body: { message: msg('m9', 9, String(call.body!.content), { userId: ME, replyToId: call.body!.replyToId }) } }));
    await open();
    reply('m1');
    expect(document.querySelector('[data-replying-to]')).toHaveTextContent('Replying to Ada');
    expect(field()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(document.querySelector('[data-replying-to]')).toBeNull();

    reply('m1');
    await user.keyboard('yes{Enter}');
    await waitFor(() => expect(row('m9')).not.toBeNull());
    expect(sentTo('POST', '/messages')[0]!.body).toEqual({ content: 'yes', replyToId: 'm1' });
    expect(document.querySelector('[data-replying-to]')).toBeNull();
  });
});

describe('reactions', () => {
  const chip = (id: string) => within(row(id)).queryByRole('button', { name: /reaction/, pressed: undefined });

  it('shows my reaction at once and takes the server’s answer', async () => {
    let finish!: (answer: { body: unknown }) => void;
    history = [msg('m1', 0, 'first', { reactions: [{ emoji: '👍', count: 1, me: false }] })];
    on('PUT', (url) => url.includes('/reactions/'), () => new Promise((resolve) => (finish = resolve)));
    await open();
    const button = within(row('m1')).getByRole('button', { name: '👍, 1 reaction' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect(within(row('m1')).getByRole('button', { name: '👍, 2 reactions' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => finish({ body: { reactions: [{ emoji: '👍', count: 3, me: true }] } }));
    expect(within(row('m1')).getByRole('button', { name: '👍, 3 reactions' })).toHaveAttribute('aria-pressed', 'true');
    expect(sentTo('PUT', `/m1/reactions/${encodeURIComponent('👍')}`)).toHaveLength(1);
  });

  it('takes a refused one back and says why', async () => {
    history = [msg('m1', 0, 'first', { reactions: [{ emoji: '👍', count: 1, me: false }] })];
    on('PUT', (url) => url.includes('/reactions/'), () => ({ status: 409, body: { code: 'too_many_reactions' } }));
    await open();
    fireEvent.click(within(row('m1')).getByRole('button', { name: '👍, 1 reaction' }));
    expect(await within(row('m1')).findByRole('alert')).toHaveTextContent('as many different reactions');
    expect(within(row('m1')).getByRole('button', { name: '👍, 1 reaction' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('follows other people live and keeps my own state', async () => {
    history = [msg('m1', 0, 'first', { reactions: [{ emoji: '👍', count: 1, me: true }] })];
    await open();
    await emit({ type: 'reaction_update', message: { id: 'm1' }, reactions: [{ emoji: '👍', count: 2 }, { emoji: '🎉', count: 1 }], actorId: 'u2' });
    expect(within(row('m1')).getByRole('button', { name: '👍, 2 reactions' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(row('m1')).getByRole('button', { name: '🎉, 1 reaction' })).toHaveAttribute('aria-pressed', 'false');
    await emit({ type: 'reaction_update', message: { id: 'm1' }, reactions: [], actorId: 'u2' });
    expect(chip('m1')).toBeNull();
  });

  it('keeps the newest tally: over an older event, and over a history that was on its way', async () => {
    let finish!: (answer: { body: unknown }) => void;
    const tally = (count: number, at: string) =>
      emit({ type: 'reaction_update', message: { id: 'm1' }, reactions: [{ emoji: '👍', count }], actorId: 'u2', at });
    history = [msg('m1', 0, 'first', { reactions: [{ emoji: '👍', count: 1, me: false }] })];
    await open();
    await tally(5, time(10));
    await tally(4, time(9));
    expect(within(row('m1')).getByRole('button', { name: '👍, 5 reactions' })).toBeInTheDocument();

    // The channel is read again (a reconnect); a reaction comes in before the answer does.
    on('GET', (url) => url.startsWith(`${BASE}/messages?`), () => new Promise((resolve) => (finish = resolve)));
    await act(async () => onLive.get(TOPIC)!());
    await tally(6, time(11));
    await act(async () => finish({ body: { messages: history } }));
    expect(within(row('m1')).getByRole('button', { name: '👍, 6 reactions' })).toBeInTheDocument();
  });

  it('names who reacted on focus', async () => {
    history = [msg('m1', 0, 'first', { reactions: [{ emoji: '👍', count: 3, me: false }] })];
    on('GET', (url) => url.includes('/reactions/'), () => ({ body: { users: [{ id: 'u2', displayName: 'Ada' }, { id: 'u3', displayName: 'Bo' }] } }));
    await open();
    act(() => within(row('m1')).getByRole('button', { name: '👍, 3 reactions' }).focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Ada, Bo and 1 other');
  });
});

describe('the composer', () => {
  it('sends on Enter, adds a line on Shift+Enter, and is free at once', async () => {
    const user = userEvent.setup();
    let finish!: (answer: { status: number; body: unknown }) => void;
    on('POST', `${BASE}/messages`, () => new Promise((resolve) => (finish = resolve)));
    await open();
    await user.type(field(), 'one{Shift>}{Enter}{/Shift}two{Enter}');
    expect(field()).toHaveValue('');
    await waitFor(() => expect(sentTo('POST', '/messages')).toHaveLength(1));
    expect(sentTo('POST', '/messages')[0]!.body).toEqual({ content: 'one\ntwo' });
    await act(async () => finish({ status: 201, body: { message: msg('m9', 9, 'one\ntwo', { userId: ME }) } }));
    expect(row('m9')).toHaveTextContent('one two');
  });

  it('does not send while an input method composes', async () => {
    await open();
    fireEvent.change(field(), { target: { value: 'にほ' } });
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(field()).toHaveValue('にほ');
    expect(sentTo('POST', '/messages')).toHaveLength(0);
  });

  it('adds a line on Enter where there is no Shift to hold', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    await open();
    fireEvent.change(field(), { target: { value: 'hi' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(sentTo('POST', '/messages')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(sentTo('POST', '/messages')).toHaveLength(1));
  });

  it('puts a refused message back above what was typed since', async () => {
    const user = userEvent.setup();
    let finish!: (answer: { status: number; body: unknown }) => void;
    on('POST', `${BASE}/messages`, () => new Promise((resolve) => (finish = resolve)));
    await open();
    await user.type(field(), 'lost?{Enter}next');
    await act(async () => finish({ status: 429, body: {} }));
    expect(field()).toHaveValue('lost?\nnext');
    expect(screen.getByRole('alert')).toHaveTextContent('too fast');
  });

  it('counts down near the limit and does not send past it', async () => {
    await open();
    fireEvent.change(field(), { target: { value: 'a'.repeat(3990) } });
    expect(document.querySelector('[data-character-count]')).toHaveTextContent('10 characters left');
    fireEvent.change(field(), { target: { value: 'a'.repeat(4001) } });
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(screen.getByRole('alert')).toHaveTextContent('up to 4000 characters');
    expect(sentTo('POST', '/messages')).toHaveLength(0);
  });

  it('edits my last message with Arrow-Up, in the same kind of field', async () => {
    const user = userEvent.setup();
    history = [msg('m3', 2, 'theirs'), msg('m2', 1, 'mine', { userId: ME }), msg('m1', 0, 'older', { userId: ME })];
    on('PATCH', `${BASE}/messages/m2`, () => ({ body: {} }));
    await open();
    await user.click(field());
    await user.keyboard('{ArrowUp}');
    const editor = within(row('m2')).getByRole('textbox', { name: 'Edit message' });
    expect(editor).toHaveFocus();
    await user.keyboard('!{Enter}');
    await waitFor(() => expect(row('m2')).toHaveTextContent('mine!'));
    expect(sentTo('PATCH', '/m2')[0]!.body).toEqual({ content: 'mine!' });
    expect(row('m2')).toHaveTextContent('(edited)');
    expect(field()).toHaveFocus();
  });

  it('gives a refused message back to the composer on screen after a visit elsewhere', async () => {
    let finish!: (answer: { status: number; body: unknown }) => void;
    on('POST', `${BASE}/messages`, () => new Promise((resolve) => (finish = resolve)));
    const { rerender } = await open();
    fireEvent.change(field(), { target: { value: 'slow one' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await act(async () => {});
    rerender(ui(null, 'ch-2'));
    rerender(ui());
    expect(field()).toHaveValue('');
    await act(async () => finish({ status: 500, body: {} }));
    expect(field()).toHaveValue('slow one');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    // And it survives the next visit too.
    rerender(ui(null, 'ch-2'));
    expect(field()).toHaveValue('');
    rerender(ui());
    expect(field()).toHaveValue('slow one');
    await act(async () => {});
  });

  it('keeps a draft per channel', async () => {
    const { rerender } = await open();
    fireEvent.change(field(), { target: { value: 'for general' } });
    rerender(ui(null, 'ch-2'));
    expect(field()).toHaveValue('');
    rerender(ui());
    expect(field()).toHaveValue('for general');
    await act(async () => {});
  });
});

describe('images', () => {
  const png = (name = 'a.png', type = 'image/png') => new File([new Uint8Array([1, 2, 3])], name, { type });
  const attachment = { id: 'att-1', filename: 'a.png', mimeType: 'image/png', sizeBytes: 3, width: 800, height: 600, url: '/api/files/att-1' };

  it('uploads a picked image, waits for it, and posts it without text', async () => {
    on('POST', `${BASE}/messages`, () => ({ status: 201, body: { message: msg('m9', 9, '', { userId: ME, attachments: [attachment] }) } }));
    await open();
    fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [png('ağaç.png')] } });
    expect(await screen.findByRole('progressbar', { name: 'Uploading ağaç.png' })).toBeInTheDocument();
    expect(uploads[0]!.url).toBe(`${BASE}/attachments`);
    expect(uploads[0]!.headers).toMatchObject({ 'Content-Type': 'image/png', 'X-Filename': encodeURIComponent('ağaç.png') });
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    await act(async () => uploads[0]!.finish(201, { attachment }));
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(sentTo('POST', '/messages')).toHaveLength(1));
    expect(sentTo('POST', '/messages')[0]!.body).toEqual({ content: '', attachmentIds: ['att-1'] });
    expect(document.querySelector('[data-attachment-tray]')).toBeNull();
    await waitFor(() => expect(row('m9')?.querySelector('img')).toHaveAttribute('src', '/api/files/att-1'));
  });

  it('takes a pasted image, but the text of a pasted cell', async () => {
    await open();
    fireEvent.paste(field(), { clipboardData: { files: [png()], getData: () => 'cell' } });
    expect(document.querySelector('[data-attachment-tray]')).toBeNull();
    fireEvent.paste(field(), { clipboardData: { files: [png()], getData: () => '' } });
    await waitFor(() => expect(uploads).toHaveLength(1));
  });

  it('takes files dropped anywhere on the conversation', async () => {
    await open();
    const main = screen.getByRole('main');
    const dataTransfer = { types: ['Files'], files: [png()] };
    const drag = (type: string) => act(() => void main.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })));
    drag('dragenter');
    expect(screen.getByText('Drop images to attach them')).toBeInTheDocument();
    drag('drop');
    expect(screen.queryByText('Drop images to attach them')).toBeNull();
    await waitFor(() => expect(uploads).toHaveLength(1));
  });

  it('explains what cannot be attached and holds the message until it is gone', async () => {
    await open();
    fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [png('x.svg', 'image/svg+xml')] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Only PNG, JPEG, GIF and WebP images.');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    expect(uploads).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove x.svg' }));
    fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [png(), png(), png(), png(), png()] } });
    expect(screen.getAllByRole('progressbar')).toHaveLength(4);
    expect(screen.getByRole('alert')).toHaveTextContent('up to 4 images');
  });

  it('can try a dropped upload again', async () => {
    await open();
    fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [png()] } });
    await waitFor(() => expect(uploads).toHaveLength(1));
    await act(async () => uploads[0]!.finish(500, {}));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(uploads).toHaveLength(2));
  });
});

describe('the emoji picker', () => {
  it('puts an emoji at the caret', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(field(), 'ab');
    field().setSelectionRange(1, 1);
    await user.click(screen.getByRole('button', { name: 'Add an emoji' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an emoji' });
    const search = await within(dialog).findByRole('textbox', { name: 'Search emoji' });
    await user.type(search, 'rocket{Enter}');
    expect(field()).toHaveValue('a🚀b');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field()).toHaveFocus();
  });

  it('is walked with the arrows and closed with Escape', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Add an emoji' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an emoji' });
    await within(dialog).findByRole('textbox', { name: 'Search emoji' });
    await user.keyboard('{ArrowDown}');
    const first = document.activeElement as HTMLElement;
    expect(first).toHaveAttribute('data-emoji-index', '0');
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(document.activeElement).toHaveAttribute('data-emoji-index', '10');
    await user.keyboard('{Home}{ArrowUp}');
    expect(within(dialog).getByRole('textbox')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
