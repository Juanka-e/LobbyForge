import type { AlertLevel, DoctorCategory, DoctorReport } from '@lobbyforge/core';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { collectDoctorReport } from '@/lib/doctor';
import { resolveClientAddressFromHeaders } from '@/lib/security-headers';
import type { Translator } from '@/lib/i18n/core';
import { getTranslator } from '@/lib/i18n/server';
import SettingsShell from '@/app/SettingsShell';
import { Notice, PageHeader, Section, Stats } from '@/components/ui/Page';
import HealthActions from './HealthActions';

// Server component — re-fetch on each request so admins see live data.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('health', 'admin.health.metaTitle');
}

/**
 * Community Settings → Doctor & Health: the live Doctor report. What needs
 * attention comes first, then every check by area, then how many people
 * this machine can hold. Each request runs the checks again.
 */
export default async function HealthPage() {
  const access = await requireAdminSection('health');
  const t = await getTranslator();
  // INFRA-V-01: the admin's own address, as the app resolves it, is one
  // signal for the `client_address` check.
  const clientAddress = resolveClientAddressFromHeaders(await headers());
  const { report } = await collectDoctorReport({ clientAddress });

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <DoctorBody report={report} t={t} />
    </SettingsShell>
  );
}

const CATEGORY_LABEL_KEYS: Record<DoctorCategory, string> = {
  system: 'admin.health.category.system',
  network: 'admin.health.category.network',
  services: 'admin.health.category.services',
  media: 'admin.health.category.media',
};

const LEVEL_LABEL_KEYS: Record<AlertLevel, string> = {
  info: 'admin.health.level.info',
  warning: 'admin.health.level.warning',
  critical: 'admin.health.level.critical',
  fatal: 'admin.health.level.fatal',
};

/* The capacity profile's enum values come from `@lobbyforge/core`; the words for them are interface. */
const VIDEO_DEFAULT_LABEL_KEYS: Record<string, string> = {
  off: 'admin.health.videoDefault.off',
  'opt-in': 'admin.health.videoDefault.optIn',
  on: 'admin.health.videoDefault.on',
};

/** A label for an enum value, or the value itself when it has none. */
function labelFor(t: Translator, keys: Record<string, string>, value: string): string {
  const key = keys[value];
  return key ? t(key) : value;
}

const CATEGORY_ORDER: DoctorCategory[] = ['system', 'network', 'services', 'media'];

/** The checks' names by id (`lib/doctor.ts`); a check added later shows its id. */
const CHECK_LABEL_KEYS: Record<string, string> = Object.fromEntries(
  [
    'secure_origin',
    'trusted_proxy',
    'client_address',
    'image_storage',
    'cpu_count',
    'memory_free',
    'disk_usage',
    'load_average',
    'https',
    'udp_range',
    'turn_configured',
    'postgres',
    'redis',
    'livekit_signaling',
    'captcha',
    'mail',
  ].map((id) => [id, `admin.health.check.${id}`])
);

type Check = DoctorReport['checks'][number];

function DoctorBody({ report, t }: { report: DoctorReport; t: Translator }) {
  // The level decides, not `ok`: low memory or a filling disk warns while the
  // check still passes (`ok` also answers /api/doctor's status code).
  const attention = report.checks.filter((check) => check.level !== 'info');
  const groups = CATEGORY_ORDER.map((category) => ({
    category,
    checks: report.checks.filter((check) => check.category === category),
  })).filter((group) => group.checks.length > 0);
  const capacity = report.capacity;

  return (
    <>
      <PageHeader
        title={t('admin.health.title')}
        description={t('admin.health.generated', {
          date: new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(report.generatedAt)),
          uptime: formatUptime(t, report.uptimeSeconds),
        })}
        actions={<HealthActions report={report} />}
      />

      {attention.length === 0 ? (
        <Notice tone="success" className="mb-8">
          {t('admin.health.allPassed')}
        </Notice>
      ) : (
        <Section title={t('admin.health.attentionTitle')}>
          <div className="grid gap-3">
            {attention.map((check) => (
              <Notice key={check.id} tone={check.level === 'warning' ? 'warning' : 'danger'}>
                <p className="font-medium">{labelFor(t, CHECK_LABEL_KEYS, check.id)}</p>
                <p className="mt-0.5 break-words text-text-secondary" lang="en">
                  {check.message}
                </p>
              </Notice>
            ))}
          </div>
        </Section>
      )}

      {groups.map((group) => (
        <Section key={group.category} title={labelFor(t, CATEGORY_LABEL_KEYS, group.category)}>
          <ul className="divide-y divide-border-subtle">
            {group.checks.map((check) => (
              <CheckRow key={check.id} check={check} t={t} />
            ))}
          </ul>
        </Section>
      ))}

      <Section title={t('admin.health.capacity.title')} description={t('admin.health.capacity.description')}>
        <Stats
          items={[
            { label: t('admin.health.capacity.maxVoice'), value: capacity.maxVoiceUsersPerRoom },
            { label: t('admin.health.capacity.maxCamera'), value: capacity.maxCameraUsersPerRoom },
            { label: t('admin.health.capacity.maxScreenShare'), value: capacity.maxScreenSharePerRoom },
            { label: t('admin.health.capacity.videoDefault'), value: labelFor(t, VIDEO_DEFAULT_LABEL_KEYS, capacity.videoDefault) },
          ]}
        />
      </Section>
    </>
  );
}

/** Good, worth a look, or broken: an icon and the word for it, never colour alone. */
function CheckRow({ check, t }: { check: Check; t: Translator }) {
  const state = check.ok && check.level === 'info'
    ? { icon: 'check_circle', color: 'text-success', word: t('admin.health.healthy') }
    : check.level === 'critical' || check.level === 'fatal'
      ? { icon: 'error', color: 'text-danger', word: labelFor(t, LEVEL_LABEL_KEYS, check.level) }
      : check.level === 'warning'
        ? { icon: 'warning', color: 'text-ember', word: t('admin.health.level.warning') }
        : { icon: 'info', color: 'text-text-muted', word: t('admin.health.level.info') };
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className={`material-symbols-outlined text-[20px] ${state.color}`} aria-hidden>
        {state.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text-primary">{labelFor(t, CHECK_LABEL_KEYS, check.id)}</p>
        <p className="break-words text-[0.8125rem] leading-5 text-text-muted" lang="en">
          {check.message}
        </p>
      </div>
      <span className="flex-none text-[0.8125rem] leading-5 text-text-secondary">{state.word}</span>
    </li>
  );
}

function formatUptime(t: Translator, seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('admin.health.uptime.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? t('admin.health.uptime.hours', { count: hours }) : t('admin.health.uptime.days', { count: Math.floor(hours / 24) });
}
