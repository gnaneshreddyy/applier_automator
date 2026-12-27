import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-sm px-4 py-20">
      <h1>Nothing here</h1>
      <p className="text-muted mt-1.5 mb-6">It may have been deleted, or it belongs to someone else.</p>
      <Link href="/" className="btn">
        Go to companies
      </Link>
    </main>
  );
}
