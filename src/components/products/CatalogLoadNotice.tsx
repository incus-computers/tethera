export function CatalogLoadNotice({ loadingMore, error, retry }: {
  loadingMore: boolean;
  error: boolean;
  retry: () => void;
}) {
  if (error) return (
    <div className="flex flex-wrap items-center justify-center gap-3 py-3 text-sm">
      <span role="alert">Some catalogue results could not be loaded.</span>
      <button type="button" onClick={retry} className="min-h-11 rounded-md border border-current px-3 font-semibold">Retry</button>
    </div>
  );
  if (loadingMore) return <p role="status" className="py-3 text-center text-sm">Loading more catalogue results…</p>;
  return null;
}
