# Lobby redesign and chat completion — design

Date: 2027-01-01. Branch: `feat/rc12-hardening-and-redesign`.

## Intent

The maintainer asked for the project to be reviewed from scratch, for its look
to reach "Discord and beyond", for everything broken to be fixed, and for it
to be production ready. How the work is organised was left to us.

The lobby already does the hard things (voice, hidden-state games, bots,
self-hosting). It looked unfinished because the everyday things were missing
or dead: no message grouping, no links or formatting, replies that are stored
but never shown, reaction and attachment tables with no feature behind them,
a search box that only filtered the 50 loaded messages, and permanently
disabled gift, GIF and attachment buttons.

## Goals

1. A chat people can live in: grouping, formatting, replies, reactions, image
   uploads, real search, unread channels.
2. One coherent visual system in dark, dim and light.
3. Nothing on screen that does nothing.
4. Zero known vulnerabilities in what we ship, and green CI.

Non-goals: threads, custom emoji, GIF search (needs a third party), video
uploads, Tailwind 4. Anti-goal: a pixel copy of Discord.

## Approaches considered

- **Restyle only.** Cheapest, but the missing features are what makes it feel
  unfinished. Rejected.
- **New component library.** Large diff across 49k lines of TSX, high
  regression risk right before a release. Rejected.
- **Keep the token names, change their values, rebuild the lobby's surfaces,
  and finish the chat.** Chosen: every screen moves at once through the
  tokens, and the deep work goes where people spend their time.

## Visual system

Subject: a private clubhouse at night — rooms with a light on when someone is
in them. Two signals carry meaning and nothing else uses them:

- **accent** (the member's own pick, ice blue by default): selection, focus,
  primary action;
- **ember** (amber): something is *live* or *addressed to you* — a room with
  people in it, a running game, a mention.

Surfaces share one hue and step evenly. Chat is the lightest large surface,
the sidebars recede, popovers sit above both.

| Token | Use |
|---|---|
| `page-bg` | behind everything, the community rail |
| `surface` / `surface-dim` | sidebar / members panel |
| `background` | the centre column |
| `surface-raised` | cards, popovers, the composer |
| `surface-container(-high)` | hover / selected, inputs |

Rules:

- **Type:** Geist. Chat text 15px/22px. Names 15px semibold. List rows 14px
  medium. Meta 12px. Group headings 12px semibold, sentence case, no
  letter-spacing. `font-label-*` only names a font — always pair a size
  (`text-label-sm`, `text-sm`, …).
- **Shape:** rows `rounded-md`, buttons and inputs `rounded-lg`, cards and the
  composer `rounded-xl`. No nested cards, no gradient fills, no glow.
- **Headers** are 56px (`h-14`) in every column so the lines meet.
- **Icons** are 20px Material Symbols, 32px hit area (40px on touch).
- **Avatars** without a photo use `components/Avatar.tsx`: a stable colour per
  person, never grey for everyone.
- **Motion:** state changes only, 120–180 ms, off under reduced motion. Lists
  and messages do not animate in.
- Text 4.5:1, focus always visible, colour never the only cue.

**Signature: the live strip.** At the top of the sidebar, rooms that have
people in them right now: their avatars, the game being played, one tap to
join. Empty lobby, no strip.

**Beyond Discord:** `Ctrl/Cmd+K` jumps to any channel, room, person or setting.

## Chat contract

Every message JSON (list, single, POST answer, server render) gains:

```ts
replyToId: string | null;
replyTo: null | {
  id: string;
  userId: string | null;
  authorName: string | null;  // bot, webhook or app name when there is no user
  content: string;            // first 200 characters; '' when deleted or blocked
  deleted?: true;
  blocked?: true;             // author blocked by this viewer
  hasAttachments?: true;
};
reactions: Array<{ emoji: string; count: number; me: boolean }>; // first-used order
attachments: Array<{
  id: string; filename: string; mimeType: string; sizeBytes: number;
  width: number | null; height: number | null; url: string;      // same-origin
}>;
```

A blocked author's message keeps its placeholder: no reply, reactions or
attachments.

| Route (under `/api/servers/:id`) | Meaning |
|---|---|
| `PUT` / `DELETE /channels/:cid/messages/:mid/reactions/:emoji` | add / remove mine → `{ reactions }`. Unicode emoji only, at most 20 different per message. Adding needs `ADD_REACTIONS`. |
| `GET /channels/:cid/messages/:mid/reactions/:emoji` | `{ users: [{ id, displayName }] }`, at most 50 |
| `POST /channels/:cid/attachments` (raw image bytes, `Content-Type: image/*`, `X-Filename` URI-encoded) | `{ attachment }`, unposted, owned by the uploader |
| `GET /channels/:cid/attachments/:aid` | the bytes, after the same access check as the message |
| `POST /channels/:cid/messages` with `attachmentIds` (≤ 4) | `content` may be empty when there is at least one |
| `GET /messages/search?q=&channelId=&before=&limit=` | `{ messages, hasMore }`; each has `channelId`, `channelName`; only channels the viewer can read, never blocked authors |
| `GET /unread` | `{ channels: [{ channelId, unread, mentions }] }` |
| `POST /channels/:cid/read` | marks the channel read up to now → `{ ok: true }` |

Refusals carry `code`, as the existing routes do.

Realtime, on the chat topic:
`{ type: 'reaction_update', message: { id }, reactions: [{ emoji, count }], actorId, at }`
— public counts only; the client keeps its own `me` and applies its own actor
events. On `members:{serverId}`: a content-free `{ type: 'unread-changed' }`, at
most one per server every 3 s. It names no channel, so it cannot reveal a
private one; clients re-read `GET /unread` with jitter.

Images: PNG, JPEG, GIF, WebP, content-sniffed, ≤ 8 MB, counted against the
existing upload quota and daily budget, refused for guests, served with
`nosniff`, `Content-Disposition: inline` and a private cache. Uploads never
posted are removed after 24 h.

## Ownership while building

| Who | Files |
|---|---|
| lead | `globals.css`, `tailwind.config.ts`, `components/Avatar.tsx`, `app/lobby/page.tsx`, `LobbyMainArea`, sidebar, members panel, voice view, activity view, live strip, quick switcher |
| chat API | `packages/db`, `app/api/**`, gateway, server-side `lib/*`, the "add reactions" role switch |
| chat UI | `LobbyLiveRoster`, `LobbyComposer`, `MentionInput`, `LobbyDmView`, `ChatPollCard`, new `app/lobby/chat/**`, `messages/*/chat.json` |
| screens | `app/settings`, `app/admin`, `app/servers`, `app/login`, `app/setup`, `app/join`, other auth pages, `components/modals` |
