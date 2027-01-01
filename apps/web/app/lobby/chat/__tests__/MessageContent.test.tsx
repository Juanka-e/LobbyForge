// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import type { StoredMention } from '@/lib/mentions';
import { MessageContent } from '../MessageContent';

/** The renderer as a reader sees it; the parser's own cases are in lib/chat/__tests__/format.test.ts. */

function show(text: string, mentions?: StoredMention[]) {
  return render(
    <I18nProvider {...providerPropsFor('en')}>
      <MessageContent text={text} mentions={mentions} />
    </I18nProvider>
  );
}

describe('MessageContent', () => {
  it('renders the inline formats', () => {
    const { container } = show('**bold** *it* ~~gone~~ `x < y`');
    expect(container.querySelector('strong')).toHaveTextContent('bold');
    expect(container.querySelector('em')).toHaveTextContent('it');
    expect(container.querySelector('del')).toHaveTextContent('gone');
    expect(container.querySelector('code')).toHaveTextContent('x < y');
  });

  it('opens links in a new tab without a way back, and says where a masked one goes', () => {
    show('https://example.org/a and [the docs](https://docs.example.org/x)');
    const plain = screen.getByRole('link', { name: 'https://example.org/a' });
    expect(plain).toHaveAttribute('target', '_blank');
    expect(plain).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(screen.getByRole('link', { name: 'the docs' }).getAttribute('title')).toContain('docs.example.org');
  });

  it('never builds an element or a script link from a message', () => {
    const { container } = show('<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](data:text/html,x) <script>1</script>');
    expect(container.querySelector('img, script, a')).toBeNull();
    expect(container).toHaveTextContent('<img src=x onerror=alert(1)>');
  });

  it('hides a spoiler until its button is pressed', () => {
    const { container } = show('the end: ||he lives||');
    const button = screen.getByRole('button', { name: 'Show spoiler' });
    fireEvent.click(button);
    expect(screen.queryByRole('button', { name: 'Show spoiler' })).toBeNull();
    expect(container).toHaveTextContent('he lives');
  });

  it('copies a code block', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    show('```ts\nconst a = 1;\n```');
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith('const a = 1;');
  });

  it('marks a mention in text and leaves the same words in code alone', () => {
    const { container } = show('@Ada look at `@Ada`', [{ userId: 'u1', text: 'Ada' }]);
    expect(screen.getAllByTestId('chat-mention')).toHaveLength(1);
    expect(container.querySelector('code')).toHaveTextContent('@Ada');
  });
});
