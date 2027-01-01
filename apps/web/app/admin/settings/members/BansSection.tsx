'use client';

/**
 * Banned people on the Members settings page, with "Lift ban". There was
 * no screen for it: a ban made from the profile card or the member list
 * could only be undone through the API. Reads `GET /api/servers/{id}/bans`
 * (owner, Ban Members, Moderate Members or View Audit Log) and lifts with
 * `DELETE /api/servers/{id}/bans?userId=…` (Ban Members; a timed-out
 * moderator is refused) — both authorize again.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/Button';
import { Badge, Notice as NoticeBox } from '@/components/ui/Page';
import { sectionTitleClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { profileActionErrorMessage, GENERIC_REFUSAL_KEY } from '@/lib/profile-action-errors';

interface BanJson {
  id: string;
  userId: string;
  reason: string | null;
  expiresAt: string | null;
  createdAt: string;
  displayName: string | null;
}

type LoadState = 'loading' | 'ready' | 'forbidden' | 'failed';
type Notice = { tone: 'success' | 'danger'; text: string };

export default function BansSection({ serverId }: { serverId: string }) {
  const t = useT();
  const [state, setState] = useState<LoadState>('loading');
  const [bans, setBans] = useState<BanJson[]>([]);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmUserId, setConfirmUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const base = `/api/servers/${encodeURIComponent(serverId)}/bans`;

  const load = useCallback(async () => {
    const response = await fetch(base, { credentials: 'same-origin', cache: 'no-store' });
    if (response.status === 403) return setState('forbidden');
    if (!response.ok) return setState('failed');
    const data = (await response.json()) as { bans?: BanJson[] };
    const now = Date.now();
    // An expired ban no longer keeps anyone out: not listed.
    setBans((data.bans ?? []).filter((ban) => !ban.expiresAt || Date.parse(ban.expiresAt) > now));
    setState('ready');
  }, [base]);

  useEffect(() => {
    load().catch(() => setState('failed'));
  }, [load]);

  const dateFormat = useMemo(() => new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' }), [t.locale]);

  async function lift(ban: BanJson) {
    if (busyUserId) return;
    const name = ban.displayName ?? t('adminSettings.bans.unknownUser');
    setBusyUserId(ban.userId);
    setNotice(null);
    try {
      const response = await fetch(`${base}?userId=${encodeURIComponent(ban.userId)}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { code?: string };
        const message = profileActionErrorMessage('ban', { status: response.status, code: data.code });
        setNotice({
          tone: 'danger',
          text: message.key === GENERIC_REFUSAL_KEY ? t('adminSettings.bans.liftFailed', { status: response.status }) : t(message.key, message.params),
        });
        return;
      }
      setBans((current) => current.filter((item) => item.userId !== ban.userId));
      setNotice({ tone: 'success', text: t('adminSettings.bans.lifted', { name }) });
    } catch {
      setNotice({ tone: 'danger', text: t('adminSettings.bans.network') });
    } finally {
      setBusyUserId(null);
      setConfirmUserId(null);
    }
  }

  return (
    <section aria-labelledby="bans-title" className="mt-10 border-t border-border-subtle pt-7" data-testid="bans-section">
      <div className="mb-3 max-w-2xl">
        <h2 id="bans-title" className={`flex items-center gap-2 ${sectionTitleClass}`}>
          {t('adminSettings.bans.title')}
          {state === 'ready' && bans.length > 0 ? <Badge>{t('adminSettings.bans.count', { count: bans.length })}</Badge> : null}
        </h2>
        <p className="mt-0.5 text-pretty text-sm leading-6 text-text-secondary">{t('adminSettings.bans.subtitle')}</p>
      </div>

      {notice ? (
        <NoticeBox tone={notice.tone} role="status" className="mb-3">
          {notice.text}
        </NoticeBox>
      ) : null}

      {state === 'loading' ? (
        <p className="text-sm text-text-muted">{t('adminSettings.bans.loading')}</p>
      ) : state === 'forbidden' ? (
        <p className="text-sm text-text-muted">{t('adminSettings.bans.forbidden')}</p>
      ) : state === 'failed' ? (
        <p className="text-sm text-danger">{t('adminSettings.bans.loadFailed')}</p>
      ) : bans.length === 0 ? (
        <p className="text-sm text-text-muted">{t('adminSettings.bans.empty')}</p>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {bans.map((ban) => {
            const name = ban.displayName ?? t('adminSettings.bans.unknownUser');
            const busy = busyUserId === ban.userId;
            return (
              <li key={ban.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3" data-ban-user={ban.userId}>
                <Avatar userId={ban.userId} name={name} locale={t.locale} size={36} />
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-sm font-medium text-text-primary">{name}</p>
                  <p className="text-[0.8125rem] leading-5 text-text-muted">
                    {t('adminSettings.bans.since', { date: dateFormat.format(new Date(ban.createdAt)) })}
                    {' · '}
                    {ban.expiresAt
                      ? t('adminSettings.bans.until', { date: dateFormat.format(new Date(ban.expiresAt)) })
                      : t('adminSettings.bans.permanent')}
                  </p>
                  {ban.reason ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-text-secondary">
                      <span className="sr-only">{t('adminSettings.bans.reasonLabel')}: </span>
                      <span>{ban.reason}</span>
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-none flex-wrap items-center gap-2">
                  {confirmUserId === ban.userId ? (
                    <>
                      <span className="text-sm text-text-secondary">{t('adminSettings.bans.confirm', { name })}</span>
                      <Button size="sm" variant="primary" onClick={() => void lift(ban)} disabled={busy} autoFocus>
                        {t('adminSettings.bans.lift')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmUserId(null)} disabled={busy}>
                        {t('common.cancel')}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => setConfirmUserId(ban.userId)}
                      disabled={busyUserId !== null}
                      aria-label={t('adminSettings.bans.liftAria', { name })}
                    >
                      {t('adminSettings.bans.lift')}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
