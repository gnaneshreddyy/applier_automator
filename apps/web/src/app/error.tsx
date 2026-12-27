"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-sm px-4 py-20">
      <h1>That didn&apos;t load</h1>
      <p className="text-muted mt-1.5 mb-6">Nothing you saved is lost. Try again, and if it keeps happening, check the site&apos;s logs.</p>
      <button type="button" className="btn" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
