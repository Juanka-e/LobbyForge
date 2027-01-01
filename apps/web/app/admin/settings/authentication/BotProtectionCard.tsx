'use client';

import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Radio, Select, TextInput } from '@/components/ui/Controls';
import { Badge, Hint, Notice, Section } from '@/components/ui/Page';
import { labelClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import {
  LOCK_ENV,
  MIN_SCORE,
  THRESHOLD,
  buildPutBody,
  buildTestBody,
  draftFrom,
  isDirty,
  isExternal,
  isFuture,
  missingKeys,
  parseAdminCaptchaSettings,
  parseTestResult,
  type AdminCaptchaSettings,
  type CaptchaDraft,
  type CaptchaOptions,
  type CaptchaProviderChoice,
  type CaptchaSurfaces,
  type CaptchaTestResult,
  type ExternalProvider,
  type SecretAction,
} from './bot-protection-model';
import { PrivacyNoticeDialog, type PrivacyNoticeSet } from './PrivacyNoticeDialog';

const ENDPOINT = '/api/admin/captcha';

const PROVIDER_OPTIONS: Array<{ value: CaptchaProviderChoice; recommended?: boolean }> = [
  { value: 'none' },
  { value: 'altcha', recommended: true },
  { value: 'turnstile' },
  { value: 'recaptcha' },
];

/** Product names are not translated. */
const PRODUCT: Record<CaptchaProviderChoice, string> = {
  none: '',
  altcha: 'ALTCHA',
  turnstile: 'Cloudflare Turnstile',
  recaptcha: 'Google reCAPTCHA',
};

const TOGGLE_SURFACES: Array<{ key: 'register' | 'invite_register' | 'guest' | 'password_reset'; id: string }> = [
  { key: 'register', id: 'register' },
  { key: 'invite_register', id: 'inviteRegister' },
  { key: 'guest', id: 'guest' },
  { key: 'password_reset', id: 'passwordReset' },
];

type SaveState = { state: 'idle' | 'saving' | 'saved' } | { state: 'error'; message: string };
type TestState =
  | { state: 'idle' | 'running' | 'error' }
  | { state: 'done'; result: CaptchaTestResult; detail: string | null };

function formatTime(t: Translator, iso: string): string {
  return new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

function saveErrorMessage(t: Translator, status: number, body: Record<string, unknown>, provider: CaptchaProviderChoice): string {
  if (status === 409 && body.error === 'locked_by_env') {
    const field = typeof body.field === 'string' ? body.field : '';
    const name = Object.hasOwn(LOCK_ENV, field) ? LOCK_ENV[field as keyof typeof LOCK_ENV] : field;
    return t('adminSettings.botProtection.error.locked', { name });
  }
  if (status === 400 && body.error === 'keys_required') {
    return t('adminSettings.botProtection.keys.required', { provider: PRODUCT[provider] });
  }
  if (status === 400 && body.error === 'invalid_settings') return t('adminSettings.botProtection.error.invalid');
  return t('adminSettings.botProtection.saveFailed');
}

/**
 * Admin → Settings → Authentication → "Bot protection" (docs/CAPTCHA.md
 * §6, §6.1). Loads and saves through `/api/admin/captcha` on its own — it
 * is not part of the instance-access form's save bar, so it carries its
 * own Save. The secret key is write-only: the API only ever says whether
 * one is set and its last characters.
 */
export default function BotProtectionCard({ notices }: { notices: PrivacyNoticeSet[] }) {
  const t = useT();
  const ids = useId();
  const [load, setLoad] = useState<'loading' | 'error' | 'ready'>('loading');
  const [saved, setSaved] = useState<AdminCaptchaSettings | null>(null);
  const [draft, setDraft] = useState<CaptchaDraft | null>(null);
  const [secret, setSecret] = useState<SecretAction>({ kind: 'keep' });
  const [save, setSave] = useState<SaveState>({ state: 'idle' });
  const [test, setTest] = useState<TestState>({ state: 'idle' });
  const [privacyFor, setPrivacyFor] = useState<ExternalProvider | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const apply = useCallback((settings: AdminCaptchaSettings) => {
    setSaved(settings);
    setDraft(draftFrom(settings));
    setSecret({ kind: 'keep' });
    setTest({ state: 'idle' });
  }, []);

  const fetchSettings = useCallback(async () => {
    setLoad('loading');
    try {
      const response = await fetch(ENDPOINT, { credentials: 'same-origin', cache: 'no-store' });
      const parsed = response.ok ? parseAdminCaptchaSettings(await response.json()) : null;
      if (!parsed) {
        setLoad('error');
        return;
      }
      apply(parsed);
      setLoad('ready');
    } catch {
      setLoad('error');
    }
  }, [apply]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  // "Ends at …" lines disappear on their own once the time has passed.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const title = t('adminSettings.botProtection.title');
  const description = t('adminSettings.botProtection.description');

  if (load !== 'ready' || !saved || !draft) {
    return (
      <Section title={title} titleId={`${ids}-title`} description={description}>
        {load === 'error' ? (
          <div className="flex flex-wrap items-center gap-3">
            <Notice tone="danger" role="alert" className="flex-1 basis-72">
              {t('adminSettings.botProtection.loadFailed')}
            </Notice>
            <Button onClick={() => void fetchSettings()}>{t('adminSettings.botProtection.retry')}</Button>
          </div>
        ) : (
          <p role="status" className="text-sm text-text-muted">
            {t('adminSettings.botProtection.loading')}
          </p>
        )}
      </Section>
    );
  }

  const dirty = isDirty(saved, draft, secret);
  const saving = save.state === 'saving';
  const off = draft.provider === 'none';
  const external = isExternal(draft.provider);

  function update(patch: Partial<CaptchaDraft>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setSave({ state: 'idle' });
    setTest({ state: 'idle' });
  }
  const updateSurfaces = (patch: Partial<CaptchaSurfaces>) => draft && update({ surfaces: { ...draft.surfaces, ...patch } });
  const updateOptions = (patch: Partial<CaptchaOptions>) => draft && update({ options: { ...draft.options, ...patch } });

  function chooseProvider(next: CaptchaProviderChoice) {
    if (!draft || next === draft.provider) return;
    // Data leaves the instance: explain that first (and for each company).
    if (isExternal(next)) {
      setPrivacyFor(next);
      return;
    }
    update({ provider: next });
  }

  function changeSecret(next: SecretAction) {
    setSecret(next);
    setSave({ state: 'idle' });
    setTest({ state: 'idle' });
  }

  function resetDraft() {
    if (!saved) return;
    apply(saved);
    setSave({ state: 'idle' });
  }

  async function saveSettings() {
    if (!saved || !draft) return;
    if (missingKeys(saved, draft, secret)) {
      setSave({ state: 'error', message: t('adminSettings.botProtection.keys.required', { provider: PRODUCT[draft.provider] }) });
      return;
    }
    setSave({ state: 'saving' });
    try {
      const response = await fetch(ENDPOINT, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(buildPutBody(saved, draft, secret)),
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const parsed = response.ok ? parseAdminCaptchaSettings(body) : null;
      if (parsed) {
        apply(parsed);
        setSave({ state: 'saved' });
        return;
      }
      setSave({ state: 'error', message: saveErrorMessage(t, response.status, body, draft.provider) });
    } catch {
      setSave({ state: 'error', message: t('adminSettings.botProtection.saveFailed') });
    }
  }

  async function runTest() {
    if (!saved || !draft) return;
    setTest({ state: 'running' });
    try {
      const response = await fetch(`${ENDPOINT}/test`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(buildTestBody(saved, draft, secret)),
      });
      const parsed = response.ok ? parseTestResult(await response.json()) : null;
      setTest(parsed ? { state: 'done', ...parsed } : { state: 'error' });
    } catch {
      setTest({ state: 'error' });
    }
  }

  const autoAttack = isFuture(saved.attackMode.autoUntil, now) ? saved.attackMode.autoUntil : null;
  const breakerUntil = saved.breaker.open && isExternal(saved.provider) ? saved.breaker.until : null;

  return (
    <Section title={title} titleId={`${ids}-title`} description={description}>
      {saved.breaker.open && isExternal(saved.provider) ? (
        <Notice tone="warning" role="status" className="mb-5">
          {breakerUntil && isFuture(breakerUntil, now)
            ? t('adminSettings.botProtection.breaker.openUntil', { provider: PRODUCT[saved.provider], time: formatTime(t, breakerUntil) })
            : t('adminSettings.botProtection.breaker.open', { provider: PRODUCT[saved.provider] })}
        </Notice>
      ) : null}

      <div className="grid gap-7">
        <fieldset disabled={saved.locked.provider} className="min-w-0">
          <legend className={`mb-1 ${labelClass}`}>{t('adminSettings.botProtection.provider.legend')}</legend>
          {PROVIDER_OPTIONS.map((option) => (
            <Radio
              key={option.value}
              name={`${ids}-provider`}
              value={option.value}
              checked={draft.provider === option.value}
              disabled={saved.locked.provider}
              onSelect={() => chooseProvider(option.value)}
              label={
                <span className="inline-flex flex-wrap items-center gap-2">
                  {t(`adminSettings.botProtection.provider.${option.value}.title`)}
                  {option.recommended ? <Badge tone="success">{t('adminSettings.botProtection.provider.recommended')}</Badge> : null}
                </span>
              }
              hint={t(`adminSettings.botProtection.provider.${option.value}.description`)}
            />
          ))}
          {saved.locked.provider ? <LockedNote name={LOCK_ENV.provider} /> : null}
        </fieldset>

        {external ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t('adminSettings.botProtection.keys.siteKey')}>
              {(field) => (
                <>
                  <TextInput
                    {...field}
                    value={draft.siteKey}
                    readOnly={saved.locked.siteKey}
                    onChange={(event) => update({ siteKey: event.target.value })}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={256}
                    className="font-mono"
                  />
                  {saved.locked.siteKey ? <LockedNote name={LOCK_ENV.siteKey} /> : null}
                </>
              )}
            </Field>
            <SecretField saved={saved} action={secret} onChange={changeSecret} />
          </div>
        ) : null}

        {draft.provider === 'altcha' ? (
          <ChoiceGroup
            name={`${ids}-difficulty`}
            legend={t('adminSettings.botProtection.options.altchaDifficulty')}
            value={draft.options.altchaDifficulty}
            onChange={(value) => updateOptions({ altchaDifficulty: value })}
            choices={[
              { value: 'normal', label: t('adminSettings.botProtection.options.difficultyNormal') },
              { value: 'hard', label: t('adminSettings.botProtection.options.difficultyHard') },
            ]}
          />
        ) : null}
        {draft.provider === 'turnstile' ? (
          <ChoiceGroup
            name={`${ids}-appearance`}
            legend={t('adminSettings.botProtection.options.turnstileAppearance')}
            description={t('adminSettings.botProtection.options.turnstileModeNote')}
            value={draft.options.turnstileAppearance}
            onChange={(value) => updateOptions({ turnstileAppearance: value })}
            choices={[
              { value: 'interaction-only', label: t('adminSettings.botProtection.options.appearanceInteractionOnly') },
              { value: 'always', label: t('adminSettings.botProtection.options.appearanceAlways') },
            ]}
          />
        ) : null}
        {draft.provider === 'recaptcha' ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t('adminSettings.botProtection.options.recaptchaVersion')}>
              {(field) => (
                <Select
                  {...field}
                  value={draft.options.recaptchaVersion}
                  onChange={(event) => updateOptions({ recaptchaVersion: event.target.value as CaptchaOptions['recaptchaVersion'] })}
                >
                  <option value="v3">{t('adminSettings.botProtection.options.versionV3')}</option>
                  <option value="v2_checkbox">{t('adminSettings.botProtection.options.versionV2Checkbox')}</option>
                  <option value="v2_invisible">{t('adminSettings.botProtection.options.versionV2Invisible')}</option>
                </Select>
              )}
            </Field>
            {draft.options.recaptchaVersion === 'v3' ? (
              <Field
                label={t('adminSettings.botProtection.options.recaptchaMinScore')}
                hint={t('adminSettings.botProtection.options.minScoreHint')}
              >
                {(field) => (
                  <TextInput
                    {...field}
                    type="number"
                    inputMode="decimal"
                    min={MIN_SCORE.min}
                    max={MIN_SCORE.max}
                    step={MIN_SCORE.step}
                    value={draft.options.recaptchaMinScore}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value)) {
                        updateOptions({ recaptchaMinScore: Math.min(MIN_SCORE.max, Math.max(MIN_SCORE.min, Math.round(value * 10) / 10)) });
                      }
                    }}
                  />
                )}
              </Field>
            ) : null}
          </div>
        ) : null}

        <fieldset disabled={off} className="min-w-0">
          <legend className={`mb-1 ${labelClass}`}>{t('adminSettings.botProtection.surfaces.title')}</legend>
          {off ? <Hint className="mb-2">{t('adminSettings.botProtection.offNote')}</Hint> : null}
          <div className="grid gap-x-8 md:grid-cols-2">
            {TOGGLE_SURFACES.map((surface) => (
              <Checkbox
                key={surface.key}
                checked={draft.surfaces[surface.key] === 'on'}
                disabled={off}
                label={t(`adminSettings.botProtection.surfaces.${surface.id}.label`)}
                hint={t(`adminSettings.botProtection.surfaces.${surface.id}.description`)}
                onChange={(checked) => updateSurfaces({ [surface.key]: checked ? 'on' : 'off' } as Partial<CaptchaSurfaces>)}
              />
            ))}
          </div>
        </fieldset>

        <div>
          <ChoiceGroup
            name={`${ids}-login`}
            legend={t('adminSettings.botProtection.surfaces.login.label')}
            description={t('adminSettings.botProtection.surfaces.login.description')}
            value={draft.surfaces.login}
            disabled={off}
            onChange={(value) => updateSurfaces({ login: value })}
            choices={[
              { value: 'off', label: t('adminSettings.botProtection.surfaces.login.off') },
              { value: 'adaptive', label: t('adminSettings.botProtection.surfaces.login.adaptive') },
              { value: 'always', label: t('adminSettings.botProtection.surfaces.login.always') },
            ]}
          />
          {draft.surfaces.login === 'adaptive' ? (
            <Field
              className="mt-3 max-w-xs"
              label={t('adminSettings.botProtection.surfaces.threshold')}
              hint={t('adminSettings.botProtection.surfaces.thresholdHint')}
            >
              {(field) => (
                <TextInput
                  {...field}
                  type="number"
                  inputMode="numeric"
                  min={THRESHOLD.min}
                  max={THRESHOLD.max}
                  step={1}
                  value={draft.options.loginFailureThreshold}
                  disabled={off}
                  onChange={(event) => {
                    const value = Math.round(Number(event.target.value));
                    if (Number.isFinite(value)) {
                      updateOptions({ loginFailureThreshold: Math.min(THRESHOLD.max, Math.max(THRESHOLD.min, value)) });
                    }
                  }}
                />
              )}
            </Field>
          ) : null}
        </div>

        <div>
          <Checkbox
            checked={draft.attackMode}
            disabled={off}
            label={t('adminSettings.botProtection.attack.label')}
            hint={t('adminSettings.botProtection.attack.description')}
            onChange={(checked) => update({ attackMode: checked })}
          />
          {autoAttack ? (
            <Notice tone="warning" icon="shield" role="status" className="mt-3">
              {t('adminSettings.botProtection.attack.auto', { time: formatTime(t, autoAttack) })}
            </Notice>
          ) : null}
        </div>
      </div>

      <div className="mt-7 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => void saveSettings()} disabled={!dirty || saving}>
          {saving ? t('adminSettings.common.saving') : t('adminSettings.botProtection.save')}
        </Button>
        {dirty ? (
          <Button variant="ghost" onClick={resetDraft} disabled={saving}>
            {t('adminSettings.common.reset')}
          </Button>
        ) : null}
        <Button className="ml-auto" icon="network_check" onClick={() => void runTest()} disabled={test.state === 'running' || off}>
          {test.state === 'running' ? t('adminSettings.botProtection.test.running') : t('adminSettings.botProtection.test.button')}
        </Button>
      </div>
      {dirty && external ? <Hint className="mt-2">{t('adminSettings.botProtection.test.unsavedNote')}</Hint> : null}
      <div aria-live="polite" className="mt-3 grid gap-2 empty:hidden">
        {save.state === 'saved' ? <Notice tone="success">{t('adminSettings.botProtection.saved')}</Notice> : null}
        {save.state === 'error' ? <Notice tone="danger">{save.message}</Notice> : null}
        {save.state === 'idle' && dirty ? <Hint>{t('adminSettings.botProtection.unsaved')}</Hint> : null}
        {test.state === 'done' ? <TestOutcome result={test.result} detail={test.detail} /> : null}
        {test.state === 'error' ? <Notice tone="danger">{t('adminSettings.botProtection.test.failed')}</Notice> : null}
      </div>

      {privacyFor ? (
        <PrivacyNoticeDialog
          provider={privacyFor}
          notices={notices}
          onCancel={() => setPrivacyFor(null)}
          onConfirm={() => {
            update({ provider: privacyFor });
            setPrivacyFor(null);
          }}
        />
      ) : null}
    </Section>
  );
}

function LockedNote({ name }: { name: string }) {
  const t = useT();
  return (
    <p className="mt-1.5 flex items-center gap-1.5 text-[0.8125rem] leading-5 text-text-muted">
      <span className="material-symbols-outlined text-[16px]" aria-hidden>
        lock
      </span>
      <span>{t('adminSettings.botProtection.lockedBy', { name })}</span>
    </p>
  );
}

function ChoiceGroup<T extends string>(props: {
  name: string;
  legend: string;
  description?: string;
  value: T;
  disabled?: boolean;
  choices: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset disabled={props.disabled} className="min-w-0">
      <legend className={labelClass}>{props.legend}</legend>
      {props.description ? <Hint>{props.description}</Hint> : null}
      <div className="mt-1 flex flex-wrap gap-x-6">
        {props.choices.map((choice) => (
          <Radio
            key={choice.value}
            name={props.name}
            value={choice.value}
            checked={props.value === choice.value}
            disabled={props.disabled}
            onSelect={() => props.onChange(choice.value)}
            label={choice.label}
          />
        ))}
      </div>
    </fieldset>
  );
}

function SecretField({
  saved,
  action,
  onChange,
}: {
  saved: AdminCaptchaSettings;
  action: SecretAction;
  onChange: (next: SecretAction) => void;
}) {
  const t = useT();
  const name = t('adminSettings.botProtection.keys.secretKey');
  const hint = t('adminSettings.botProtection.keys.secretHint');

  // Nothing to type in: what is stored, in words, and what can be done with it.
  const settled = (text: ReactNode, actions?: ReactNode, note?: ReactNode) => (
    <div className="min-w-0">
      <p className={`mb-1.5 ${labelClass}`}>{name}</p>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-text-secondary">{text}</span>
        {actions ? <span className="flex gap-2">{actions}</span> : null}
      </div>
      {note}
    </div>
  );

  if (saved.locked.secretKey) {
    return settled(t('adminSettings.botProtection.keys.secretFromEnv'), null, <LockedNote name={LOCK_ENV.secretKey} />);
  }
  if (saved.secretSet && action.kind === 'keep') {
    return settled(
      saved.secretHint
        ? t('adminSettings.botProtection.keys.secretSaved', { hint: saved.secretHint })
        : t('adminSettings.botProtection.keys.secretSavedNoHint'),
      <>
        <Button size="sm" onClick={() => onChange({ kind: 'replace', value: '' })}>
          {t('adminSettings.botProtection.keys.replace')}
        </Button>
        <Button size="sm" variant="danger" onClick={() => onChange({ kind: 'clear' })}>
          {t('adminSettings.botProtection.keys.clear')}
        </Button>
      </>,
      <Hint className="mt-1.5">{hint}</Hint>
    );
  }
  if (action.kind === 'clear') {
    return settled(
      t('adminSettings.botProtection.keys.clearPending'),
      <Button size="sm" onClick={() => onChange({ kind: 'keep' })}>
        {t('adminSettings.botProtection.keys.undo')}
      </Button>
    );
  }

  return (
    <Field label={name} hint={hint}>
      {(field) => (
        <div className="flex gap-2">
          <TextInput
            {...field}
            type="password"
            value={action.kind === 'replace' ? action.value : ''}
            onChange={(event) => onChange({ kind: 'replace', value: event.target.value })}
            autoComplete="new-password"
            spellCheck={false}
            maxLength={512}
            data-1p-ignore="true"
            data-lpignore="true"
            placeholder={
              saved.secretSet
                ? t('adminSettings.botProtection.keys.newSecretPlaceholder')
                : t('adminSettings.botProtection.keys.secretNotSet')
            }
            className="font-mono"
          />
          {saved.secretSet ? (
            <Button onClick={() => onChange({ kind: 'keep' })}>{t('adminSettings.botProtection.keys.keepSaved')}</Button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

const TEST_RESULT_KEYS: Record<CaptchaTestResult, string> = {
  ok: 'adminSettings.botProtection.test.result.ok',
  bad_secret: 'adminSettings.botProtection.test.result.badSecret',
  unreachable: 'adminSettings.botProtection.test.result.unreachable',
  missing_keys: 'adminSettings.botProtection.test.result.missingKeys',
  not_applicable: 'adminSettings.botProtection.test.result.notApplicable',
};

/** The test's `detail` codes we explain; any other code adds nothing (it is not shown raw). */
const TEST_DETAIL_KEYS: Record<string, string> = {
  secret_undecryptable: 'adminSettings.botProtection.test.detail.secretUndecryptable',
  missing_site_key: 'adminSettings.botProtection.test.detail.missingSiteKey',
  missing_secret_key: 'adminSettings.botProtection.test.detail.missingSecretKey',
  missing_both: 'adminSettings.botProtection.test.detail.missingBoth',
  test_keys: 'adminSettings.botProtection.test.detail.testKeys',
  recaptcha_reachability_only: 'adminSettings.botProtection.test.detail.recaptchaReachabilityOnly',
};

function TestOutcome({ result, detail }: { result: CaptchaTestResult; detail: string | null }) {
  const t = useT();
  const detailKey = detail && Object.hasOwn(TEST_DETAIL_KEYS, detail) ? TEST_DETAIL_KEYS[detail] : null;
  return (
    <Notice tone={result === 'ok' ? 'success' : result === 'not_applicable' ? 'neutral' : 'danger'}>
      <span className="block">{t(TEST_RESULT_KEYS[result])}</span>
      {detailKey ? <span className="mt-0.5 block text-pretty text-[0.8125rem] text-text-secondary">{t(detailKey)}</span> : null}
    </Notice>
  );
}
