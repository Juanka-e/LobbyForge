/**
 * SEC-010: per-user image storage quota, enforced BEFORE persisting.
 *
 * Every image upload endpoint validates the per-request size, but the
 * database stores data URLs — without an aggregate check one account
 * could pin unbounded bytes by rotating avatars/banners. This gate sums
 * the user's currently stored images (see @lobbyforge/db uploadQuota)
 * and rejects an upload that would blow the budget.
 */
import { NextResponse } from 'next/server';
import { getUserById, getUserChatImageBytes, getUserStoredImageBytes, USER_IMAGE_QUOTA_BYTES } from '@lobbyforge/db';
import { getDb } from '@/lib/db';

/** The machine reason the settings UI translates for a refused guest upload. */
export const GUEST_UPLOAD_FORBIDDEN = 'guest_upload_forbidden';

/**
 * security-review FILE-001: guests may not store images. A guest identity
 * costs nothing (10 new ones an hour per address behind ALTCHA; in
 * invite-only mode an invite is not consumed by a guest), and each could
 * keep ~14 MiB of avatar + banner under its own quota — the per-user quota
 * does not bound how many guests there are. Avatars and banners are for
 * accounts. Null when the user may upload; the 403 otherwise. A missing
 * row is left to the write that follows (it fails on its own).
 */
export async function refuseGuestImageUpload(userId: string): Promise<NextResponse | null> {
  const user = await getUserById(getDb(), userId);
  if (!user?.isGuest) return null;
  return NextResponse.json(
    {
      error: 'Guest accounts cannot upload images. Create an account to add an avatar or banner.',
      code: GUEST_UPLOAD_FORBIDDEN,
    },
    { status: 403, headers: { 'Cache-Control': 'no-store' } }
  );
}

export interface QuotaDecision {
  ok: boolean;
  /** Bytes already stored under this user's name. */
  usedBytes: number;
  /** The quota ceiling (exported for responses/UI). */
  quotaBytes: number;
}

/**
 * Check whether storing `incomingBytes` more keeps the user within
 * quota. `incomingBytes` is what will be stored: the FULL data URL length.
 * Avatars and banners only; images in chat have their own allowance.
 */
export async function checkUserImageQuota(
  userId: string,
  incomingBytes: number
): Promise<QuotaDecision> {
  const usedBytes = await getUserStoredImageBytes(getDb(), userId);
  return {
    ok: usedBytes + incomingBytes <= USER_IMAGE_QUOTA_BYTES,
    usedBytes,
    quotaBytes: USER_IMAGE_QUOTA_BYTES,
  };
}

const DEFAULT_CHAT_IMAGE_QUOTA_MB = 100;

/** What one member may keep in chat images: `LOBBYFORGE_CHAT_IMAGE_QUOTA_MB`, 100 MiB when unset or unusable. */
export function chatImageQuotaBytes(): number {
  const configured = Number(process.env.LOBBYFORGE_CHAT_IMAGE_QUOTA_MB?.trim() || Number.NaN);
  const megabytes = Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_CHAT_IMAGE_QUOTA_MB;
  return megabytes * 1024 * 1024;
}

/** The same check for an image in chat (its plain size), against that separate allowance. */
export async function checkChatImageQuota(userId: string, incomingBytes: number): Promise<QuotaDecision> {
  const usedBytes = await getUserChatImageBytes(getDb(), userId);
  const quotaBytes = chatImageQuotaBytes();
  return { ok: usedBytes + incomingBytes <= quotaBytes, usedBytes, quotaBytes };
}

/** 413 response carrying the numbers so the UI can explain the limit. */
export function quotaExceededResponse(decision: Pick<QuotaDecision, 'usedBytes' | 'quotaBytes'>): NextResponse {
  return NextResponse.json(
    {
      error: 'Image storage quota exceeded. Remove an existing image before uploading a new one.',
      code: 'image_quota_exceeded',
      usedBytes: decision.usedBytes,
      quotaBytes: decision.quotaBytes,
    },
    { status: 413 }
  );
}
