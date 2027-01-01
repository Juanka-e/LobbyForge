'use client';

import { useId, useState, type FormEvent } from 'react';
import { Field, PasswordInput } from '@/components/ui/Controls';
import { Hint, Notice } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { Modal, ModalCancelButton, ModalPrimaryButton } from '../Modal';

export interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  /** Persist new password. Throwing surfaces the error inline. */
  onSave: (input: { currentPassword: string; newPassword: string }) => Promise<void>;
}

/** The server's own rule (app/api/auth/password): length decides, not character classes. */
const MIN_LENGTH = 12;

type Field3 = 'current' | 'next' | 'confirm';

export function ChangePasswordModal({ open, onClose, onSave }: ChangePasswordModalProps) {
  const t = useT();
  const formId = useId();
  const [values, setValues] = useState<Record<Field3, string>>({ current: '', next: '', confirm: '' });
  /** Problems show after the first try, then follow the typing. */
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems: Partial<Record<Field3, string>> = {};
  if (!values.current) problems.current = t('shell.password.error.current');
  if (values.next.length < MIN_LENGTH) problems.next = t('shell.password.error.length');
  else if (values.next === values.current) problems.next = t('shell.password.error.same');
  if (values.confirm !== values.next) problems.confirm = t('shell.password.error.confirm');
  const shown = tried ? problems : {};

  function close() {
    if (saving) return;
    setValues({ current: '', next: '', confirm: '' });
    setTried(false);
    setError(null);
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    const first = (['current', 'next', 'confirm'] as const).find((name) => problems[name]);
    if (first) {
      event.currentTarget.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({ currentPassword: values.current, newPassword: values.next });
      setValues({ current: '', next: '', confirm: '' });
      setTried(false);
      onClose();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const input = (name: Field3, autoComplete: string) => ({
    name,
    autoComplete,
    value: values[name],
    onChange: (event: { target: { value: string } }) => setValues((now) => ({ ...now, [name]: event.target.value })),
  });

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('shell.password.title')}
      footer={
        <>
          <ModalCancelButton onClick={close} disabled={saving} />
          <ModalPrimaryButton type="submit" form={formId} loading={saving}>
            {t('shell.password.submit')}
          </ModalPrimaryButton>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Field label={t('shell.password.current')} error={shown.current}>
          {(ids) => <PasswordInput {...ids} {...input('current', 'current-password')} />}
        </Field>
        <Field label={t('shell.password.new')} hint={t('shell.password.rule.length')} error={shown.next}>
          {(ids) => <PasswordInput {...ids} {...input('next', 'new-password')} />}
        </Field>
        <Field label={t('shell.password.confirm')} error={shown.confirm}>
          {(ids) => <PasswordInput {...ids} {...input('confirm', 'new-password')} />}
        </Field>
        <Hint>{t('shell.password.sessionsNote')}</Hint>
      </form>
    </Modal>
  );
}
