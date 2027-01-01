'use client';

import Link from 'next/link';
import type { Route } from 'next';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Hint, Notice } from '@/components/ui/Page';
import { linkClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { runStatus } from './run-labels';

type UpdateAction = 'dry-run' | 'apply' | 'rollback';

interface UpdateResponse {
  error?: string;
  policy?: { mode: string; allowed: boolean; failures: string[] };
  execution?: { status: string; failures: string[] };
  updateRun?: { id: string; status: string };
}

/**
 * Update from the browser, on servers that allow it
 * (`LOBBYFORGE_UPDATE_EXECUTION_ENABLED`). The API holds the real gates:
 * maintenance mode, a verified signature, a verified backup, confirmation.
 * What is missing is named here before the buttons can be used.
 */
export default function UpdateControls({
  majorUpgrade,
  maintenanceMode,
  signatureVerified,
  executionEnabled,
}: {
  majorUpgrade: boolean;
  maintenanceMode: boolean;
  signatureVerified: boolean;
  executionEnabled: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [loading, setLoading] = useState<UpdateAction | null>(null);
  const [result, setResult] = useState<UpdateResponse | null>(null);
  const [asking, setAsking] = useState<'apply' | 'rollback' | null>(null);

  const missing = [
    executionEnabled ? null : t('admin.updates.gateExecution', { env: 'LOBBYFORGE_UPDATE_EXECUTION_ENABLED' }),
    maintenanceMode ? null : t('admin.updates.gateMaintenance'),
    signatureVerified ? null : t('admin.updates.gateSignature'),
  ].filter((entry): entry is string => entry !== null);

  async function run(action: UpdateAction) {
    setLoading(action);
    setResult(null);
    try {
      const response = await fetch('/api/admin/updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, adminConfirmed: true, majorConfirmed: true, execute: action !== 'dry-run' }),
      });
      const body = (await response.json().catch(() => null)) as UpdateResponse | null;
      // A refused run says what it was missing (`policy.failures`); its `error` is a developer's sentence.
      setResult(response.ok && body ? body : { ...body, error: t('admin.updates.requestFailed') });
      router.refresh();
    } catch {
      setResult({ error: t('admin.updates.requestFailed') });
    } finally {
      setLoading(null);
      setAsking(null);
    }
  }

  const failures = result ? [...(result.policy?.failures ?? []), ...(result.execution?.failures ?? [])] : [];

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <Button icon="fact_check" onClick={() => void run('dry-run')} disabled={loading !== null}>
          {loading === 'dry-run' ? t('admin.updates.working') : t('admin.updates.dryRun')}
        </Button>
        <Button variant="primary" icon="upgrade" onClick={() => setAsking('apply')} disabled={loading !== null || missing.length > 0}>
          {t('admin.updates.upgrade')}
        </Button>
        <Button variant="danger" icon="restore" onClick={() => setAsking('rollback')} disabled={loading !== null || missing.length > 0}>
          {t('admin.updates.rollback')}
        </Button>
      </div>

      {missing.length > 0 ? (
        <div className="mt-3">
          <Hint>{t('admin.updates.gatesHeading')}</Hint>
          <ul className="mt-1 list-disc pl-5 text-[0.8125rem] leading-6 text-text-secondary">
            {missing.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result ? (
        <Notice
          tone={result.error || result.execution?.status === 'failed' ? 'danger' : failures.length > 0 ? 'warning' : 'success'}
          role="status"
          className="mt-4"
        >
          <p>{result.error ?? t('admin.updates.result', { status: runStatus(t, result.execution?.status ?? result.updateRun?.status ?? 'planned').label })}</p>
          {failures.length > 0 ? (
            <ul className="mt-1 list-disc pl-5 text-[0.8125rem] leading-6" lang="en">
              {failures.map((failure) => (
                <li key={failure}>{failure}</li>
              ))}
            </ul>
          ) : null}
          {result.updateRun ? (
            <Link href={`/admin/updates/${result.updateRun.id}` as Route} className={`mt-1 inline-block ${linkClass}`}>
              {t('admin.updates.viewRun')}
            </Link>
          ) : null}
        </Notice>
      ) : null}

      {asking ? (
        <ConfirmDialog
          title={t(asking === 'apply' ? 'admin.updates.confirmUpgrade' : 'admin.updates.confirmRollback')}
          confirmLabel={t(asking === 'apply' ? 'admin.updates.upgrade' : 'admin.updates.rollback')}
          danger={asking === 'rollback'}
          busy={loading !== null}
          onConfirm={() => void run(asking)}
          onClose={() => setAsking(null)}
        >
          {t(asking === 'apply' ? (majorUpgrade ? 'admin.updates.confirmUpgradeMajor' : 'admin.updates.confirmUpgradeBody') : 'admin.updates.confirmRollbackBody')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
