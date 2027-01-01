import type { ReactNode } from 'react';

/** "or" between two ways in. */
export default function AuthDivider({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex items-center gap-3 text-[0.8125rem] text-text-muted ${className}`}>
      <span className="h-px flex-1 bg-border-subtle" />
      <span>{children}</span>
      <span className="h-px flex-1 bg-border-subtle" />
    </div>
  );
}
