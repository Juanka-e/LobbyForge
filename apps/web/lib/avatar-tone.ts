/**
 * The colour behind someone's initial when they have no photo: picked from
 * their id, so a person keeps one colour everywhere (chat, roster, voice,
 * DMs) and two people in a conversation can be told apart at a glance.
 *
 * Every tone carries white text at 4.5:1 or better (avatar-tone.test.ts)
 * and sits on all three themes.
 */
export const AVATAR_TONES = [
  '#4a66d1',
  '#7a55c7',
  '#a8478f',
  '#b4475a',
  '#a5551f',
  '#7d671a',
  '#2c7a53',
  '#1b7682',
  '#3a6ea5',
  '#6b5f8f',
] as const;

export function avatarTone(seed: string): (typeof AVATAR_TONES)[number] {
  // FNV-1a: uuids that differ in one digit land on different tones.
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return AVATAR_TONES[(hash >>> 0) % AVATAR_TONES.length]!;
}
