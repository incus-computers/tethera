import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24 text-center space-y-5">
      <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">404</p>
      <h1 className="text-3xl font-black text-zinc-900 dark:text-zinc-100">Page Not Found</h1>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        The page or hardware listing you requested is unavailable or has been moved.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <Link
          href="/"
          className="min-h-[44px] inline-flex items-center px-5 py-2.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-bold hover:opacity-90 transition-opacity"
        >
          Back to Storefront
        </Link>
        <Link
          href="/components"
          className="min-h-[44px] inline-flex items-center px-5 py-2.5 rounded-xl border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
        >
          Browse Components
        </Link>
      </div>
    </main>
  );
}
