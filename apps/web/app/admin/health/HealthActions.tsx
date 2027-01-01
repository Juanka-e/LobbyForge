'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { DoctorReport } from '@lobbyforge/core';
import { Button } from '@/components/ui/Button';
import { useT } from '@/lib/i18n/client';

/**
 * Client island for the two Doctor actions:
 *   - "Run Full Check" refreshes the server component so it re-runs
 *     collectDoctorReport() and renders fresh stats.
 *   - "Copy Health Summary" copies a plain-text summary to the clipboard.
 *
 * The rest of the health page stays a server component so the report is
 * always rendered from a live server-side probe, not a client fetch.
 */
export default function HealthActions({ report }: { report: DoctorReport }) {
  const t = useT();
  const router = useRouter();
  const [checking, startChecking] = useTransition();
  const [copied, setCopied] = useState(false);

  // Done when the server component has rendered again with the new report.
  const runCheck = () => startChecking(() => router.refresh());

  const copySummary = async () => {
    // Deliberately English: this is a diagnostic dump for bug reports and
    // support threads, and the check messages in it are English anyway.
    const lines = [
      `LobbyForge Health Summary`,
      `Generated: ${new Date(report.generatedAt).toISOString()}`,
      `Overall: ${report.ok ? 'OK' : 'Issues detected'}`,
      `Checks: ${report.summary.ok} ok / ${report.summary.warning} warnings / ${report.summary.critical} critical / ${report.summary.fatal} fatal`,
      `Uptime: ${report.uptimeSeconds}s`,
      `Capacity tier: ${report.capacity.tier}`,
      '',
      ...report.checks.map((c) => `[${c.level.toUpperCase()}] ${c.id}: ${c.message}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable (insecure context). Silently no-op.
    }
  };

  return (
    <>
      <Button icon={copied ? 'check' : 'content_copy'} onClick={() => void copySummary()}>
        {copied ? t('common.copied') : t('admin.health.copySummary')}
      </Button>
      <Button variant="primary" icon="refresh" onClick={runCheck} disabled={checking}>
        {checking ? t('admin.health.checking') : t('admin.health.runCheck')}
      </Button>
    </>
  );
}
