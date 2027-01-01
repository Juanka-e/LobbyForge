'use client';

import { useEffect, useId, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import SettingsShell from '@/app/SettingsShell';
import SettingsStickyFooter from '@/app/settings/SettingsStickyFooter';
import { useUserSettings } from '@/app/settings/useUserSettings';
import { Button } from '@/components/ui/Button';
import { SegmentedControl, type Choice } from '@/components/ui/Controls';
import { EmptyState, Hint, Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';

/**
 * User Settings → Privacy: who sees the profile and the online status, and
 * the people this account blocked.
 *
 * The stored privacy object also holds activity settings ("current game",
 * "music", …). They are not offered: no part of the app publishes what a
 * member is doing yet, so a switch for it would do nothing. What is
 * stored is sent back unchanged.
 */
type VisibilityScope = 'everyone' | 'server_members' | 'nobody';
type Privacy = Record<string, unknown> & { profileVisibility: string; onlineStatusVisibility: string };

interface BlockedUser {
  blockedUserId: string;
  blockedDisplayName: string;
  blockedAvatarUrl: string | null;
  createdAt: string;
}

function readPrivacy(stored: unknown): Privacy {
  const input = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  return {
    ...input,
    profileVisibility: typeof input.profileVisibility === 'string' ? input.profileVisibility : 'server_members',
    onlineStatusVisibility: typeof input.onlineStatusVisibility === 'string' ? input.onlineStatusVisibility : 'server_members',
  };
}

/** A stored 'friends' reads as "Server members": there is no friends system, and that is how it is enforced. */
function coerceScope(value: string): VisibilityScope {
  return value === 'everyone' || value === 'nobody' ? value : 'server_members';
}

export default function PrivacySettingsPage() {
  const t = useT();
  const settings = useUserSettings('privacy', readPrivacy);
  const blockedTitleId = useId();
  const [blocks, setBlocks] = useState<BlockedUser[] | null>(null);
  const [blocksFailed, setBlocksFailed] = useState(false);
  const [unblockBusy, setUnblockBusy] = useState<string | null>(null);
  const [unblockFailed, setUnblockFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/settings/me/blocks', { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as { blocks: BlockedUser[] };
        if (!cancelled) setBlocks(data.blocks);
      })
      .catch(() => {
        if (!cancelled) setBlocksFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function unblock(user: BlockedUser) {
    setUnblockBusy(user.blockedUserId);
    setUnblockFailed(null);
    try {
      const response = await fetch(`/api/settings/me/blocks/${encodeURIComponent(user.blockedUserId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!response.ok) throw new Error(String(response.status));
      setBlocks((current) => (current ?? []).filter((item) => item.blockedUserId !== user.blockedUserId));
    } catch {
      setUnblockFailed(user.blockedDisplayName);
    } finally {
      setUnblockBusy(null);
    }
  }

  const scopes: Choice<VisibilityScope>[] = [
    { value: 'everyone', label: t('settings.overview.scope.everyone'), hint: t('settings.overview.scope.everyoneHint') },
    { value: 'server_members', label: t('settings.overview.scope.members'), hint: t('settings.overview.scope.membersHint') },
    { value: 'nobody', label: t('settings.overview.scope.nobody'), hint: t('settings.overview.scope.nobodyHint') },
  ];

  return (
    <SettingsShell scope="user">
      <PageHeader title={t('settings.nav.user.privacy')} description={t('settings.overview.description')} />

      <Section title={t('settings.overview.visibility.title')}>
        <Rows>
          <Row
            stack
            label={t('settings.overview.visibility.profile')}
            hint={t('settings.overview.visibility.profileHint')}
            control={
              <SegmentedControl
                label={t('settings.overview.visibility.profile')}
                value={coerceScope(settings.value.profileVisibility)}
                options={scopes}
                disabled={!settings.ready}
                onChange={(value) => settings.setValue((current) => ({ ...current, profileVisibility: value }))}
              />
            }
          />
          <Row
            stack
            label={t('settings.overview.visibility.online')}
            hint={t('settings.overview.visibility.onlineHint')}
            control={
              <SegmentedControl
                label={t('settings.overview.visibility.online')}
                value={coerceScope(settings.value.onlineStatusVisibility)}
                options={scopes}
                disabled={!settings.ready}
                onChange={(value) => settings.setValue((current) => ({ ...current, onlineStatusVisibility: value }))}
              />
            }
          />
        </Rows>
      </Section>

      <Section
        title={t('settings.overview.blocked.title')}
        titleId={blockedTitleId}
        description={t('settings.overview.blocked.description')}
      >
        {unblockFailed ? (
          <Notice tone="danger" className="mb-3">
            {t('settings.overview.blocked.unblockFailed', { name: unblockFailed })}
          </Notice>
        ) : null}
        {blocksFailed ? (
          <Notice tone="danger">{t('settings.overview.blocked.loadFailed')}</Notice>
        ) : blocks === null ? (
          <p className="py-2 text-sm text-text-muted">{t('common.loading')}</p>
        ) : blocks.length === 0 ? (
          <EmptyState icon="block" title={t('settings.overview.blocked.empty')} />
        ) : (
          <ul aria-labelledby={blockedTitleId} className="divide-y divide-border-subtle">
            {blocks.map((user) => (
              <li key={user.blockedUserId} className="flex items-center gap-3 py-2.5">
                <Avatar
                  userId={user.blockedUserId}
                  name={user.blockedDisplayName}
                  avatarUrl={user.blockedAvatarUrl}
                  locale={t.locale}
                  size={36}
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">{user.blockedDisplayName}</span>
                <Button
                  size="sm"
                  onClick={() => void unblock(user)}
                  disabled={unblockBusy === user.blockedUserId}
                  aria-label={t('settings.overview.blocked.unblockAria', { name: user.blockedDisplayName })}
                >
                  {unblockBusy === user.blockedUserId
                    ? t('settings.overview.blocked.unblocking')
                    : t('settings.overview.blocked.unblock')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Hint className="mt-5">{t('settings.overview.note')}</Hint>
      </Section>

      <SettingsStickyFooter
        status={settings.status}
        dirty={settings.dirty}
        busy={settings.busy}
        onSave={() => void settings.save()}
        onDiscard={settings.discard}
      />
    </SettingsShell>
  );
}
