// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { I18nProvider, useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';

/**
 * A `router.refresh()` re-renders the root layout, which hands the provider
 * the same catalogue as a new object. `t` keeps its identity then, so the
 * effects that list it (chat topics, history reads) do not run again; a
 * catalogue that really changed gives a new `t`.
 */

const seen: Translator[] = [];

function Probe() {
  seen.push(useT());
  return null;
}

function tree(messages: Record<string, string>, plurals: string[] = []) {
  return (
    <I18nProvider locale="en" dir="ltr" messages={messages} englishPlurals={plurals} locales={[]} choice="system">
      <Probe />
    </I18nProvider>
  );
}

describe('I18nProvider keeps `t` when the catalogue did not change', () => {
  it('the same words in a new object: the same `t`', () => {
    seen.length = 0;
    const view = render(tree({ 'a.b': 'Hello', 'c.d': 'World' }));
    view.rerender(tree({ 'a.b': 'Hello', 'c.d': 'World' }, []));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.at(-1)).toBe(seen[0]);
  });

  it('different words: a new `t` that says them', () => {
    seen.length = 0;
    const view = render(tree({ 'a.b': 'Hello' }));
    view.rerender(tree({ 'a.b': 'Merhaba' }));
    expect(seen.at(-1)).not.toBe(seen[0]);
    expect(seen.at(-1)!('a.b')).toBe('Merhaba');
  });

  it('a key more or fewer counts as a change', () => {
    seen.length = 0;
    const view = render(tree({ 'a.b': 'Hello' }));
    view.rerender(tree({ 'a.b': 'Hello', 'c.d': 'World' }));
    expect(seen.at(-1)).not.toBe(seen[0]);
    expect(seen.at(-1)!('c.d')).toBe('World');
  });
});
