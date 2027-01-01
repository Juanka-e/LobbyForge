// @vitest-environment happy-dom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { I18nProvider } from '@/lib/i18n/client';
import { Modal } from '@/components/Modal';
import { ConfirmDialog } from '../ConfirmDialog';
import { Field, SegmentedControl, SwitchRow, TextInput } from '../Controls';

afterEach(cleanup);
const show = (ui: React.ReactNode) => render(<I18nProvider {...providerPropsFor('en')}>{ui}</I18nProvider>);

describe('controls', () => {
  it('a segmented control is one Tab stop; arrows, Home and End choose and wrap', () => {
    function Host() {
      const [value, setValue] = useState<'a' | 'b' | 'c'>('a');
      return (
        <SegmentedControl
          label="Size"
          value={value}
          onChange={setValue}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
            { value: 'c', label: 'C' },
          ]}
        />
      );
    }
    show(<Host />);
    const radio = (name: string) => screen.getByRole('radio', { name });
    expect(screen.getAllByRole('radio').filter((r) => r.tabIndex === 0)).toEqual([radio('A')]);
    fireEvent.keyDown(radio('A'), { key: 'ArrowLeft' });
    expect(radio('C')).toHaveAttribute('aria-checked', 'true');
    expect(radio('C')).toHaveFocus();
    fireEvent.keyDown(radio('C'), { key: 'Home' });
    expect(radio('A')).toHaveAttribute('aria-checked', 'true');
  });

  it('a switch row’s switch has the row’s name and its hint', () => {
    const onChange = vi.fn();
    show(<SwitchRow label="Guests" hint="No account needed." checked={false} onChange={onChange} />);
    const control = screen.getByRole('switch', { name: 'Guests' });
    expect(control).toHaveAccessibleDescription('No account needed.');
    fireEvent.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('a field announces its hint and its error with the control', () => {
    show(
      <Field label="Name" hint="Shown to everyone." error="Too short.">
        {(ids) => <TextInput {...ids} />}
      </Field>
    );
    const input = screen.getByLabelText('Name');
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Shown to everyone. Too short.');
  });
});

describe('dialogs', () => {
  it('opens on the body’s first control, closes on Escape and gives the focus back', () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Modal open={open} onClose={() => setOpen(false)} title="Rename">
            <input aria-label="New name" />
          </Modal>
        </>
      );
    }
    show(<Host />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole('dialog', { name: 'Rename' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByLabelText('New name')).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText('New name'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('a confirmation opens on Cancel, and cannot be closed while it works', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const dialog = (busy: boolean) => (
      <I18nProvider {...providerPropsFor('en')}>
        <ConfirmDialog title="Delete it?" confirmLabel="Delete" busy={busy} onClose={onClose} onConfirm={onConfirm} />
      </I18nProvider>
    );
    const { rerender } = render(dialog(false));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    rerender(dialog(true));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
  });
});
