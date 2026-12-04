"use client";
import { useEffect, useState } from "react";
export function PackageProfileEditor({ productId }: { productId: string }) {
  const [data, setData] = useState<any>(null),
    [target, setTarget] = useState("shipping"),
    [weight, setWeight] = useState(""),
    [length, setLength] = useState(""),
    [width, setWidth] = useState(""),
    [height, setHeight] = useState(""),
    [handling, setHandling] = useState("fragile"),
    [share, setShare] = useState(false),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const load = async () => {
    const response = await fetch(
      "/api/admin/products/shipping?productId=" + encodeURIComponent(productId),
      { cache: "no-store" },
    );
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || "Could not load package profiles.");
    setData(result);
  };
  useEffect(() => {
    load().catch((e) => setNotice(e.message));
  }, [productId]);
  useEffect(() => {
    const profile =
      target === "shipping"
        ? data?.shipping
        : target === "assembled_shipping"
          ? data?.assembledShipping
          : data?.variants?.find((v: any) => v.id === target)?.shipping;
    setWeight(String(profile?.weight_grams ?? ""));
    setLength(String(profile?.dimensions_cm?.length ?? ""));
    setWidth(String(profile?.dimensions_cm?.width ?? ""));
    setHeight(String(profile?.dimensions_cm?.height ?? ""));
    setHandling(profile?.handling || "fragile");
    setShare(profile?.variants_share_package === true);
  }, [data, target]);
  const save = async () => {
    setBusy(true);
    setNotice("");
    try {
      const body = {
        productId,
        kind: target === "assembled_shipping" ? target : "shipping",
        variantId: ["shipping", "assembled_shipping"].includes(target)
          ? null
          : target,
        variantsSharePackage: share,
        profile: {
          weight_grams: Number(weight),
          dimensions_cm: {
            length: Number(length),
            width: Number(width),
            height: Number(height),
          },
          handling,
        },
      };
      const response = await fetch("/api/admin/products/shipping", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Could not save measurements.");
      await load();
      setNotice("Packed measurements saved.");
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  };
  const cls =
    "min-h-[44px] bg-slate-950 border border-slate-700 rounded-lg p-2 w-full text-xs";
  return (
    <section aria-label="Packed shipping measurements" className="space-y-3">
      <h2 className="text-xl font-bold">Packed shipping measurements</h2>
      <p className="text-xs text-slate-400">
        Measure the packed parcel, including protection. Variants need their own
        profile unless their packaging is explicitly shared. Assembled PCs use a
        separate fragile profile.
      </p>
      <select
        aria-label="Package profile"
        className={cls}
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="shipping">Product in retail packaging</option>
        <option value="assembled_shipping">Assembled PC in shipping box</option>
        {data?.variants?.map((v: any) => (
          <option key={v.id} value={v.id}>
            Variant: {v.name} ({v.sku})
          </option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        {[
          ["Packed weight (g)", weight, setWeight],
          ["Length (cm)", length, setLength],
          ["Width (cm)", width, setWidth],
          ["Height (cm)", height, setHeight],
        ].map(([label, value, setter]) => (
          <label key={label as string} className="text-xs space-y-1">
            <span>{label as string}</span>
            <input
              className={cls}
              inputMode="numeric"
              value={value as string}
              onChange={(e) => (setter as (v: string) => void)(e.target.value)}
            />
          </label>
        ))}
      </div>
      <select
        aria-label="Package handling"
        className={cls}
        value={handling}
        onChange={(e) => setHandling(e.target.value)}
      >
        <option value="fragile">Fragile electronics</option>
        <option value="standard">Standard retail package</option>
      </select>
      {["shipping", "assembled_shipping"].includes(target) && (
        <label className="text-xs flex gap-2">
          <input
            type="checkbox"
            checked={share}
            onChange={(e) => setShare(e.target.checked)}
          />
          All variants use these same packed measurements
        </label>
      )}
      <button
        type="button"
        className={cls}
        disabled={busy || !data}
        onClick={save}
      >
        {busy ? "Saving..." : "Save package profile"}
      </button>
      {notice && (
        <p role="status" className="text-xs">
          {notice}
        </p>
      )}
    </section>
  );
}
