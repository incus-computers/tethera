import { useId, useState } from "react";
import { hardwareSpecFields } from "@/lib/data/hardwareSpecs";
import { readProductFields } from "@/lib/admin/productInput";

export function ProductHardwareSpecs({
  slot,
  values,
  onChange,
}: {
  slot?: string | null;
  values?: Record<string, unknown>;
  onChange?: (key: string, value: string | number | null) => void;
}) {
  const fieldsetId = useId();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const fields = hardwareSpecFields(slot);
  const customFields = Object.entries(values ?? {}).filter(
    ([key, value]) =>
      !fields.some((field) => field.key === key) &&
      value != null &&
      ["string", "number", "boolean"].includes(typeof value),
  );
  function addSpecification() {
    const key = name.trim();
    const entry = value.trim();
    if (!key || !entry) {
      setError("Enter a specification name and value.");
      return;
    }
    if (
      Object.hasOwn(values ?? {}, key) ||
      fields.some((field) => field.key === key)
    ) {
      setError("A specification with this name already exists.");
      return;
    }
    try {
      const specs = readProductFields({ specs: { [key]: entry } }).specs!;
      for (const [specKey, specValue] of Object.entries(specs)) {
        onChange?.(specKey, specValue as string | number | null);
      }
      setName("");
      setValue("");
      setError("");
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Enter a valid specification.",
      );
    }
  }
  const inputClass =
    "w-full min-h-[44px] rounded-xl border border-white/10 bg-[#0A0B0E] px-4 text-xs text-white focus:border-zinc-400 focus:outline-none";
  return (
    <fieldset className="rounded-2xl border border-white/10 bg-[#12141A] p-6">
      <legend className="px-2 text-xs font-semibold text-zinc-400">
        Technical specifications
      </legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((field) => {
          const value =
            values?.[field.key] == null ? "" : String(values[field.key]);
          const change =
            onChange &&
            ((
              event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
            ) => {
              const raw = event.target.value;
              onChange(
                field.key,
                raw === "" ? null : field.unit ? Number(raw) : raw,
              );
            });
          const state = onChange
            ? { value, onChange: change }
            : { defaultValue: value };
          const id = `${fieldsetId}-${field.key}`;
          return (
            <div key={field.key} className="space-y-2 text-xs text-zinc-300">
              <label htmlFor={id} className="block">
                {field.label}
                {field.unit ? ` (${field.unit})` : ""}
              </label>
              {field.choices ? (
                <select
                  id={id}
                  className={inputClass}
                  name={`spec_${field.key}`}
                  {...state}
                >
                  <option value="">Unspecified</option>
                  {value && !field.choices.includes(value) && (
                    <option value={value}>{value}</option>
                  )}
                  {field.choices.map((choice) => (
                    <option key={choice}>{choice}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={id}
                  className={inputClass}
                  name={`spec_${field.key}`}
                  type={field.unit ? "number" : "text"}
                  min={field.unit ? 0 : undefined}
                  max={field.unit ? 10000 : undefined}
                  maxLength={field.unit ? undefined : 120}
                  {...state}
                />
              )}
            </div>
          );
        })}
        {customFields.map(([key, value]) => (
          <label key={key} className="space-y-2 text-xs text-zinc-300">
            <span className="block">{key}</span>
            <input
              className={inputClass}
              value={String(value)}
              readOnly={!onChange}
              onChange={(event) => onChange?.(key, event.target.value)}
            />
          </label>
        ))}
      </div>
      {onChange && (
        <div className="mt-6 space-y-3">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-xs text-zinc-300">
              <span className="block">Specification name</span>
              <input
                className={inputClass}
                value={name}
                maxLength={120}
                placeholder="e.g. Lighting"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="space-y-2 text-xs text-zinc-300">
              <span className="block">Specification value</span>
              <input
                className={inputClass}
                value={value}
                maxLength={1000}
                placeholder="e.g. RGB"
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            onClick={addSpecification}
            className="min-h-[44px] rounded-lg border border-white/15 bg-white/10 px-4 text-sm font-semibold hover:bg-white/15"
          >
            Add specification
          </button>
          {error && (
            <p role="alert" className="text-sm text-rose-300">
              {error}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
