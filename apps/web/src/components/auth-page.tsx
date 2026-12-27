import type { ReactNode } from "react";

export function AuthPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <p className="text-muted mb-6 font-semibold">Applier</p>
      <h1>{title}</h1>
      <p className="text-muted mt-1.5 mb-7">{intro}</p>
      {children}
    </main>
  );
}
