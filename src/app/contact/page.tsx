import { BusinessDetails } from "@/components/storefront/BusinessDetails";

export const metadata = { title: "Store contact | Incus Computers" };

export default async function ContactPage({
  searchParams,
}: {
  searchParams?: Promise<{ message?: string | string[] }>;
}) {
  const resolved = searchParams ? await searchParams : undefined;
  const rawMessage = resolved?.message;
  const inquiryMessage = typeof rawMessage === "string" ? rawMessage.trim().slice(0, 1000) : "";

  return (
    <article className="mx-auto max-w-3xl space-y-6 px-5 py-10">
      <h1 className="text-3xl font-bold">Contact</h1>
      {inquiryMessage && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Your Product / Build Inquiry
          </p>
          <p className="text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap">{inquiryMessage}</p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Share this message with our team via WhatsApp or email using the store details below.
          </p>
        </div>
      )}
      <BusinessDetails />
    </article>
  );
}
