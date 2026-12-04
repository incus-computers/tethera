export function ProductSerialTracking({ checked, onChange }: {
  checked?: boolean;
  onChange?: (enabled: boolean) => void;
}) {
  return <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#12141A] p-5">
    <span>
      <span className="block text-sm font-semibold text-zinc-100">Serial number tracking</span>
      <span className="mt-1 block text-xs text-zinc-400">Require one serial number per unit at shipment or pickup for new orders of this product.</span>
    </span>
    <span className="relative shrink-0">
      <input name="serial_tracking_enabled" type="checkbox" role="switch" checked={checked}
        onChange={onChange && (event => onChange(event.target.checked))}
        aria-label="Serial number tracking" className="peer sr-only" />
      <span aria-hidden="true"
        className="block h-7 w-12 rounded-full border border-white/15 bg-white/10 transition-colors after:absolute after:left-1 after:top-1 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400 peer-checked:bg-sky-600 peer-checked:after:translate-x-5" />
    </span>
  </label>;
}
