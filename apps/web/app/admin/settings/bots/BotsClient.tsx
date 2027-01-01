'use client';

import { useCallback, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import DeveloperDocsLink from '@/app/(developers)/developers/_components/DeveloperDocsLink';
import type { BotJson } from '@/lib/bots/admin';
import { CUSTOM_BOT_TYPE } from '@/lib/bots/catalog';
import { ModerationBotCard, WelcomeBotCard } from './BuiltInBots';
import { CustomBots } from './CustomBots';
import { Button } from '@/components/ui/Button';
import { Field, TextInput } from '@/components/ui/Controls';
import { Notice, PageHeader, Section } from '@/components/ui/Page';
import { Dialog } from './ui';

export default function BotsClient({
  serverId,
  serverName,
  initialBots,
  channels,
  loadFailed = false,
  canMutate,
}: {
  serverId: string;
  serverName: string;
  initialBots: BotJson[];
  channels: Array<{ id: string; name: string }>;
  loadFailed?: boolean;
  canMutate: boolean;
}) {
  const t = useT();
  const [bots, setBots] = useState(initialBots);
  const [reveal, setReveal] = useState<{ botName: string; token: string } | null>(null);

  const upsert = useCallback((bot: BotJson) => {
    setBots((current) =>
      current.some((b) => b.id === bot.id) ? current.map((b) => (b.id === bot.id ? bot : b)) : [...current, bot]
    );
  }, []);
  const remove = useCallback((botId: string) => {
    setBots((current) => current.filter((b) => b.id !== botId));
  }, []);

  const welcome = bots.find((b) => b.type === 'welcome') ?? null;
  const moderation = bots.find((b) => b.type === 'moderation') ?? null;
  const custom = bots.filter((b) => b.type === CUSTOM_BOT_TYPE);

  return (
    <>
      <PageHeader title={t('bots.title')} description={t('bots.subtitle')}>
        <DeveloperDocsLink topic="bots" />
      </PageHeader>

      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('bots.loadError')}
        </Notice>
      ) : null}

      <Section title={t('bots.builtin.title')} description={t('bots.builtin.intro')}>
        <div className="divide-y divide-border-subtle">
          <WelcomeBotCard
            bot={welcome}
            serverId={serverId}
            serverName={serverName}
            channels={channels}
            canMutate={canMutate}
            onSaved={upsert}
          />
          <ModerationBotCard
            bot={moderation}
            serverId={serverId}
            canMutate={canMutate}
            onSaved={upsert}
          />
        </div>
      </Section>

      <Section title={t('bots.custom.title')} description={t('bots.custom.intro')}>
        <CustomBots
          bots={custom}
          serverId={serverId}
          canMutate={canMutate}
          onChange={upsert}
          onRemoved={remove}
          onToken={setReveal}
          channels={channels}
        />
      </Section>

      {reveal ? <TokenDialog botName={reveal.botName} token={reveal.token} onClose={() => setReveal(null)} /> : null}
    </>
  );
}

/** The token, once. Closing the dialog is the last time anyone sees it. */
function TokenDialog({ botName, token, onClose }: { botName: string; token: string; onClose: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog
      title={t('bots.token.title', { name: botName })}
      onClose={onClose}
      footer={
        <>
          <Button icon="content_copy" onClick={() => void copy()}>
            {copied ? t('bots.token.copied') : t('bots.token.copy')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('bots.token.done')}
          </Button>
        </>
      }
    >
      <p className="mb-4">{t('bots.token.body')}</p>
      <Field label={t('bots.token.label')}>
        {(ids) => (
          <TextInput
            {...ids}
            readOnly
            data-autofocus
            data-testid="bot-token"
            value={token}
            onFocus={(event) => event.currentTarget.select()}
            className="font-mono text-xs"
          />
        )}
      </Field>
      <Notice tone="warning" className="mt-4">
        {t('bots.token.warning')}
      </Notice>
    </Dialog>
  );
}
