'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ServerNicknameRow, UserRow } from '@lobbyforge/db';
import { CROP_ACCEPT, ImageCropModal } from '@/components/modals/ImageCropModal';
import { Button } from '@/components/ui/Button';
import { nextChoice, Select, TextArea, TextInput } from '@/components/ui/Controls';
import { Hint, Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import { avatarTone } from '@/lib/avatar-tone';
import { initialOf } from '@/lib/initial';
import {
  ACCENT_COLOR_PRESETS,
  normalizeAccentColor,
  normalizeUsername,
  PRONOUNS_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_PROBLEM_KEYS,
  usernameProblem,
  type UsernameProblem,
} from '@/lib/profile-fields';
import { RESTRICTED_ACTION_KEYS } from '@/components/email-verification/email-status';
import { handleEmailUnverified } from '@/components/email-verification/email-status-store';
import EmailUnverifiedNotice, { useEmailRestriction } from '@/components/email-verification/EmailUnverifiedNotice';

type EditableField = 'displayName' | 'statusText' | 'bio' | 'pronouns' | 'serverNickname';

/** A refused save, in the viewer's language — never the server's English text. */
function saveErrorMessage(t: Translator, status: number, detail: { code?: string }): string {
  const code = detail.code ?? '';
  if (code.startsWith('username_')) {
    const key = USERNAME_PROBLEM_KEYS[code.slice('username_'.length) as keyof typeof USERNAME_PROBLEM_KEYS];
    if (key) return t(key);
  }
  switch (code) {
    case 'pronouns_too_long':
      return t('settings.profile.pronouns.tooLong', { max: PRONOUNS_MAX_LENGTH });
    case 'pronouns_characters':
      return t('settings.profile.pronouns.characters');
    case 'accent_color_invalid':
      return t('settings.profile.accent.invalid');
    case 'invalid_nickname':
      return t('settings.profile.server.invalid');
    case 'no_community':
      return t('settings.profile.server.noCommunity');
    case 'invalid_profile':
      return t('settings.profile.error.invalid');
    default:
      return t('settings.profile.error.generic', { status });
  }
}

export default function ProfileBody({
  user,
  communities,
  initialServerId,
}: {
  user: UserRow | null;
  /** The account's nickname in each community it belongs to. */
  communities: ServerNicknameRow[];
  /** The community picked first: the lobby's (`?server=`), else the first by name. */
  initialServerId: string | null;
}) {
  const t = useT();
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl ?? null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(user?.bannerUrl ?? null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [statusText, setStatusText] = useState(user?.statusText ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [pronouns, setPronouns] = useState(user?.pronouns ?? '');
  const [accentColor, setAccentColor] = useState<string | null>(user?.accentColor ?? null);
  const [nicknames, setNicknames] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(communities.map((c) => [c.serverId, c.nickname]))
  );
  const [serverId, setServerId] = useState<string | null>(initialServerId);
  const [editing, setEditing] = useState<EditableField | 'username' | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [accentBusy, setAccentBusy] = useState(false);
  const [bannerBusy, setBannerBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const communitySelectId = useId();
  // EMAIL.md §4.2: new avatar and banner images are uploads.
  const emailLock = useEmailRestriction({ enabled: Boolean(user && !user.isGuest) });

  if (!user) {
    return <PageHeader title={t('settings.nav.user.profile')} description={t('settings.profile.signedOut')} />;
  }

  const initial = initialOf(displayName, { locale: t.locale });
  // security-review FILE-001: guests cannot store images (the server
  // refuses with 403 guest_upload_forbidden); the controls say so up front.
  const isGuest = user.isGuest;
  const community = communities.find((c) => c.serverId === serverId) ?? null;
  const serverNickname = community ? (nicknames[community.serverId] ?? '') : '';

  /** A refused image upload, in the viewer's language where the server gave a reason code. */
  function uploadError(status: number, detail: { error?: string; code?: string }): Error {
    // EMAIL.md §4.2 (uploads): explained in the viewer's language.
    if (handleEmailUnverified(status, detail)) return new Error(t(RESTRICTED_ACTION_KEYS.upload));
    if (detail.code === 'guest_upload_forbidden') return new Error(t('settings.profile.guestImages'));
    if (detail.code === 'upload_budget_exceeded') return new Error(t('settings.profile.uploadBudgetExceeded'));
    return new Error(t('settings.profile.error.generic', { status }));
  }

  /** Throws what the crop dialog shows; the picture stays open to try again. */
  async function uploadImage(kind: 'avatar' | 'banner', dataUrl: string | null): Promise<void> {
    setError(null);
    let res: Response;
    try {
      res = await fetch(`/api/users/me/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
    } catch {
      throw new Error(t('settings.profile.error.network'));
    }
    if (!res.ok) {
      const detail = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      throw uploadError(res.status, detail);
    }
    const body = (await res.json()) as { avatarUrl?: string | null; bannerUrl?: string | null };
    if (kind === 'avatar') setAvatarUrl(body.avatarUrl ?? null);
    else setBannerUrl(body.bannerUrl ?? null);
  }

  async function removeAvatar() {
    setAvatarBusy(true);
    try {
      await uploadImage('avatar', null);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeBanner() {
    setBannerBusy(true);
    try {
      await uploadImage('banner', null);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBannerBusy(false);
    }
  }

  function beginEdit(field: EditableField | 'username') {
    setEditing(field);
    const current: Record<EditableField | 'username', string> = {
      displayName,
      statusText,
      bio,
      pronouns,
      username,
      serverNickname,
    };
    setDraft(current[field]);
    setError(null);
  }

  /** PATCH /api/users/me/profile; applies what the server stored. */
  async function patchProfile(body: Record<string, string | null>): Promise<boolean> {
    const res = await fetch('/api/users/me/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = (await res.json().catch(() => ({}))) as { code?: string };
      setError(saveErrorMessage(t, res.status, detail));
      return false;
    }
    const payload = (await res.json()) as {
      user: {
        displayName: string;
        statusText: string | null;
        bio: string | null;
        username?: string | null;
        pronouns?: string | null;
        accentColor?: string | null;
      };
    };
    setDisplayName(payload.user.displayName);
    setStatusText(payload.user.statusText ?? '');
    setBio(payload.user.bio ?? '');
    setUsername(payload.user.username ?? '');
    setPronouns(payload.user.pronouns ?? '');
    setAccentColor(payload.user.accentColor ?? null);
    return true;
  }

  async function saveProfileField() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      if (editing === 'serverNickname') {
        if (!community) return;
        const res = await fetch('/api/users/me/server-profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serverId: community.serverId, nickname: draft.trim() ? draft : null }),
        });
        if (!res.ok) {
          const detail = (await res.json().catch(() => ({}))) as { code?: string };
          setError(saveErrorMessage(t, res.status, detail));
          return;
        }
        const payload = (await res.json()) as { serverProfile: { serverId: string; nickname: string | null } };
        setNicknames((current) => ({ ...current, [payload.serverProfile.serverId]: payload.serverProfile.nickname }));
        setEditing(null);
        setDraft('');
        return;
      }
      const text = draft.trim() ? draft : null;
      const body: Record<string, string | null> =
        editing === 'displayName'
          ? { displayName: draft }
          : editing === 'bio'
            ? { bio: text }
            : editing === 'pronouns'
              ? { pronouns: text }
              : editing === 'username'
                ? { username: text }
                : { statusText: text };
      if (await patchProfile(body)) {
        setEditing(null);
        setDraft('');
      }
    } catch {
      setError(t('settings.profile.error.network'));
    } finally {
      setBusy(false);
    }
  }

  async function saveAccent(color: string | null) {
    if (color === accentColor) return;
    setAccentBusy(true);
    setError(null);
    try {
      await patchProfile({ accentColor: color });
    } catch {
      setError(t('settings.profile.error.network'));
    } finally {
      setAccentBusy(false);
    }
  }

  const editor = { draft, busy, onDraft: setDraft, onSave: () => void saveProfileField(), onCancel: () => setEditing(null) };
  const overlayButton = `inline-flex h-8 items-center gap-1.5 rounded-lg bg-black/60 px-3 text-[0.8125rem] font-medium text-white transition-colors duration-150 hover:bg-black/75 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING}`;

  return (
    <>
      <PageHeader title={t('settings.nav.user.profile')} description={t('settings.profile.description')} />
      {error && !editing ? (
        <Notice tone="danger" className="mb-6">
          {error}
        </Notice>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface" data-testid="profile-preview">
        <div
          className={`relative h-36 bg-cover bg-center ${bannerUrl || accentColor ? '' : 'bg-surface-container-high'}`}
          style={bannerUrl ? { backgroundImage: `url(${bannerUrl})` } : accentColor ? { backgroundColor: accentColor } : undefined}
          data-preview-band={bannerUrl ? undefined : (accentColor ?? 'default')}
        >
          <div className="absolute right-3 top-3 flex gap-2">
            <ImageInput inputRef={bannerInputRef} onPick={setBannerFile} />
            {bannerUrl ? (
              <button type="button" disabled={bannerBusy} onClick={() => void removeBanner()} className={overlayButton}>
                {t('settings.profile.banner.remove')}
              </button>
            ) : null}
            {isGuest ? null : (
              <button
                type="button"
                disabled={bannerBusy || emailLock.restricted}
                onClick={() => bannerInputRef.current?.click()}
                className={overlayButton}
              >
                {t(bannerUrl ? 'settings.profile.banner.change' : 'settings.profile.banner.add')}
              </button>
            )}
          </div>
        </div>
        {/* `relative`: the band above is positioned, so without it the band
            painted over the avatar's top half. */}
        <div className="relative -mt-12 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-5 pb-5" data-preview-identity>
          <div className="flex min-w-0 items-end gap-4">
            {/* Drawn like the profile card's avatar: a cut-out in the page
                colour, and the profile colour as a thin ring inside it —
                never outside, where it ran into the band. */}
            <div className="relative size-24 flex-none" data-preview-avatar>
              <div
                className="flex size-full items-center justify-center overflow-hidden rounded-full border-[6px] border-surface text-[2rem] font-semibold text-white"
                style={avatarUrl ? undefined : { backgroundColor: avatarTone(user.id) }}
              >
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- User avatars may be validated data URLs.
                  <img src={avatarUrl} alt={displayName} className="size-full object-cover" />
                ) : (
                  <span aria-hidden>{initial}</span>
                )}
              </div>
              {accentColor ? (
                <span
                  aria-hidden
                  data-preview-accent-ring
                  className="pointer-events-none absolute inset-[5px] rounded-full"
                  style={{ boxShadow: `0 0 0 2px ${accentColor}` }}
                />
              ) : null}
            </div>
            <div className="min-w-0 pb-1">
              <p className="truncate text-lg font-semibold leading-6 text-text-primary">{displayName}</p>
              <p className="truncate text-sm text-text-secondary" data-testid="profile-preview-handle">
                {[username ? `@${username}` : null, pronouns || null].filter(Boolean).join(' · ') || '\u00a0'}
              </p>
            </div>
          </div>
          <ImageInput inputRef={avatarInputRef} onPick={setAvatarFile} />
          <div className="flex flex-wrap gap-2">
            {avatarUrl ? (
              <Button size="sm" variant="ghost" onClick={() => void removeAvatar()} disabled={avatarBusy}>
                {t('settings.profile.removeAvatar')}
              </Button>
            ) : null}
            <Button
              size="sm"
              onClick={() => avatarInputRef.current?.click()}
              disabled={avatarBusy || emailLock.restricted || isGuest}
              aria-describedby={isGuest ? 'profile-guest-images' : undefined}
            >
              {t('settings.profile.changeAvatar')}
            </Button>
          </div>
        </div>
      </div>
      {isGuest ? (
        <p id="profile-guest-images" className="mt-3 text-sm leading-6 text-text-secondary">
          {t('settings.profile.guestImages')}
        </p>
      ) : null}
      {emailLock.restricted ? (
        <div className="mt-3">
          <EmailUnverifiedNotice action="upload" />
        </div>
      ) : null}

      <div className="mt-9">
        <Section title={t('settings.profile.about')}>
          <Rows>
            <EditableRow
              label={t('settings.profile.displayName')}
              value={displayName}
              editing={editing === 'displayName'}
              error={error}
              maxLength={64}
              onBegin={() => beginEdit('displayName')}
              {...editor}
            />
            <UsernameRow
              value={username}
              editing={editing === 'username'}
              error={error}
              isGuest={isGuest}
              onBegin={() => beginEdit('username')}
              {...editor}
            />
            <EditableRow
              label={t('settings.profile.pronouns.label')}
              value={pronouns}
              empty={t('settings.profile.pronouns.empty')}
              editing={editing === 'pronouns'}
              error={error}
              maxLength={PRONOUNS_MAX_LENGTH}
              placeholder={t('settings.profile.pronouns.placeholder')}
              onBegin={() => beginEdit('pronouns')}
              {...editor}
            />
            <EditableRow
              label={t('settings.profile.status')}
              value={statusText}
              empty={t('settings.profile.statusEmpty')}
              editing={editing === 'statusText'}
              error={error}
              maxLength={128}
              onBegin={() => beginEdit('statusText')}
              {...editor}
            />
            <EditableRow
              label={t('settings.profile.bio')}
              value={bio}
              empty={t('settings.profile.bioEmpty')}
              editing={editing === 'bio'}
              error={error}
              maxLength={190}
              multiline
              onBegin={() => beginEdit('bio')}
              {...editor}
            />
          </Rows>
        </Section>

        <Section title={t('settings.profile.accent.title')} description={t('settings.profile.accent.description')}>
          <AccentPicker value={accentColor} busy={accentBusy} onPick={(color) => void saveAccent(color)} />
        </Section>

        <Section title={t('settings.profile.server.title')} description={t('settings.profile.server.description')}>
          {community ? (
            <Rows>
              {communities.length > 1 ? (
                <Row
                  stack
                  label={t('settings.profile.server.pick')}
                  labelFor={communitySelectId}
                  control={
                    <Select
                      id={communitySelectId}
                      value={community.serverId}
                      onChange={(event) => {
                        setServerId(event.target.value);
                        if (editing === 'serverNickname') setEditing(null);
                      }}
                      className="w-full sm:w-64"
                    >
                      {communities.map((c) => (
                        <option key={c.serverId} value={c.serverId}>
                          {c.serverName}
                        </option>
                      ))}
                    </Select>
                  }
                />
              ) : null}
              <EditableRow
                label={t('settings.profile.server.nicknameIn', { server: community.serverName })}
                value={serverNickname}
                empty={t('settings.profile.server.nicknameDefault', { name: displayName })}
                editing={editing === 'serverNickname'}
                error={error}
                maxLength={64}
                onBegin={() => beginEdit('serverNickname')}
                {...editor}
              />
            </Rows>
          ) : (
            <Hint>{t('settings.profile.server.none')}</Hint>
          )}
        </Section>
      </div>

      <ImageCropModal
        kind="avatar"
        file={avatarFile}
        onClose={() => setAvatarFile(null)}
        onSave={(dataUrl) => uploadImage('avatar', dataUrl)}
      />
      <ImageCropModal
        kind="banner"
        file={bannerFile}
        onClose={() => setBannerFile(null)}
        onSave={(dataUrl) => uploadImage('banner', dataUrl)}
      />
    </>
  );
}

/** The hidden file picker behind a "change picture" button. */
function ImageInput({
  inputRef,
  onPick,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  onPick: (file: File) => void;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept={CROP_ACCEPT}
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onPick(file);
        event.target.value = '';
      }}
    />
  );
}

/** What an open editor works with: the same draft whichever row is open. */
interface EditorProps {
  draft: string;
  busy: boolean;
  onDraft: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** A profile field: what it says now, and an editor in its place. */
function FieldRow({
  label,
  value,
  editing,
  error,
  busy,
  canSave = true,
  onBegin,
  onSave,
  onCancel,
  children,
}: {
  label: string;
  value: ReactNode;
  editing: boolean;
  error: string | null;
  busy: boolean;
  canSave?: boolean;
  /** Absent when the field cannot be changed. */
  onBegin?: () => void;
  onSave: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const editButton = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    // Closing the editor removes what had focus: back to the button that opened it.
    if (wasEditing.current && !editing && document.activeElement === document.body) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  return (
    <Row
      label={label}
      hint={editing ? null : value}
      control={
        editing || !onBegin ? null : (
          <Button ref={editButton} size="sm" onClick={onBegin} aria-label={`${t('settings.profile.edit')}: ${label}`}>
            {t('settings.profile.edit')}
          </Button>
        )
      }
    >
      {editing ? (
        <div className="mt-2 max-w-xl">
          {children}
          {error ? (
            <p role="alert" className="mt-1.5 text-[0.8125rem] leading-5 text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="primary" disabled={busy || !canSave} onClick={onSave}>
              {busy ? t('settings.footer.saving') : t('common.save')}
            </Button>
            <Button size="sm" disabled={busy} onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
    </Row>
  );
}

function EditableRow({
  label,
  value,
  empty,
  editing,
  error,
  draft,
  maxLength,
  placeholder,
  multiline = false,
  busy,
  onBegin,
  onDraft,
  onSave,
  onCancel,
}: EditorProps & {
  label: string;
  value: string;
  /** Shown while there is no value. */
  empty?: string;
  editing: boolean;
  error: string | null;
  maxLength: number;
  placeholder?: string;
  multiline?: boolean;
  onBegin: () => void;
}) {
  const input = {
    value: draft,
    maxLength,
    placeholder,
    'aria-label': label,
    autoFocus: true,
    onChange: (event: { target: { value: string } }) => onDraft(event.target.value),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && !(multiline && event.shiftKey)) {
        event.preventDefault();
        if (!busy) onSave();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    },
  };
  return (
    <FieldRow
      label={label}
      value={<span className="break-words">{value || empty}</span>}
      editing={editing}
      error={error}
      busy={busy}
      onBegin={onBegin}
      onSave={onSave}
      onCancel={onCancel}
    >
      {multiline ? <TextArea rows={3} {...input} /> : <TextInput {...input} />}
      {multiline ? (
        <p aria-hidden className="mt-1 text-right text-xs tabular-nums text-text-muted">
          {draft.length}/{maxLength}
        </p>
      ) : null}
    </FieldRow>
  );
}

type Availability =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; name: string }
  | { state: 'problem'; problem: UsernameProblem | 'taken' };

/** How long typing pauses before the handle is checked with the server. */
const USERNAME_CHECK_DELAY_MS = 400;

/**
 * The handle: `@` + the name, checked as it is typed — the format rules at
 * once, availability with the server after a short pause. Guests cannot
 * choose one (the route refuses too).
 */
function UsernameRow({
  value,
  editing,
  error,
  draft,
  busy,
  isGuest,
  onBegin,
  onDraft,
  onSave,
  onCancel,
}: EditorProps & {
  value: string;
  editing: boolean;
  error: string | null;
  isGuest: boolean;
  onBegin: () => void;
}) {
  const t = useT();
  const label = t('settings.profile.username.label');
  const hintId = useId();
  const statusId = useId();
  const [availability, setAvailability] = useState<Availability>({ state: 'idle' });
  const normalized = normalizeUsername(draft);

  useEffect(() => {
    if (!editing) return;
    if (!normalized || normalized === value) {
      setAvailability({ state: 'idle' });
      return;
    }
    const problem = usernameProblem(normalized);
    if (problem) {
      setAvailability({ state: 'problem', problem });
      return;
    }
    setAvailability({ state: 'checking' });
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/users/me/username?name=${encodeURIComponent(normalized)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return setAvailability({ state: 'idle' });
          const body = (await res.json()) as { available?: boolean; problem?: UsernameProblem | 'taken' | null };
          setAvailability(
            body.available ? { state: 'available', name: normalized } : { state: 'problem', problem: body.problem ?? 'taken' }
          );
        })
        .catch(() => {
          // Aborted by the next keystroke, or offline: the save answers anyway.
        });
    }, USERNAME_CHECK_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [editing, normalized, value]);

  const blocked = availability.state === 'problem' || availability.state === 'checking';
  return (
    <FieldRow
      label={label}
      value={value ? `@${value}` : t(isGuest ? 'settings.profile.username.guest' : 'settings.profile.username.empty')}
      editing={editing}
      error={error}
      busy={busy}
      canSave={!blocked}
      onBegin={isGuest ? undefined : onBegin}
      onSave={onSave}
      onCancel={onCancel}
    >
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-text-muted" aria-hidden>
          @
        </span>
        <TextInput
          value={draft}
          maxLength={USERNAME_MAX_LENGTH}
          aria-label={label}
          aria-describedby={`${hintId} ${statusId}`}
          aria-invalid={availability.state === 'problem' || undefined}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy && !blocked) {
              event.preventDefault();
              onSave();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onCancel();
            }
          }}
          className="pl-7"
        />
      </div>
      <p id={hintId} className="mt-1.5 text-pretty text-[0.8125rem] leading-5 text-text-muted">
        {t('settings.profile.username.hint')}
      </p>
      <p
        id={statusId}
        aria-live="polite"
        className={`min-h-5 text-[0.8125rem] leading-5 ${
          availability.state === 'problem' ? 'text-danger' : availability.state === 'available' ? 'text-success' : 'text-text-muted'
        }`}
      >
        {availability.state === 'checking'
          ? t('settings.profile.username.checking')
          : availability.state === 'available'
            ? t('settings.profile.username.available', { name: availability.name })
            : availability.state === 'problem'
              ? t(USERNAME_PROBLEM_KEYS[availability.problem])
              : ''}
      </p>
    </FieldRow>
  );
}

/**
 * The profile colour: automatic (from the avatar), a swatch, or any colour.
 * Each pick saves.
 */
function AccentPicker({
  value,
  busy,
  onPick,
}: {
  value: string | null;
  busy: boolean;
  onPick: (color: string | null) => void;
}) {
  const t = useT();
  const customId = useId();
  const custom = value && !ACCENT_COLOR_PRESETS.includes(value) ? value : null;
  const [customDraft, setCustomDraft] = useState(custom ?? '#5865f2');
  const swatch = `grid size-9 place-items-center rounded-full disabled:opacity-60 ${FOCUS_RING}`;
  // Not `disabled` while saving: that would drop the keyboard's place.
  const pick = (color: string | null) => !busy && onPick(color);
  const picked = 'ring-2 ring-text-primary ring-offset-2 ring-offset-background';
  return (
    <div className="space-y-4" aria-busy={busy || undefined}>
      <div
        role="radiogroup"
        aria-label={t('settings.profile.accent.title')}
        className="flex flex-wrap items-center gap-2.5"
        // Arrows move; Space or Enter picks (each pick is a save).
        onKeyDown={(event) => {
          const swatches = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
          const next = nextChoice(event, swatches.indexOf(event.target as HTMLButtonElement), swatches.length);
          if (next === null) return;
          event.preventDefault();
          swatches[next]?.focus();
        }}
      >
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          onClick={() => pick(null)}
          title={t('settings.profile.accent.auto')}
          aria-label={t('settings.profile.accent.auto')}
          className={`${swatch} bg-surface-container-high text-text-primary ${value === null ? picked : ''}`}
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden>
            {value === null ? 'check' : 'format_color_reset'}
          </span>
        </button>
        {ACCENT_COLOR_PRESETS.map((color) => (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={value === color}
            onClick={() => pick(color)}
            title={color}
            aria-label={t('settings.profile.accent.swatch', { color })}
            className={`${swatch} ${value === color ? picked : ''}`}
            style={{ backgroundColor: color }}
            data-accent-swatch={color}
          >
            {value === color ? (
              <span className="material-symbols-outlined text-[20px] text-white" aria-hidden>
                check
              </span>
            ) : null}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <label htmlFor={customId} className="text-sm font-medium text-text-primary">
          {t('settings.profile.accent.custom')}
        </label>
        <input
          id={customId}
          type="color"
          value={customDraft}
          disabled={busy}
          onChange={(event) => setCustomDraft(event.target.value)}
          className={`h-8 w-12 cursor-pointer rounded-lg border border-border-strong bg-surface-container p-0.5 disabled:opacity-50 ${FOCUS_RING}`}
        />
        <Button
          size="sm"
          disabled={busy || !normalizeAccentColor(customDraft) || normalizeAccentColor(customDraft) === value}
          onClick={() => onPick(normalizeAccentColor(customDraft))}
        >
          {t('settings.profile.accent.useCustom')}
        </Button>
        {custom ? (
          <span className="text-[0.8125rem] text-text-muted">{t('settings.profile.accent.current', { color: custom })}</span>
        ) : null}
      </div>
    </div>
  );
}
