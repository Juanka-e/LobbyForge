'use client';

import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { Field, Radio, Select, TextArea } from '@/components/ui/Controls';
import { Notice } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { useFocusTrap } from '@/lib/use-focus-trap';

export type ModerationKind = 'timeout' | 'untimeout' | 'kick' | 'ban';

/**
 * Timeout lengths — Discord's own set, inside the route's 28-day cap.
 * The admin Members page has no timeout control to copy from.
 */
export const TIMEOUT_DURATIONS = [
  { id: '60s', ms: 60_000, unit: 'seconds', count: 60 },
  { id: '5m', ms: 5 * 60_000, unit: 'minutes', count: 5 },
  { id: '10m', ms: 10 * 60_000, unit: 'minutes', count: 10 },
  { id: '1h', ms: 60 * 60_000, unit: 'hours', count: 1 },
  { id: '1d', ms: 24 * 60 * 60_000, unit: 'days', count: 1 },
  { id: '1w', ms: 7 * 24 * 60 * 60_000, unit: 'weeks', count: 1 },
] as const;

export type TimeoutDurationId = (typeof TIMEOUT_DURATIONS)[number]['id'];

/** The ban route accepts a reason of up to 512 characters (as the admin page's prompt sends). */
export const BAN_REASON_MAX = 512;

/**
 * How long a ban lasts. Permanent is the default (lifted by hand from the
 * admin Members page); the others end on their own (`expiresAt`).
 */
export const BAN_DURATIONS = [
  { id: 'permanent', ms: null, unit: null, count: 0 },
  { id: '1h', ms: 60 * 60_000, unit: 'hours', count: 1 },
  { id: '1d', ms: 24 * 60 * 60_000, unit: 'days', count: 1 },
  { id: '1w', ms: 7 * 24 * 60 * 60_000, unit: 'weeks', count: 1 },
  { id: '30d', ms: 30 * 24 * 60 * 60_000, unit: 'days', count: 30 },
] as const;

export type BanDurationId = (typeof BAN_DURATIONS)[number]['id'];

export interface ModerationRequest {
  kind: ModerationKind;
  /** Timeout length; for a ban, its length (absent = permanent). */
  durationMs?: number;
  reason?: string;
}

/**
 * The confirmation before a moderation action from a profile: Timeout (with
 * a length), Remove timeout, Kick, or Ban (with an optional reason, like
 * the admin Members page). The route's refusal is shown inside the dialog.
 */
export function ModerationDialog({
  kind,
  name,
  onCancel,
  onConfirm,
}: {
  kind: ModerationKind;
  name: string;
  onCancel: () => void;
  /** Resolves to an error message to show, or null when it worked. */
  onConfirm: (request: ModerationRequest) => Promise<string | null>;
}) {
  const t = useT();
  const titleId = useId();
  const descriptionId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const [duration, setDuration] = useState<TimeoutDurationId>('10m');
  const [banDuration, setBanDuration] = useState<BanDurationId>('permanent');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useFocusTrap(rootRef, { active: true, onEscape: busy ? undefined : onCancel, initialFocus: cancelRef });

  const title = t(`shell.profile.moderation.${kind}.title`, { name });
  const description = t(`shell.profile.moderation.${kind}.description`, { name });
  const confirmLabel = t(`shell.profile.moderation.${kind}.confirm`);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const request: ModerationRequest =
      kind === 'timeout'
        ? { kind, durationMs: TIMEOUT_DURATIONS.find((option) => option.id === duration)!.ms }
        : kind === 'ban'
          ? {
              kind,
              reason: reason.trim() || undefined,
              durationMs: BAN_DURATIONS.find((option) => option.id === banDuration)?.ms ?? undefined,
            }
          : { kind };
    const failure = await onConfirm(request);
    // On success the parent closes the dialog; on failure it stays open with the reason.
    setBusy(false);
    if (failure) setError(failure);
  }

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" data-profile-layer>
      <div className="absolute inset-0 bg-black/60" aria-hidden onMouseDown={busy ? undefined : onCancel} />
      <div
        ref={rootRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="lf-pop-in relative w-full max-w-sm max-h-[92dvh] overflow-y-auto rounded-xl border border-border-strong bg-surface-raised p-5 shadow-2xl"
      >
        <h2 id={titleId} className="text-balance text-lg font-semibold leading-7 text-text-primary">
          {title}
        </h2>
        <p id={descriptionId} className="mt-1 text-pretty text-sm leading-6 text-text-secondary">
          {description}
        </p>

        {kind === 'timeout' ? (
          <fieldset className="mt-4">
            <legend className="mb-1 text-sm font-medium text-text-primary">{t('shell.profile.moderation.timeout.duration')}</legend>
            <div className="grid grid-cols-2 gap-x-4">
              {TIMEOUT_DURATIONS.map((option) => (
                <Radio
                  key={option.id}
                  name={`${titleId}-duration`}
                  value={option.id}
                  label={t(`shell.profile.duration.${option.unit}`, { count: option.count })}
                  checked={duration === option.id}
                  onSelect={() => setDuration(option.id)}
                />
              ))}
            </div>
          </fieldset>
        ) : null}

        {kind === 'ban' ? (
          <div className="mt-4 grid gap-4">
            <Field label={t('shell.profile.moderation.ban.duration')}>
              {(ids) => (
                <Select
                  {...ids}
                  value={banDuration}
                  onChange={(event) => setBanDuration(event.target.value as BanDurationId)}
                  data-testid="ban-duration"
                >
                  {BAN_DURATIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.unit
                        ? t(`shell.profile.duration.${option.unit}`, { count: option.count })
                        : t('shell.profile.moderation.ban.permanent')}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('shell.profile.moderation.ban.reason')}>
              {(ids) => (
                <TextArea
                  {...ids}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={BAN_REASON_MAX}
                  rows={2}
                  placeholder={t('shell.profile.moderation.ban.reasonPlaceholder')}
                />
              )}
            </Field>
          </div>
        ) : null}

        {error ? (
          <Notice tone="danger" className="mt-4">
            {error}
          </Notice>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} onClick={onCancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={kind === 'untimeout' ? 'primary' : 'danger-solid'} onClick={() => void confirm()} disabled={busy}>
            {busy ? t('shell.modal.working') : confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
