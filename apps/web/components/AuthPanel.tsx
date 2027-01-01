import type { ReactNode } from 'react';
import { initialOf } from '@/lib/initial';

/**
 * The signed-out pages of a community (sign-in, invite, setup, account
 * recovery): one panel in the middle of the window, led by the community's
 * own logo and name. No hooks, so server and client pages both use it.
 */
export default function AuthPanel({
  name,
  logoUrl,
  locale,
  /** What stands above and below the name; `heading` makes the name the page's title. */
  heading = false,
  eyebrow,
  footer,
  wide = false,
  children,
}: {
  name: string;
  logoUrl: string | null;
  locale: string;
  heading?: boolean;
  eyebrow?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const Name = heading ? 'h1' : 'p';
  return (
    <div className="flex min-h-dvh w-full flex-col items-center justify-center bg-surface safe-area-page">
      <div
        className={`w-full rounded-xl border border-border-subtle bg-background px-5 py-7 sm:px-8 sm:py-8 ${wide ? 'max-w-xl' : 'max-w-[26rem]'}`}
      >
        <header className="mb-7 flex flex-col items-center gap-3 text-center">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL
            <img src={logoUrl} alt="" className="size-14 rounded-xl object-cover" />
          ) : (
            <div
              className="grid size-14 place-items-center rounded-xl bg-primary-container text-2xl font-semibold text-on-primary-container"
              aria-hidden
            >
              {initialOf(name, { locale, fallback: 'L' })}
            </div>
          )}
          <Name className="max-w-full text-balance break-words text-xl font-semibold text-text-primary">
            {eyebrow ? <span className="mb-1 block text-sm font-normal text-text-secondary">{eyebrow} </span> : null}
            {name}
          </Name>
        </header>
        {children}
      </div>
      {footer ? <div className="mt-5 text-center text-[0.8125rem] text-text-muted">{footer}</div> : null}
    </div>
  );
}
