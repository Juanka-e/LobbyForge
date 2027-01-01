'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import type { BotJson } from '@/lib/bots/admin';
import {
  getBotChannelAccess,
  getBotEventEndpoint,
  listBotCommands,
  patchBotCommand,
  putBotChannelAccess,
  reenableBotEventEndpoint,
  removeBotEventEndpoint,
  type AccessChannel,
  type BotChannelAccess,
  type BotCommandInfo,
  type BotEventEndpoint,
  type ChannelAccessMode,
  type RequestFailure,
} from '@/lib/bots/client-api';
import { describeFailure } from './api-client';
import { Button } from '@/components/ui/Button';
import { Checkbox, Radio, Switch } from '@/components/ui/Controls';
import { Badge, Notice as NoticeBox } from '@/components/ui/Page';
import { hintClass } from '@/components/ui/styles';

/**
 * Bot API v2 settings for one custom bot (docs/BOT_API_V2.md §7):
 * - Channel access — every eligible channel (the v1 rule) or exactly the
 *   chosen ones. Role-gated channels can only be granted by someone who
 *   may (the server decides; the page explains).
 * - Commands — what the bot registered, with enable/disable and a channel
 *   restriction per command.
 * - Event endpoint — where the instance delivers the bot's events, and
 *   why deliveries stopped; a manager can remove it. Its signing secret is
 *   shown to the BOT through the API when it sets the URL, never here. One
 *   switched off by a token change cannot be turned back on here — the bot
 *   sets it again with its new token (BOT-002).
 *
 * Collapsed by default and loaded when opened: most bots never need it.
 */

type Notice = { tone: 'success' | 'danger'; text: string } | null;

/** Core permission codes with a label in the catalogue (`hub.servers.permission.<code>`). */
const CORE_PERMISSION_LABELS = new Set([
  'administrator',
  'manage_server',
  'manage_channels',
  'manage_roles',
  'kick_members',
  'ban_members',
  'create_invite',
  'send_messages',
  'manage_messages',
  'add_reactions',
  'connect_voice',
  'speak',
  'mute_members',
  'deafen_members',
  'view_audit_log',
  'start_activity',
]);

function corePermissionLabel(t: Translator, code: string): string {
  return CORE_PERMISSION_LABELS.has(code) ? t(`hub.servers.permission.${code}`) : code;
}

function formatDate(t: Translator, iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(t.locale, { dateStyle: 'medium', timeStyle: 'short' });
}

function failureText(t: Translator, failure: RequestFailure): string {
  if (failure.code === 'network') return t('bots.error.network');
  if (failure.code === 'bad_response') return t('botAdmin.error.unexpected');
  return describeFailure(t, failure.status, failure.body as Parameters<typeof describeFailure>[2]);
}

const subsectionTitle = 'text-sm font-semibold text-text-primary';

export function BotIntegrations({
  bot,
  serverId,
  canMutate,
  fallbackChannels,
}: {
  bot: BotJson;
  serverId: string;
  canMutate: boolean;
  /** Ungated text channels from the page, used if the route does not list channels. */
  fallbackChannels: Array<{ id: string; name: string }>;
}) {
  const t = useT();
  const panelId = useId();
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="-ml-1 flex items-center gap-1 rounded-md px-1 py-1 text-left text-sm font-medium text-text-secondary transition-colors duration-150 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="material-symbols-outlined text-[20px]" aria-hidden>
          {open ? 'expand_less' : 'expand_more'}
        </span>
        {t('botAdmin.toggle')}
      </button>
      {open ? (
        <div id={panelId} className="mt-3 grid gap-7 border-l-2 border-border-subtle pl-4 sm:ml-2 sm:pl-5">
          <BotIntegrationsBody bot={bot} serverId={serverId} canMutate={canMutate} fallbackChannels={fallbackChannels} />
        </div>
      ) : null}
    </div>
  );
}

function BotIntegrationsBody({
  bot,
  serverId,
  canMutate,
  fallbackChannels,
}: {
  bot: BotJson;
  serverId: string;
  canMutate: boolean;
  fallbackChannels: Array<{ id: string; name: string }>;
}) {
  const t = useT();
  const [access, setAccess] = useState<BotChannelAccess | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getBotChannelAccess(serverId, bot.id).then((result) => {
      if (cancelled) return;
      if (result.ok) setAccess(result.data);
      else setAccessError(failureText(t, result));
    });
    return () => {
      cancelled = true;
    };
  }, [serverId, bot.id, t]);

  const channels: AccessChannel[] =
    access?.channels ??
    fallbackChannels.map((c) => ({ id: c.id, name: c.name, roleGated: false, grantable: true, reachable: null }));
  // What the bot reaches now — as the route says, else the chosen channels
  // or every ungated one.
  const reachable = channels.filter((c) =>
    c.reachable !== null ? c.reachable : access?.mode === 'selected' ? access.channelIds.includes(c.id) : !c.roleGated
  );

  return (
    <>
      <ChannelAccessSection
        bot={bot}
        serverId={serverId}
        canMutate={canMutate}
        access={access}
        loadError={accessError}
        channels={channels}
        onSaved={setAccess}
      />
      <CommandsSection bot={bot} serverId={serverId} canMutate={canMutate} reachable={reachable} />
      <EventEndpointSection bot={bot} serverId={serverId} canMutate={canMutate} />
    </>
  );
}

/** What came of the last action, next to or under its buttons. */
function ResultLine({ notice, className = '' }: { notice: Notice; className?: string }) {
  if (!notice) return null;
  const danger = notice.tone === 'danger';
  return (
    <p
      role={danger ? 'alert' : 'status'}
      className={`flex items-start gap-1.5 text-[0.8125rem] leading-5 ${danger ? 'text-danger' : 'text-text-secondary'} ${className}`}
    >
      <span className={`material-symbols-outlined text-[18px] ${danger ? '' : 'text-success'}`} aria-hidden>
        {danger ? 'error' : 'check_circle'}
      </span>
      <span>{notice.text}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------

function ChannelAccessSection({
  bot,
  serverId,
  canMutate,
  access,
  loadError,
  channels,
  onSaved,
}: {
  bot: BotJson;
  serverId: string;
  canMutate: boolean;
  access: BotChannelAccess | null;
  loadError: string | null;
  channels: AccessChannel[];
  onSaved: (access: BotChannelAccess) => void;
}) {
  const t = useT();
  const titleId = useId();
  const [mode, setMode] = useState<ChannelAccessMode>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    if (!access) return;
    setMode(access.mode);
    setSelected(access.channelIds);
  }, [access]);

  const dirty =
    access !== null &&
    (mode !== access.mode ||
      (mode === 'selected' &&
        (selected.length !== access.channelIds.length || selected.some((id) => !access.channelIds.includes(id)))));
  const empty = mode === 'selected' && selected.length === 0;
  const disabled = !canMutate || saving || access === null;

  // Any edit makes the last notice stale: "Saved" next to "Choose at least
  // one channel." read as if the empty selection had been saved.
  function changeMode(next: ChannelAccessMode) {
    setNotice(null);
    setMode(next);
  }
  function toggleChannel(channelId: string, checked: boolean) {
    setNotice(null);
    setSelected((current) => (checked ? [...current, channelId] : current.filter((id) => id !== channelId)));
  }

  async function save() {
    setSaving(true);
    setNotice(null);
    const result = await putBotChannelAccess(serverId, bot.id, { mode, channelIds: selected });
    setSaving(false);
    if (!result.ok) {
      const text =
        result.code === 'cannot_grant_channel'
          ? t('botAdmin.access.notGrantableError')
          : result.code === 'cannot_change_hidden_access'
            ? t('botAdmin.access.hiddenError')
            : result.code === 'invalid_channel'
              ? t('botAdmin.access.invalidChannel')
              : failureText(t, result);
      setNotice({ tone: 'danger', text });
      return;
    }
    onSaved(result.data);
    setNotice({ tone: 'success', text: t('botAdmin.access.saved', { name: bot.name }) });
  }

  return (
    <section aria-labelledby={titleId} data-testid="bot-channel-access">
      <h4 id={titleId} className={subsectionTitle}>
        {t('botAdmin.access.title')}
      </h4>
      <p className={`mt-0.5 ${hintClass}`}>{t('botAdmin.access.intro')}</p>

      {loadError ? <div className="mt-3"><NoticeBox tone="danger">{loadError}</NoticeBox></div> : null}
      {!access && !loadError ? <p className="mt-3 text-sm text-text-muted">{t('common.loading')}</p> : null}

      {access ? (
        <>
          <fieldset className="mt-3 grid gap-2">
            <legend className="sr-only">{t('botAdmin.access.title')}</legend>
            {(['all', 'selected'] as const).map((value) => (
              <Radio
                key={value}
                name={`${titleId}-mode`}
                value={value}
                label={value === 'all' ? t('botAdmin.access.all') : t('botAdmin.access.selected')}
                hint={value === 'all' ? t('botAdmin.access.allHint') : t('botAdmin.access.selectedHint')}
                checked={mode === value}
                disabled={disabled}
                onSelect={() => changeMode(value)}
              />
            ))}
          </fieldset>

          {access.hiddenGrantCount > 0 ? (
            <p className={`mt-2 flex items-start gap-1.5 ${hintClass}`}>
              <span className="material-symbols-outlined mt-0.5 text-[16px]" aria-hidden>lock</span>
              {t('botAdmin.access.hiddenGrants', { count: access.hiddenGrantCount })}
            </p>
          ) : null}

          {mode === 'selected' ? (
            <fieldset className="ml-[1.875rem] mt-2">
              <legend className="sr-only">{t('botAdmin.access.channelsLegend')}</legend>
              {channels.length === 0 ? (
                <p className="text-sm text-text-muted">{t('botAdmin.access.noChannels')}</p>
              ) : (
                <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  {channels.map((channel) => {
                    const checked = selected.includes(channel.id);
                    // Only Manage Channels may ADD a private channel; one it already has
                    // can be kept or removed by any bot manager.
                    const locked = !channel.grantable && !(access?.channelIds ?? []).includes(channel.id);
                    return (
                      <li key={channel.id}>
                        <Checkbox
                          label={`#${channel.name}`}
                          hint={channel.roleGated ? (locked ? t('botAdmin.access.gatedLocked') : t('botAdmin.access.gated')) : undefined}
                          checked={checked}
                          disabled={disabled || locked}
                          onChange={(next) => toggleChannel(channel.id, next)}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
              {empty ? <p className="mt-2 text-[0.8125rem] leading-5 text-danger">{t('botAdmin.access.chooseOne')}</p> : null}
            </fieldset>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button size="sm" variant="primary" onClick={() => void save()} disabled={disabled || !dirty || empty}>
              {saving ? t('bots.working') : t('botAdmin.access.save')}
            </Button>
            <ResultLine notice={notice} />
          </div>
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------

function CommandsSection({
  bot,
  serverId,
  canMutate,
  reachable,
}: {
  bot: BotJson;
  serverId: string;
  canMutate: boolean;
  reachable: AccessChannel[];
}) {
  const t = useT();
  const titleId = useId();
  const [commands, setCommands] = useState<BotCommandInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditingState] = useState<{ id: string; all: boolean; channelIds: string[] } | null>(null);
  const hasPermission = bot.permissions.includes('slash_commands');
  // Editing a command's channels makes the last notice stale (see ChannelAccessSection).
  function setEditing(next: { id: string; all: boolean; channelIds: string[] } | null) {
    setNotice(null);
    setEditingState(next);
  }

  const load = useCallback(() => {
    setLoadError(null);
    void listBotCommands(serverId, bot.id).then((result) => {
      if (result.ok) setCommands(result.data);
      else setLoadError(failureText(t, result));
    });
  }, [serverId, bot.id, t]);

  useEffect(() => {
    load();
  }, [load]);

  async function patch(command: BotCommandInfo, body: { enabled?: boolean; channelIds?: string[] | null }, done: string) {
    setBusyId(command.id);
    setNotice(null);
    const result = await patchBotCommand(serverId, bot.id, command.id, body);
    setBusyId(null);
    if (!result.ok) {
      setNotice({ tone: 'danger', text: failureText(t, result) });
      return false;
    }
    setCommands((current) => current?.map((c) => (c.id === command.id ? result.data : c)) ?? null);
    setNotice({ tone: 'success', text: done });
    return true;
  }

  /** Where the bot itself lets the command run: its reachable channels, narrowed by its own list. */
  const botChannels = (command: BotCommandInfo) =>
    command.channelIds ? reachable.filter((c) => command.channelIds!.includes(c.id)) : reachable;
  function channelSummary(command: BotCommandInfo): string {
    if (!command.channelIds && !command.adminChannelIds) return t('botAdmin.commands.everyChannel');
    // Both lists apply: the bot's own and the managers'.
    const names = botChannels(command)
      .filter((c) => !command.adminChannelIds || command.adminChannelIds.includes(c.id))
      .map((c) => c.name);
    if (names.length === 0) return t('botAdmin.commands.noReachableChannel');
    return names.map((n) => `#${n}`).join(', ');
  }

  return (
    <section aria-labelledby={titleId} data-testid="bot-commands">
      <h4 id={titleId} className={subsectionTitle}>
        {t('botAdmin.commands.title')}
      </h4>
      <p className={`mt-0.5 ${hintClass}`}>{t('botAdmin.commands.intro')}</p>
      {!hasPermission ? (
        <p className="mt-2 text-[0.8125rem] leading-5 text-text-secondary">{t('botAdmin.commands.needsPermission')}</p>
      ) : null}

      {loadError ? (
        <NoticeBox tone="danger" className="mt-3">
          <span className="mr-3">{loadError}</span>
          <Button size="sm" onClick={load}>
            {t('botAdmin.retry')}
          </Button>
        </NoticeBox>
      ) : null}
      {commands === null && !loadError ? <p className="mt-3 text-sm text-text-muted">{t('common.loading')}</p> : null}
      {commands && commands.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">
          {t('botAdmin.commands.empty')}
        </p>
      ) : null}

      {commands && commands.length > 0 ? (
        <ul className="mt-2 divide-y divide-border-subtle" aria-label={t('botAdmin.commands.listLabel', { name: bot.name })}>
          {commands.map((command) => {
            const isEditing = editing?.id === command.id;
            const busy = busyId === command.id;
            return (
              <li key={command.id} data-testid="bot-command" className="py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-mono text-sm font-semibold text-text-primary">/{command.name}</span>
                      <span className="text-sm text-text-secondary">{command.description}</span>
                    </p>
                    <p className={`mt-0.5 ${hintClass}`}>
                      {t('botAdmin.commands.options', { count: command.options.length })}
                      {' · '}
                      {channelSummary(command)}
                      {command.requiredPermission
                        ? ` · ${t('botAdmin.commands.requires', { permission: corePermissionLabel(t, command.requiredPermission) })}`
                        : null}
                    </p>
                  </div>
                  {isEditing ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!canMutate || busy}
                      onClick={() =>
                        setEditing({ id: command.id, all: !command.adminChannelIds, channelIds: command.adminChannelIds ?? [] })
                      }
                    >
                      {t('botAdmin.commands.editChannels')}
                    </Button>
                  )}
                  <Switch
                    checked={command.enabled}
                    disabled={!canMutate || busy}
                    label={t('botAdmin.commands.toggle', { command: command.name })}
                    onChange={(value) =>
                      void patch(
                        command,
                        { enabled: value },
                        value
                          ? t('botAdmin.commands.enabledNotice', { command: command.name })
                          : t('botAdmin.commands.disabledNotice', { command: command.name })
                      )
                    }
                  />
                </div>

                {isEditing ? (
                  <fieldset className="mt-3 border-l-2 border-border-strong pl-4">
                    <legend className="sr-only">{t('botAdmin.commands.channelsLegend', { command: command.name })}</legend>
                    <Radio
                      name={`${titleId}-${command.id}`}
                      label={t('botAdmin.commands.everyChannel')}
                      checked={editing.all}
                      onSelect={() => setEditing({ ...editing, all: true })}
                    />
                    <Radio
                      name={`${titleId}-${command.id}`}
                      label={t('botAdmin.commands.onlyThese')}
                      checked={!editing.all}
                      onSelect={() => setEditing({ ...editing, all: false })}
                    />
                    {!editing.all ? (
                      <ul className="ml-[1.875rem] mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                        {botChannels(command).map((channel) => (
                          <li key={channel.id}>
                            <Checkbox
                              label={`#${channel.name}`}
                              checked={editing.channelIds.includes(channel.id)}
                              onChange={(checked) =>
                                setEditing({
                                  ...editing,
                                  channelIds: checked
                                    ? [...editing.channelIds, channel.id]
                                    : editing.channelIds.filter((id) => id !== channel.id),
                                })
                              }
                            />
                          </li>
                        ))}
                        {botChannels(command).length === 0 ? (
                          <li className="text-sm text-text-muted">{t('botAdmin.access.noChannels')}</li>
                        ) : null}
                      </ul>
                    ) : null}
                    {!editing.all && editing.channelIds.length === 0 ? (
                      <p className="mt-2 text-[0.8125rem] leading-5 text-danger">{t('botAdmin.access.chooseOne')}</p>
                    ) : null}
                    <div className="mt-3 flex gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy || (!editing.all && editing.channelIds.length === 0)}
                        onClick={async () => {
                          const ok = await patch(
                            command,
                            { channelIds: editing.all ? null : editing.channelIds },
                            t('botAdmin.commands.channelsSaved', { command: command.name })
                          );
                          // Close the editor but keep the "saved" notice.
                          if (ok) setEditingState(null);
                        }}
                      >
                        {t('common.save')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </fieldset>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <ResultLine notice={notice} className="mt-3" />
    </section>
  );
}

// ---------------------------------------------------------------------------

/** A token rotate / revoke switched the endpoint off: only the bot may set it again (BOT-002). */
const TOKEN_CHANGED_REASON = 'token_changed';

/** Reasons the delivery worker gives for switching an endpoint off. */
function disabledReasonText(t: Translator, reason: string): string {
  switch (reason) {
    case 'too_many_failures':
    case 'consecutive_failures':
    case 'failures':
      return t('botAdmin.endpoint.reason.failures');
    case 'unsafe_address':
    case 'ssrf':
    case 'private_address':
      return t('botAdmin.endpoint.reason.unsafe');
    case 'manual':
      return t('botAdmin.endpoint.reason.manual');
    case TOKEN_CHANGED_REASON:
      return t('botAdmin.endpoint.reason.tokenChanged');
    default:
      return reason;
  }
}

function EventEndpointSection({ bot, serverId, canMutate }: { bot: BotJson; serverId: string; canMutate: boolean }) {
  const t = useT();
  const titleId = useId();
  const confirmId = useId();
  const [endpoint, setEndpoint] = useState<BotEventEndpoint | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const hasPermission = bot.permissions.includes('receive_events');
  const tokenChanged = endpoint?.disabledReason === TOKEN_CHANGED_REASON;

  useEffect(() => {
    let cancelled = false;
    void getBotEventEndpoint(serverId, bot.id).then((result) => {
      if (cancelled) return;
      if (result.ok) setEndpoint(result.data.endpoint);
      else setLoadError(failureText(t, result));
    });
    return () => {
      cancelled = true;
    };
  }, [serverId, bot.id, t]);

  async function reenable() {
    setBusy(true);
    setNotice(null);
    const result = await reenableBotEventEndpoint(serverId, bot.id);
    setBusy(false);
    if (!result.ok) {
      const text = result.code === 'endpoint_token_changed' ? t('botAdmin.endpoint.tokenChangedError') : failureText(t, result);
      return setNotice({ tone: 'danger', text });
    }
    setEndpoint(result.data.endpoint);
    setNotice({ tone: 'success', text: t('botAdmin.endpoint.reenabled') });
  }

  async function remove() {
    setBusy(true);
    setNotice(null);
    const result = await removeBotEventEndpoint(serverId, bot.id);
    setBusy(false);
    setConfirmingRemove(false);
    // Already gone (404) is what the manager wanted too.
    if (!result.ok && result.status !== 404) return setNotice({ tone: 'danger', text: failureText(t, result) });
    setEndpoint(null);
    setNotice({ tone: 'success', text: t('botAdmin.endpoint.removed') });
  }

  return (
    <section aria-labelledby={titleId} data-testid="bot-event-endpoint">
      <h4 id={titleId} className={subsectionTitle}>
        {t('botAdmin.endpoint.title')}
      </h4>
      <p className={`mt-0.5 ${hintClass}`}>{t('botAdmin.endpoint.intro')}</p>
      {!hasPermission ? <p className="mt-2 text-[0.8125rem] leading-5 text-text-secondary">{t('botAdmin.endpoint.needsPermission')}</p> : null}

      {loadError ? <div className="mt-3"><NoticeBox tone="danger">{loadError}</NoticeBox></div> : null}
      {endpoint === undefined && !loadError ? <p className="mt-3 text-sm text-text-muted">{t('common.loading')}</p> : null}
      {endpoint === null ? (
        <p className="mt-3 text-sm text-text-muted">
          {t('botAdmin.endpoint.none')}
        </p>
      ) : null}

      {endpoint ? (
        <div className="mt-3">
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-text-muted">{t('botAdmin.endpoint.url')}</dt>
            <dd className="break-all font-mono text-[0.8125rem] text-text-primary">{endpoint.url}</dd>

            <dt className="text-text-muted">{t('botAdmin.endpoint.status')}</dt>
            <dd>
              <span data-testid="endpoint-status">
                <Badge tone={endpoint.enabled ? 'success' : 'danger'} icon={endpoint.enabled ? 'check_circle' : 'block'}>
                  {endpoint.enabled ? t('botAdmin.endpoint.active') : t('botAdmin.endpoint.disabled')}
                </Badge>
              </span>
            </dd>

            <dt className="text-text-muted">{t('botAdmin.endpoint.lastDelivery')}</dt>
            <dd className="text-text-primary">{formatDate(t, endpoint.lastDeliveryAt) ?? t('botAdmin.endpoint.never')}</dd>

            <dt className="text-text-muted">{t('botAdmin.endpoint.lastStatus')}</dt>
            <dd className="text-text-primary">
              {endpoint.lastStatus === null
                ? '—'
                : endpoint.lastStatus === 0
                  ? t('botAdmin.endpoint.noResponse')
                  : t('botAdmin.endpoint.httpStatus', { status: endpoint.lastStatus })}
            </dd>

            <dt className="text-text-muted">{t('botAdmin.endpoint.failures')}</dt>
            <dd className={endpoint.failureCount > 0 ? 'text-danger' : 'text-text-primary'}>
              {endpoint.failureCount.toLocaleString(t.locale)}
            </dd>

            {endpoint.events.length > 0 ? (
              <>
                <dt className="text-text-muted">{t('botAdmin.endpoint.events')}</dt>
                <dd className="flex flex-wrap gap-1">
                  {endpoint.events.map((event) => (
                    <Badge key={event} className="font-mono">
                      {event}
                    </Badge>
                  ))}
                </dd>
              </>
            ) : null}

            {endpoint.disabledReason ? (
              <>
                <dt className="text-text-muted">{t('botAdmin.endpoint.reasonLabel')}</dt>
                <dd className="text-danger">{disabledReasonText(t, endpoint.disabledReason)}</dd>
              </>
            ) : null}
          </dl>

          {!endpoint.enabled && tokenChanged ? (
            <p className={`mt-3 ${hintClass}`} data-testid="endpoint-token-changed">
              {t('botAdmin.endpoint.tokenChangedHint')}
            </p>
          ) : null}
          {!endpoint.enabled && !tokenChanged ? <p className={`mt-3 ${hintClass}`}>{t('botAdmin.endpoint.reenableHint')}</p> : null}

          {confirmingRemove ? (
            <p id={confirmId} className="mt-3 text-sm text-text-primary">
              {t('botAdmin.endpoint.removeConfirm')}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {confirmingRemove ? (
              <>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void remove()}
                  disabled={!canMutate || busy}
                  aria-describedby={confirmId}
                >
                  {busy ? t('bots.working') : t('botAdmin.endpoint.removeConfirmAction')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmingRemove(false)} disabled={busy}>
                  {t('common.cancel')}
                </Button>
              </>
            ) : (
              <>
                {!endpoint.enabled && !tokenChanged ? (
                  <Button size="sm" variant="primary" onClick={() => void reenable()} disabled={!canMutate || busy}>
                    {busy ? t('bots.working') : t('botAdmin.endpoint.reenable')}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  onClick={() => {
                    setNotice(null);
                    setConfirmingRemove(true);
                  }}
                  disabled={!canMutate || busy}
                >
                  {t('botAdmin.endpoint.remove')}
                </Button>
              </>
            )}
          </div>
        </div>
      ) : null}

      <ResultLine notice={notice} className="mt-3" />
    </section>
  );
}
