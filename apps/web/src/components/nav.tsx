"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/", label: "Companies" },
  { href: "/questions", label: "Questions" },
  { href: "/profile", label: "Profile" },
  { href: "/settings", label: "Settings" },
];

/** Along the bottom on a phone, where a thumb reaches; along the top elsewhere. */
export function Nav({ openQuestions }: { openQuestions: number }) {
  const path = usePathname();
  const isCurrent = (href: string) => (href === "/" ? path === "/" || path.startsWith("/companies") : path.startsWith(href));
  return (
    <nav
      aria-label="Main"
      className="border-rule bg-surface fixed inset-x-0 bottom-0 z-10 border-t pb-[env(safe-area-inset-bottom)] sm:static sm:border-t-0 sm:border-b sm:pb-0"
    >
      <ul className="mx-auto flex max-w-3xl sm:gap-1 sm:px-4">
        {items.map(({ href, label }) => (
          <li key={href} className="flex-1 sm:flex-none">
            <Link
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              className="text-muted aria-[current=page]:text-ink aria-[current=page]:border-ink flex min-h-13 items-center justify-center gap-1.5 border-t-2 border-transparent text-sm font-medium sm:border-t-0 sm:border-b-2 sm:px-3"
            >
              {label}
              {href === "/questions" && openQuestions > 0 && (
                <span className="bg-move-fill text-move rounded-full px-1.5 text-xs leading-5 font-semibold tabular-nums">
                  {openQuestions}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
