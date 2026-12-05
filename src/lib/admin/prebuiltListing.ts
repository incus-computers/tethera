import "server-only";
import { readBuilderSelections } from "@/lib/builder/catalog";
import { requiredBuildSlots } from "@/lib/builder/buildRequirements";
import { includesCpuCooler } from "@/lib/data/hardwareSpecs";
import {
  resolveBuilderParts,
  replacementIssues,
} from "@/lib/builder/configuration";
import {
  PREBUILT_CATEGORY,
  PREBUILT_COMPONENTS,
} from "@/lib/data/prebuiltComponents";
import type { Product } from "@/lib/db/types";
import { AdminInputError, inputObject, text } from "./input";

export async function preparePrebuiltListing(
  fields: Partial<Product>,
  existing?: Product,
) {
  const category = fields.category_slug ?? existing?.category_slug;
  if (category !== PREBUILT_CATEGORY) {
    if (fields.specs?.builderParts !== undefined)
      throw new AdminInputError(
        "builderParts",
        "Components can be assigned to a prebuilt PC listing.",
      );
    return;
  }
  if (
    fields.specs?.systemType !== undefined &&
    !["gaming", "workstation"].includes(fields.specs.systemType)
  )
    throw new AdminInputError("systemType", "Choose Gaming or Workstation.");
  if (
    existing &&
    fields.specs?.builderParts === undefined &&
    fields.category_slug === undefined
  )
    return;
  fields.pc_builder_slot = null;
  const raw = inputObject(
    fields.specs?.builderParts ?? existing?.specs?.builderParts,
    "PC components",
  );
  const entries = Object.entries(raw).map(([slot, value]) => {
    if (!PREBUILT_COMPONENTS.some(([key]) => key === slot))
      throw new AdminInputError(
        "builderParts",
        "Choose a valid PC component slot.",
      );
    const id = text(value, "Component", 160);
    if (/[:,]/.test(id))
      throw new AdminInputError("builderParts", "Choose a valid component.");
    return [slot, id];
  });
  const catalog = await readBuilderSelections(entries.map(([, id]) => id));
  const { slots, rejected } = resolveBuilderParts(
    entries.map((entry) => entry.join(":")).join(","),
    catalog,
  );
  if (rejected.length)
    throw new AdminInputError(
      "builderParts",
      "A selected component or variant is unavailable or belongs to a different slot.",
    );
  const bundledCooler = includesCpuCooler(slots.cpu?.specs, slots.cpu?.selectedAttributes);
  const missing = requiredBuildSlots(bundledCooler).filter((slot) => !slots[slot]);
  if (missing.length)
    throw new AdminInputError(
      "builderParts",
      `Select the required PC components: ${missing.join(", ")}.`,
    );
  const issues = Object.entries(slots).flatMap(([slot, part]) =>
    part ? replacementIssues(slot as keyof typeof slots, part, slots) : [],
  );
  if (issues.length)
    throw new AdminInputError(
      "builderParts",
      Array.from(new Set(issues)).join(" "),
    );
  const specs = { ...existing?.specs, ...fields.specs };
  if (
    specs.systemType !== undefined &&
    !["gaming", "workstation"].includes(specs.systemType)
  )
    throw new AdminInputError("systemType", "Choose Gaming or Workstation.");
  fields.specs = {
    ...fields.specs,
    prebuilt: true,
    systemType: specs.systemType ?? "gaming",
    builderParts: Object.fromEntries(
      Object.entries(slots)
        .filter(([, part]) => part)
        .map(([slot, part]) => [slot, part!.id]),
    ),
    ...Object.fromEntries(
      PREBUILT_COMPONENTS.map(([slot, label]) => [
        label,
        slots[slot]?.name ?? (slot === "cooler" && bundledCooler ? "Included with the boxed CPU" : ""),
      ]),
    ),
  };
}
