import type { Tone } from '@/components/ui/Page';
import type { Translator } from '@/lib/i18n/core';

/*
 * Words for the enum values of an update run. Version strings, commands and
 * the worker's own messages stay as sent; a value with no label (a status
 * added later) shows as-is.
 */
const STATUS: Record<string, { key: string; tone: Tone }> = {
  planned: { key: 'admin.updates.status.planned', tone: 'neutral' },
  locked: { key: 'admin.updates.status.locked', tone: 'warning' },
  blocked: { key: 'admin.updates.status.blocked', tone: 'warning' },
  running: { key: 'admin.updates.status.running', tone: 'info' },
  succeeded: { key: 'admin.updates.status.succeeded', tone: 'success' },
  rolled_back: { key: 'admin.updates.status.rolled_back', tone: 'success' },
  failed: { key: 'admin.updates.status.failed', tone: 'danger' },
};

const ACTION: Record<string, string> = {
  'dry-run': 'admin.updates.action.dryRun',
  apply: 'admin.updates.action.apply',
  rollback: 'admin.updates.action.rollback',
};

export function runStatus(t: Translator, status: string): { label: string; tone: Tone } {
  const known = Object.hasOwn(STATUS, status) ? STATUS[status]! : null;
  return known ? { label: t(known.key), tone: known.tone } : { label: status, tone: 'neutral' };
}

export function runAction(t: Translator, action: string): string {
  return Object.hasOwn(ACTION, action) ? t(ACTION[action]!) : action;
}
