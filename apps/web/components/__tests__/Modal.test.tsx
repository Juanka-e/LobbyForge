// @vitest-environment happy-dom
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { Modal } from '../Modal';

function Nested() {
  const [outer, setOuter] = useState(true);
  const [inner, setInner] = useState(false);
  return (
    <Modal open={outer} onClose={() => setOuter(false)} title="Outer">
      <button type="button" onClick={() => setInner(true)}>
        Open inner
      </button>
      <Modal open={inner} onClose={() => setInner(false)} title="Inner">
        <p>Inside</p>
      </Modal>
    </Modal>
  );
}

describe('Modal', () => {
  it('Escape closes the dialog on top, one at a time', () => {
    render(
      <I18nProvider {...providerPropsFor('en')}>
        <Nested />
      </I18nProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open inner' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
