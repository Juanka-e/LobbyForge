'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { I18nProvider, useT } from '@/lib/i18n/client';
import type { LocaleInfo, Messages } from '@/lib/i18n/core';
import { serializeLocaleCookie } from '@/lib/i18n/locale-cookie';
import AuthPanel from '@/components/AuthPanel';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Radio, RadioMark, TextArea, TextInput, nextChoice } from '@/components/ui/Controls';
import { Badge, Notice } from '@/components/ui/Page';
import { FOCUS_RING, buttonClass, hintClass, labelClass, sectionTitleClass } from '@/components/ui/styles';
import { reportFormValidity } from '@/components/captcha/form-validity';

type Step = 'language' | 'name' | 'owner' | 'access' | 'seo' | 'review';

/** Labels are message keys, resolved with `t()` where they render. */
const STEPS: { id: Step; labelKey: string; descriptionKey: string }[] = [
  { id: 'language', labelKey: 'auth.setup.steps.language.label', descriptionKey: 'auth.setup.steps.language.description' },
  { id: 'name', labelKey: 'auth.setup.steps.name.label', descriptionKey: 'auth.setup.steps.name.description' },
  { id: 'owner', labelKey: 'auth.setup.steps.owner.label', descriptionKey: 'auth.setup.steps.owner.description' },
  { id: 'access', labelKey: 'auth.setup.steps.access.label', descriptionKey: 'auth.setup.steps.access.description' },
  { id: 'seo', labelKey: 'auth.setup.steps.seo.label', descriptionKey: 'auth.setup.steps.seo.description' },
  { id: 'review', labelKey: 'auth.setup.steps.review.label', descriptionKey: 'auth.setup.steps.review.description' },
];

type RegistrationMode = 'open' | 'invite_only' | 'closed';

interface FormState {
  setupToken: string;
  instanceName: string;
  /** Optional logo uploaded during setup (data URL). */
  instanceLogoDataUrl: string | null;
  ownerDisplayName: string;
  ownerEmail: string;
  ownerPassword: string;
  registrationMode: RegistrationMode;
  guestAccessEnabled: boolean;
  seoIndexingEnabled: boolean;
  seoTitle: string;
  seoDescription: string;
}

const ACCESS_OPTIONS: {
  value: RegistrationMode;
  labelKey: string;
  descriptionKey: string;
}[] = [
  {
    value: 'open',
    labelKey: 'auth.setup.access.open.label',
    descriptionKey: 'auth.setup.access.open.description',
  },
  {
    value: 'invite_only',
    labelKey: 'auth.setup.access.inviteOnly.label',
    descriptionKey: 'auth.setup.access.inviteOnly.description',
  },
  {
    value: 'closed',
    labelKey: 'auth.setup.access.closed.label',
    descriptionKey: 'auth.setup.access.closed.description',
  },
];

/**
 * One installed language as the wizard needs it: its metadata, and its
 * setup strings already merged over English (`setupLanguages` in
 * `./setup-languages.ts`). Every language on disk is passed, so one added
 * later shows up on the first step with no code change.
 */
export interface SetupLanguage {
  info: LocaleInfo;
  messages: Messages;
  englishPlurals: string[];
}

interface WizardProps {
  defaultInstanceName: string;
  defaultOwnerDisplayName: string;
  setupTokenRequired: boolean;
}

/**
 * The first-run wizard. Its first step picks the language, and the wizard
 * switches to it at once — every step after renders in it — because each
 * language's setup strings are already on the page. The choice is also
 * written to the `lf_locale` cookie (a reload keeps it), and on completion
 * saved as the instance default and as the owner account's language.
 */
export default function SetupWizard({
  languages,
  initialLocale,
  ...props
}: WizardProps & { languages: SetupLanguage[]; initialLocale: string }) {
  const [locale, setLocale] = useState(
    () => languages.find((l) => l.info.code === initialLocale)?.info.code ?? languages[0]?.info.code ?? 'en'
  );
  const active = languages.find((l) => l.info.code === locale) ?? languages[0];

  function chooseLanguage(code: string) {
    if (!languages.some((l) => l.info.code === code)) return;
    setLocale(code);
    // The wizard is the whole page here (no global header on /setup), so
    // the document's language is the wizard's: casing and screen readers.
    document.documentElement.lang = code;
    document.documentElement.dir = languages.find((l) => l.info.code === code)?.info.dir ?? 'ltr';
    try {
      document.cookie = serializeLocaleCookie(code);
    } catch {
      // Cookies blocked: the choice still reaches the server with the form.
    }
  }

  return (
    <I18nProvider
      locale={active?.info.code ?? locale}
      dir={active?.info.dir ?? 'ltr'}
      messages={active?.messages ?? {}}
      englishPlurals={active?.englishPlurals ?? []}
      locales={languages.map((l) => l.info)}
      choice={locale}
    >
      <WizardBody {...props} languages={languages} locale={locale} onChooseLanguage={chooseLanguage} />
    </I18nProvider>
  );
}

function WizardBody({
  defaultInstanceName,
  defaultOwnerDisplayName,
  setupTokenRequired,
  languages,
  locale,
  onChooseLanguage,
}: WizardProps & { languages: SetupLanguage[]; locale: string; onChooseLanguage: (code: string) => void }) {
  const t = useT();
  const dir = languages.find((l) => l.info.code === locale)?.info.dir ?? 'ltr';
  const [stepIndex, setStepIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState<FormState>({
    setupToken: '',
    instanceName: defaultInstanceName,
    instanceLogoDataUrl: null,
    ownerDisplayName: defaultOwnerDisplayName,
    ownerEmail: '',
    ownerPassword: '',
    registrationMode: 'invite_only',
    guestAccessEnabled: true,
    seoIndexingEnabled: false,
    seoTitle: '',
    seoDescription: '',
  });

  const currentStep = STEPS[stepIndex]!;

  const canAdvance = useMemo(() => {
    if (currentStep.id === 'name') {
      const trimmed = form.instanceName.trim();
      return trimmed.length >= 2 && trimmed.length <= 80 && (!setupTokenRequired || form.setupToken.length >= 16);
    }
    if (currentStep.id === 'owner') {
      const trimmed = form.ownerDisplayName.trim();
      return trimmed.length >= 2 && trimmed.length <= 64 && /\S+@\S+\.\S+/.test(form.ownerEmail) && form.ownerPassword.length >= 12;
    }
    return true;
  }, [currentStep.id, form.instanceName, form.ownerDisplayName, form.ownerEmail, form.ownerPassword, form.setupToken, setupTokenRequired]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function next(formElement: HTMLFormElement | null) {
    // The browser points at the field that is missing or too short.
    if (formElement && !reportFormValidity(formElement)) return;
    if (!canAdvance) {
      setError(t('auth.setup.checkFields'));
      return;
    }
    setError(null);
    setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
  }

  function back() {
    setError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter in a field of an earlier step goes on; it must not finish setup.
    if (stepIndex < STEPS.length - 1) {
      next(event.currentTarget);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/setup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setupToken: form.setupToken || undefined,
          instanceName: form.instanceName.trim(),
          ownerDisplayName: form.ownerDisplayName.trim(),
          ownerEmail: form.ownerEmail.trim().toLowerCase(),
          ownerPassword: form.ownerPassword,
          registrationMode: form.registrationMode,
          guestAccessEnabled: form.guestAccessEnabled,
          seoIndexingEnabled: form.seoIndexingEnabled,
          seoTitle: form.seoTitle.trim() || null,
          seoDescription: form.seoDescription.trim() || null,
          locale,
        }),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}));
        setError(typeof detail?.error === 'string' ? detail.error : t('auth.setup.failed'));
        setSubmitting(false);
        return;
      }
      // Upload the optional logo AFTER bootstrap (the endpoint needs the
      // owner session the setup response just set). Failure is non-fatal —
      // the community works without a logo.
      if (form.instanceLogoDataUrl) {
        try {
          await fetch('/api/admin/instance-logo', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl: form.instanceLogoDataUrl }),
          });
        } catch {
          // ignore — logo is cosmetic
        }
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load: setup changed the cookies, language and name every layout was rendered with
      window.location.assign('/lobby');
    } catch {
      setError(t('auth.setup.failed'));
      setSubmitting(false);
    }
  }

  return (
    <div lang={locale} dir={dir}>
      <AuthPanel
        wide
        heading
        eyebrow={t('auth.setup.eyebrow')}
        name={form.instanceName.trim() || t('auth.setup.welcome')}
        logoUrl={form.instanceLogoDataUrl}
        locale={t.locale}
      >
        <form onSubmit={submit} noValidate className="grid gap-6">
          <header>
            <div className="mb-4 flex gap-1.5" aria-hidden>
              {STEPS.map((step, index) => (
                <span key={step.id} className={`h-1 flex-1 rounded-full ${index <= stepIndex ? 'bg-primary' : 'bg-surface-container-high'}`} />
              ))}
            </div>
            <h2 className={sectionTitleClass}>
              {t('auth.setup.stepHeading', {
                current: stepIndex + 1,
                total: STEPS.length,
                label: t(currentStep.labelKey),
              })}
            </h2>
            <p className="mt-0.5 text-sm leading-6 text-text-secondary">{t(currentStep.descriptionKey)}</p>
          </header>

          {currentStep.id === 'language' ? (
            <LanguageStep languages={languages} locale={locale} onChoose={onChooseLanguage} />
          ) : null}

          {currentStep.id === 'name' ? (
            <div className="grid gap-5">
              <Field label={t('auth.setup.instanceName.label')} hint={t('auth.setup.instanceName.hint')}>
                {(ids) => (
                  <TextInput
                    {...ids}
                    large
                    required
                    minLength={2}
                    maxLength={80}
                    autoFocus
                    value={form.instanceName}
                    onChange={(event) => update('instanceName', event.target.value)}
                  />
                )}
              </Field>
              <LogoField
                logo={form.instanceLogoDataUrl}
                onChange={(logo) => {
                  update('instanceLogoDataUrl', logo);
                  setError(null);
                }}
                onError={setError}
              />
              {setupTokenRequired ? (
                <Field label={t('auth.setup.token.label')} hint={t('auth.setup.token.hint')}>
                  {(ids) => (
                    <TextInput
                      {...ids}
                      large
                      type="password"
                      required
                      minLength={16}
                      maxLength={256}
                      autoComplete="one-time-code"
                      value={form.setupToken}
                      onChange={(event) => update('setupToken', event.target.value)}
                      className="font-mono"
                    />
                  )}
                </Field>
              ) : null}
            </div>
          ) : null}

          {currentStep.id === 'owner' ? (
            <div className="grid gap-5">
              <Field label={t('auth.setup.ownerName.label')} hint={t('auth.setup.ownerName.hint')}>
                {(ids) => (
                  <TextInput
                    {...ids}
                    large
                    required
                    minLength={2}
                    maxLength={64}
                    autoFocus
                    autoComplete="nickname"
                    value={form.ownerDisplayName}
                    onChange={(event) => update('ownerDisplayName', event.target.value)}
                  />
                )}
              </Field>
              <Field label={t('auth.setup.ownerEmail.label')} hint={t('auth.setup.ownerEmail.hint')}>
                {(ids) => (
                  <TextInput
                    {...ids}
                    large
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="email"
                    value={form.ownerEmail}
                    onChange={(event) => update('ownerEmail', event.target.value)}
                  />
                )}
              </Field>
              <Field label={t('auth.setup.ownerPassword.label')} hint={t('auth.setup.ownerPassword.hint')}>
                {(ids) => (
                  <TextInput
                    {...ids}
                    large
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    value={form.ownerPassword}
                    onChange={(event) => update('ownerPassword', event.target.value)}
                  />
                )}
              </Field>
            </div>
          ) : null}

          {currentStep.id === 'access' ? (
            <div className="grid gap-4">
              <fieldset>
                <legend className={labelClass}>{t('auth.setup.access.legend')}</legend>
                {ACCESS_OPTIONS.map((option) => (
                  <Radio
                    key={option.value}
                    name="registrationMode"
                    value={option.value}
                    checked={form.registrationMode === option.value}
                    onSelect={() => update('registrationMode', option.value)}
                    label={t(option.labelKey)}
                    hint={t(option.descriptionKey)}
                  />
                ))}
              </fieldset>
              <div className="border-t border-border-subtle pt-3">
                <Checkbox
                  checked={form.guestAccessEnabled && form.registrationMode !== 'closed'}
                  disabled={form.registrationMode === 'closed'}
                  onChange={(checked) => update('guestAccessEnabled', checked)}
                  label={t('auth.setup.access.allowGuests')}
                  hint={t('auth.setup.access.allowGuestsHint')}
                />
              </div>
            </div>
          ) : null}

          {currentStep.id === 'seo' ? (
            <div className="grid gap-5">
              <Checkbox
                checked={form.seoIndexingEnabled}
                onChange={(checked) => update('seoIndexingEnabled', checked)}
                label={t('auth.setup.seo.allowIndexing')}
                hint={form.seoIndexingEnabled ? undefined : t('auth.setup.seo.blockedBody')}
              />
              {form.seoIndexingEnabled ? (
                <>
                  <Notice tone="warning">{t('auth.setup.seo.onBody')}</Notice>
                  <Field label={t('auth.setup.seo.titleLabel')} hint={t('auth.setup.seo.titleHint')}>
                    {(ids) => (
                      <TextInput
                        {...ids}
                        large
                        maxLength={70}
                        value={form.seoTitle}
                        placeholder={form.instanceName}
                        onChange={(event) => update('seoTitle', event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label={t('auth.setup.seo.descriptionLabel')} hint={t('auth.setup.seo.descriptionHint')}>
                    {(ids) => (
                      <TextArea
                        {...ids}
                        maxLength={160}
                        rows={3}
                        value={form.seoDescription}
                        onChange={(event) => update('seoDescription', event.target.value)}
                      />
                    )}
                  </Field>
                </>
              ) : null}
            </div>
          ) : null}

          {currentStep.id === 'review' ? (
            <ReviewPanel form={form} languageName={languages.find((l) => l.info.code === locale)?.info.name ?? locale} />
          ) : null}

          {error ? (
            <Notice tone="danger" role="alert">
              {error}
            </Notice>
          ) : null}

          <footer className="flex items-center justify-between gap-3">
            <Button variant="ghost" size="lg" onClick={back} disabled={submitting} className={stepIndex === 0 ? 'invisible' : ''}>
              {t('auth.setup.back')}
            </Button>
            {/* Distinct keys: without them React reuses the Continue button as
                the submit button, and in a real browser the click that opens
                the review step turns into a submit before the review shows. */}
            {stepIndex < STEPS.length - 1 ? (
              <Button key="continue" variant="primary" size="lg" onClick={(event) => next(event.currentTarget.form)}>
                {t('auth.setup.continue')}
              </Button>
            ) : (
              <Button key="finish" type="submit" variant="primary" size="lg" disabled={submitting} aria-busy={submitting || undefined}>
                {submitting ? t('auth.setup.finishing') : t('auth.setup.finish')}
              </Button>
            )}
          </footer>
        </form>
      </AuthPanel>
    </div>
  );
}

const LOGO_MAX_BYTES = 2 * 1024 * 1024;

function LogoField({
  logo,
  onChange,
  onError,
}: {
  logo: string | null;
  onChange: (logo: string | null) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  return (
    <Field label={t('auth.setup.logo.label')} hint={t('auth.setup.logo.hint')}>
      {(ids) => (
        <div className="flex flex-wrap items-center gap-2">
          {/* The input itself stays focusable; its label is the button. */}
          <label
            className={buttonClass(
              'secondary',
              'md',
              'cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary'
            )}
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden>
              add_photo_alternate
            </span>
            {logo ? t('auth.setup.logo.replace') : t('auth.setup.logo.choose')}
            <input
              {...ids}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                if (file.size > LOGO_MAX_BYTES) {
                  onError(t('auth.setup.logo.tooLarge'));
                  return;
                }
                const reader = new FileReader();
                reader.onload = () => onChange(String(reader.result));
                reader.onerror = () => onError(t('auth.setup.logo.readFailed'));
                reader.readAsDataURL(file);
              }}
            />
          </label>
          {logo ? (
            <Button variant="ghost" onClick={() => onChange(null)}>
              {t('auth.setup.logo.remove')}
            </Button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

/**
 * Step 1: every installed language, each in its own name (with its English
 * name beside it), so whoever runs setup finds theirs whatever language
 * the page opened in. Picking one switches the wizard at once.
 */
function LanguageStep({
  languages,
  locale,
  onChoose,
}: {
  languages: SetupLanguage[];
  locale: string;
  onChoose: (code: string) => void;
}) {
  const t = useT();
  return (
    <div>
      <div role="radiogroup" aria-label={t('auth.setup.language.legend')} className="grid gap-1 sm:grid-cols-2">
        {languages.map(({ info }, index) => {
          const selected = info.code === locale;
          return (
            <button
              key={info.code}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              lang={info.code}
              dir={info.dir}
              onClick={() => onChoose(info.code)}
              onKeyDown={(event) => {
                const next = nextChoice(event, index, languages.length);
                if (next === null) return;
                event.preventDefault();
                onChoose(languages[next]!.info.code);
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ${
                selected ? 'bg-primary/10' : 'hover:bg-surface-container'
              } ${FOCUS_RING}`}
            >
              <RadioMark selected={selected} />
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${labelClass}`}>{info.name}</span>
                {info.englishName && info.englishName !== info.name ? (
                  <span className={`block truncate ${hintClass}`} lang="en" dir="ltr">
                    {info.englishName}
                  </span>
                ) : null}
              </span>
              {info.status === 'partial' ? (
                <span className="flex-none" lang={locale}>
                  <Badge>{t('auth.setup.language.partial')}</Badge>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <p className={`mt-3 text-pretty ${hintClass}`}>{t('auth.setup.language.hint')}</p>
    </div>
  );
}

function ReviewPanel({ form, languageName }: { form: FormState; languageName: string }) {
  const t = useT();
  const onOff = (on: boolean) => (on ? t('auth.setup.review.enabled') : t('auth.setup.review.disabled'));
  const accessKey = ACCESS_OPTIONS.find((o) => o.value === form.registrationMode)?.labelKey;
  const rows: { label: string; value: string }[] = [
    { label: t('auth.setup.review.language'), value: languageName },
    { label: t('auth.setup.instanceName.label'), value: form.instanceName.trim() || '—' },
    { label: t('auth.setup.review.owner'), value: form.ownerDisplayName.trim() || '—' },
    { label: t('auth.setup.ownerEmail.label'), value: form.ownerEmail.trim() || '—' },
    {
      label: t('auth.setup.review.registration'),
      value: accessKey ? t(accessKey) : '—',
    },
    {
      label: t('auth.setup.review.guestAccounts'),
      value: onOff(form.guestAccessEnabled && form.registrationMode !== 'closed'),
    },
    {
      label: t('auth.setup.review.searchIndexing'),
      value: onOff(form.seoIndexingEnabled),
    },
    ...(form.seoIndexingEnabled
      ? [
          { label: t('auth.setup.review.seoTitle'), value: form.seoTitle.trim() || form.instanceName.trim() },
          { label: t('auth.setup.review.seoDescription'), value: form.seoDescription.trim() || '—' },
        ]
      : []),
  ];

  return (
    <dl className="divide-y divide-border-subtle border-y border-border-subtle">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="flex-none text-sm text-text-secondary">{row.label}</dt>
          <dd className="min-w-0 break-words text-right text-sm font-medium text-text-primary">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
