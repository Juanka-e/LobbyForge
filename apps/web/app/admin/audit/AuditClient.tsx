'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { SearchInput, Select } from '@/components/ui/Controls';
import { EmptyState, Notice, PageHeader } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import { relativeTime } from '@/lib/relative-time';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import { rich } from '@/lib/i18n/rich';
import { auditActionLabelKey } from '@/lib/audit-action-labels';
import {
  VOICE_SECURITY_ACTIONS,
  auditEventSummary,
  auditEventSummaryText,
  auditTargetLabel,
  type AuditEntryView,
} from '@/lib/audit-event-summary';

export type { AuditEntryView };

type Category =
  | 'all'
  | 'moderation'
  | 'voice'
  | 'roles'
  | 'invites'
  | 'channels'
  | 'messages'
  | 'activities'
  | 'system'
  | 'other';

const CATEGORY_LABEL_KEYS: Record<Category, string> = {
  all: 'admin.audit.category.all',
  moderation: 'admin.audit.category.moderation',
  voice: 'admin.audit.category.voice',
  roles: 'admin.audit.category.roles',
  invites: 'admin.audit.category.invites',
  channels: 'admin.audit.category.channels',
  messages: 'admin.audit.category.messages',
  activities: 'admin.audit.category.activities',
  system: 'admin.audit.category.system',
  other: 'admin.audit.category.other',
};

function actionLabel(t: Translator, action: string): string {
  const key = auditActionLabelKey(action);
  return key ? t(key) : describeAction(action).actionLabel;
}

const FILTERS: Category[] = [
  'all',
  'moderation',
  'voice',
  'roles',
  'invites',
  'channels',
  'messages',
  'activities',
  'system',
  'other',
];

/** Rows drawn at once; the rest wait for "Show more". */
const PAGE = 50;

export default function AuditClient({
  entries,
  loadFailed = false,
}: {
  entries: AuditEntryView[];
  loadFailed?: boolean;
}) {
  const t = useT();
  const systemActor = t('admin.audit.systemActor');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category>('all');
  const [shown, setShown] = useState(PAGE);
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');

  const decorated = useMemo(
    () =>
      entries.map((entry) => ({
        ...entry,
        category: categorizeAction(entry.action),
        metadataText: stableJson(entry.metadata),
        summaryText: auditEventSummaryText(t, entry),
        timestamp: new Date(entry.createdAt).getTime(),
      })),
    [entries, t]
  );

  const counts = useMemo(() => {
    const next = new Map<Category, number>();
    for (const filter of FILTERS) next.set(filter, 0);
    next.set('all', decorated.length);
    for (const entry of decorated) {
      next.set(entry.category, (next.get(entry.category) ?? 0) + 1);
    }
    return next;
  }, [decorated]);

  const visibleEntries = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return decorated
      .filter((entry) => {
        if (category !== 'all' && entry.category !== category) return false;
        if (!normalizedQuery) return true;
        const haystack = [
          entry.action,
          actionLabel(t, entry.action),
          entry.actorName ?? systemActor,
          entry.targetType ?? '',
          entry.targetId ?? '',
          entry.targetName ?? '',
          entry.channelName ?? '',
          entry.summaryText,
          entry.metadataText,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      })
      .sort((a, b) => (sort === 'newest' ? b.timestamp - a.timestamp : a.timestamp - b.timestamp));
  }, [category, decorated, query, sort, systemActor, t]);

  function exportCsv() {
    const rows = visibleEntries.map((entry) => [
      entry.createdAt,
      entry.actorName ?? systemActor,
      entry.action,
      t(CATEGORY_LABEL_KEYS[entry.category]),
      entry.targetType ?? '',
      entry.targetId ?? '',
      entry.targetName ?? '',
      entry.summaryText,
      entry.metadataText,
    ]);
    const csv = [
      ['created_at', 'actor', 'action', 'category', 'target_type', 'target_id', 'target_name', 'summary', 'metadata'],
      ...rows,
    ]
      .map((row) => row.map(formatCsvCell).join(','))
      .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <PageHeader
        title={t('admin.audit.title')}
        description={t('admin.audit.intro')}
        actions={
          <Button icon="download" onClick={exportCsv} disabled={visibleEntries.length === 0}>
            {t('admin.audit.exportCsv')}
          </Button>
        }
      />

      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('admin.audit.loadError')}
        </Notice>
      ) : null}

      {entries.length > 0 ? (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <SearchInput
              label={t('admin.audit.searchLabel')}
              placeholder={t('admin.audit.searchPlaceholder')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="flex-1 basis-full sm:basis-60"
            />
            <Select
              value={sort}
              onChange={(event) => setSort(event.target.value === 'oldest' ? 'oldest' : 'newest')}
              aria-label={t('admin.audit.sortLabel')}
              className="w-44 flex-none"
            >
              <option value="newest">{t('admin.audit.sortNewest')}</option>
              <option value="oldest">{t('admin.audit.sortOldest')}</option>
            </Select>
          </div>
          {/* Only the kinds there is something to show for. */}
          <div className="mb-4 flex flex-wrap gap-1" role="group" aria-label={t('admin.audit.filterLabel')}>
            {FILTERS.filter((filter) => filter === 'all' || filter === category || (counts.get(filter) ?? 0) > 0).map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={filter === category}
                onClick={() => {
                  setCategory(filter);
                  setShown(PAGE);
                }}
                className={`h-8 rounded-lg px-3 text-[0.8125rem] font-medium tabular-nums transition-colors duration-150 ${FOCUS_RING} ${
                  filter === category
                    ? 'bg-surface-container-high text-text-primary'
                    : 'text-text-secondary hover:bg-surface-container hover:text-text-primary'
                }`}
              >
                {t(CATEGORY_LABEL_KEYS[filter])} ({counts.get(filter) ?? 0})
              </button>
            ))}
          </div>
        </>
      ) : null}

      {visibleEntries.length === 0 ? (
        loadFailed ? null : (
          <EmptyState icon="history" title={entries.length === 0 ? t('admin.audit.empty') : t('admin.audit.noMatch')} />
        )
      ) : (
        <div className="divide-y divide-border-subtle border-t border-border-subtle">
          {visibleEntries.slice(0, shown).map((entry) => (
            <AuditRow key={entry.id} entry={entry} />
          ))}
        </div>
      )}
      {visibleEntries.length > shown ? (
        <Button className="mt-4" onClick={() => setShown((count) => count + PAGE)}>
          {t('admin.audit.showMore')}
        </Button>
      ) : null}
    </>
  );
}

function AuditRow({
  entry,
}: {
  entry: AuditEntryView & { category: Category; metadataText: string; timestamp: number };
}) {
  const t = useT();
  const { icon, danger = false } = describeAction(entry.action);
  const targetKind = entry.targetType ? targetTypeLabel(t, entry.targetType) : null;
  // "user: Ayşe (0a1b2c3d…)". A bare id is shown for a person only (an
  // account that is gone); for anything else it tells nobody anything: the
  // search box and the CSV export have it.
  const targetText =
    entry.targetId && entry.targetName
      ? auditTargetLabel(t, entry)
      : entry.targetId && entry.targetType === 'user'
        ? truncate(entry.targetId, 24)
        : null;
  const target = targetKind && targetText ? `${targetKind}: ${targetText}` : null;
  const summary = renderSummary(t, entry);

  return (
    <article className="flex items-start gap-3 py-3">
      <span className={`material-symbols-outlined mt-0.5 text-[20px] ${danger ? 'text-danger' : 'text-text-muted'}`} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-6 text-text-secondary">
          <span className="font-medium text-text-primary">{entry.actorName ?? t('admin.audit.systemActor')}</span>{' '}
          <span>{actionLabel(t, entry.action)}</span>
        </p>
        {summary ? (
          <p className="text-pretty text-sm leading-6 text-text-secondary" data-testid="audit-summary">
            {summary}
          </p>
        ) : null}
        <p className="flex flex-wrap gap-x-1.5 text-[0.8125rem] leading-5 text-text-muted">
          <span>{t(CATEGORY_LABEL_KEYS[entry.category])}</span>
          {target ? (
            <>
              <span aria-hidden>·</span>
              <span title={entry.targetId ?? undefined}>{t('admin.audit.target', { target })}</span>
            </>
          ) : null}
        </p>
        {entry.metadataText !== '{}' ? (
          <details className="mt-1">
            <summary className={`w-fit cursor-pointer rounded-sm text-[0.8125rem] text-text-muted hover:text-text-primary ${FOCUS_RING}`}>
              {t('admin.audit.metadata')}
            </summary>
            <pre
              // Scrolls, so the keyboard has to reach it.
              tabIndex={0}
              className={`mt-1.5 max-h-56 overflow-auto rounded-lg border border-border-subtle bg-surface p-3 font-mono text-[0.8125rem] leading-5 text-text-secondary ${FOCUS_RING}`}
            >
              {entry.metadataText}
            </pre>
          </details>
        ) : null}
      </div>
      {/* The server formats in its own time zone; the browser's wins without a hydration error. */}
      <time
        dateTime={entry.createdAt}
        title={formatDateTime(entry.createdAt, t.locale)}
        className="flex-none text-[0.8125rem] leading-6 text-text-muted"
        suppressHydrationWarning
      >
        {relativeTime(entry.timestamp, t.locale)}
      </time>
    </article>
  );
}

/**
 * The row's one-line summary, names emphasised. Every piece of data — the
 * names, the channel, a quoted mime type — goes in as an element, never
 * through the text `rich()` scans for markers.
 */
function renderSummary(t: Translator, entry: AuditEntryView): ReactNode {
  const summary = auditEventSummary(t, entry);
  if (!summary) return null;
  const emphasis = (text: string) => <strong className="font-medium text-text-primary">{text}</strong>;
  return rich(t(summary.key, summary.params), {
    ...summary.slots,
    actor: emphasis(entry.actorName ?? t('admin.audit.systemActor')),
    target: emphasis(auditTargetLabel(t, entry)),
  });
}

function categorizeAction(action: string): Category {
  if (VOICE_SECURITY_ACTIONS.has(action)) return 'voice';
  if (action.startsWith('bot.moderation.')) return 'moderation';
  if (action.startsWith('bot.')) return 'system';
  if (action.startsWith('ban.') || action.startsWith('moderation.') || action === 'kick') {
    return 'moderation';
  }
  if (action.startsWith('role.') || action.startsWith('member.')) return 'roles';
  if (action.startsWith('invite.')) return 'invites';
  if (action.startsWith('channel.')) return 'channels';
  if (action.startsWith('message.')) return 'messages';
  if (action.startsWith('activity.')) return 'activities';
  if (action.startsWith('update.') || action.startsWith('server.') || action.startsWith('instance.')) return 'system';
  return 'other';
}

function describeAction(action: string): { icon: string; danger?: boolean; actionLabel: string } {
  if (action === 'voice.track_rejected') return { icon: 'gpp_bad', danger: true, actionLabel: action };
  if (action === 'voice.block_enforced') return { icon: 'block', danger: true, actionLabel: action };
  if (action === 'voice.disconnect') return { icon: 'call_end', actionLabel: action };
  if (action.startsWith('invite.')) return { icon: 'mail', actionLabel: action.replace('invite.', '') };
  if (action.startsWith('ban.') || action.startsWith('moderation.') || action === 'kick') {
    return { icon: 'security', danger: true, actionLabel: action.replace('moderation.', '') };
  }
  if (action.startsWith('role.') || action.startsWith('member.')) {
    return { icon: 'badge', actionLabel: action.replace('role.', 'role ').replace('member.', 'member ') };
  }
  if (action.startsWith('channel.')) return { icon: 'forum', actionLabel: action.replace('channel.', '') };
  if (action.startsWith('message.')) return { icon: 'chat', actionLabel: action.replace('message.', '') };
  if (action.startsWith('activity.')) return { icon: 'sports_esports', actionLabel: action.replace('activity.', '') };
  if (action.startsWith('update.') || action.startsWith('server.')) {
    return { icon: 'system_update', actionLabel: action.replace('update.', '').replace('server.', 'server ') };
  }
  return { icon: 'history', actionLabel: action };
}

function stableJson(value: Record<string, unknown>): string {
  return JSON.stringify(sortJson(value ?? {}), null, 2);
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, sortJson(nested)])
    );
  }
  return value;
}

function formatCsvCell(value: string): string {
  const neutralized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function formatDateTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale);
}

const TARGET_TYPES = ['bot', 'card_pack', 'channel', 'invite', 'membership', 'message', 'plugin', 'role', 'server', 'session', 'user'];

/** What an audit entry acted on, in words; an unknown type shows as written. */
function targetTypeLabel(t: Translator, type: string): string {
  return TARGET_TYPES.includes(type) ? t(`admin.audit.targetType.${type}`) : type;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}...` : s;
}
