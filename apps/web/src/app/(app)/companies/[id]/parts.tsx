import type { ReactNode } from "react";

export function Part({ id, title, aside, children }: { id?: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export const Out = ({ href, className = "link break-words", children }: { href: string; className?: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={className}>
    {children}
  </a>
);

/** A part of a panel that opens in place. */
export function Fold({ title, note, open, children }: { title: string; note?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group">
      <summary className="flex min-h-12 list-none items-center justify-between gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="font-medium">{title}</span>
        <span className="text-muted flex items-center gap-2 text-sm">
          {note}
          <span aria-hidden className="transition-transform group-open:rotate-90">
            ›
          </span>
        </span>
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}
