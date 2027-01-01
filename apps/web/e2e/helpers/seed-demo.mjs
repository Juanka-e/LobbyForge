/**
 * Fills a local stack with a believable community (channels, members,
 * messages, replies, a poll) so the lobby can be looked at, not just tested.
 *
 *   LF_E2E_BASE_URL=http://localhost:19620 node e2e/helpers/seed-demo.mjs
 *
 * Local stacks only: it signs in as the e2e owner and registers accounts
 * with a throwaway password.
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { registerAccount } from './auth.ts';

const base = process.env.LF_E2E_BASE_URL ?? 'http://localhost:19620';
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(base)) throw new Error('Local stacks only.');
const redis = process.env.LF_E2E_REDIS_CONTAINER ?? 'lobbyforge-e2e-redis';
const headers = { Origin: base };

function clearLimits() {
  execFileSync('docker', [
    'exec', redis, 'sh', '-c',
    "redis-cli -a lobbyforge_dev --no-auth-warning --scan --pattern '*rate-limit*' | xargs -r redis-cli -a lobbyforge_dev --no-auth-warning del",
  ], { stdio: 'ignore' });
}

async function call(api, method, path, data) {
  for (let attempt = 0; ; attempt += 1) {
    const res = await api[method](path, { headers, ...(data ? { data } : {}) });
    if (res.status() === 429 && attempt < 3) { clearLimits(); continue; }
    if (!res.ok() && res.status() !== 409) throw new Error(`${method} ${path}: ${res.status()} ${(await res.text()).slice(0, 300)}`);
    return res.json().catch(() => ({}));
  }
}

const browser = await chromium.launch();
const person = async () => (await browser.newContext({ baseURL: base, locale: 'en-US' })).request;
clearLimits();

const owner = await person();
await call(owner, 'post', '/api/auth/login', { email: 'owner@e2e.local', password: 'compose-e2e-owner-pw' });
const serverId = (await call(owner, 'get', '/api/servers')).servers[0].id;

const wanted = [
  ['announcements', 'announcement'], ['design', 'text'], ['clips', 'text'],
  ['Late Night', 'voice'], ['Focus', 'voice'], ['Game Table', 'activity'],
];
const have = (await call(owner, 'get', `/api/servers/${serverId}/channels`)).channels;
for (const [name, type] of wanted) {
  if (!have.some((c) => c.name === name)) await call(owner, 'post', `/api/servers/${serverId}/channels`, { name, type });
}
const channels = (await call(owner, 'get', `/api/servers/${serverId}/channels`)).channels;
const general = channels.find((c) => c.name === 'general').id;

const people = {};
for (const name of ['Mira Aydin', 'Jonas Lind', 'Sefa Kaya', 'Ada Park']) {
  const api = await person();
  const code = (await call(owner, 'post', `/api/servers/${serverId}/invites`, {})).invite.code;
  const email = `${name.toLowerCase().replace(' ', '.')}@demo.local`;
  const password = 'demo-password-0123456789';
  const signIn = await api.post('/api/auth/login', { headers, data: { email, password } });
  if (!signIn.ok()) {
    const res = await registerAccount(api, { headers, data: { email, password, displayName: name, inviteCode: code } });
    if (!res.ok()) throw new Error(`register ${name}: ${res.status()} ${await res.text()}`);
  }
  await call(api, 'post', `/api/invites/${code}/redeem`);
  people[name.split(' ')[0]] = api;
}

const say = async (who, body, replyToId) =>
  (await call(who, 'post', `/api/servers/${serverId}/channels/${general}/messages`, { content: body, ...(replyToId ? { replyToId } : {}) })).message;
await say(people.Mira, 'The new voice room is so much clearer, did you change the codec?');
const q = await say(people.Jonas, 'Noticed that too. Who is in for Hushle tonight?');
await say(people.Sefa, 'Me. 21:30 works, I just need to finish dinner first.', q.id);
await say(people.Sefa, 'Also I have a new card pack to try.');
await say(people.Ada, 'Count me in! Here is the list from last time:\n1. Mira 42\n2. Jonas 38\n3. Ada 35');
await say(owner, 'I will open the Game Table at 21:15. Patch notes: https://example.com/notes');
await say(people.Mira, 'Perfect, see you there 🎧');

console.log(JSON.stringify({ serverId, channels: channels.map((c) => [c.name, c.type]) }));
await browser.close();
