/** Copy only explicitly allowed scalar JSON fields, including legacy null values. */
export function scalarFields<const Key extends string>(value: unknown, keys: readonly Key[]) {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const fields: Partial<Record<Key, string | number | boolean | null>> = {};
  for (const key of keys) {
    if (!Object.hasOwn(source, key)) continue;
    const entry = source[key];
    if (entry === null || typeof entry === "string" || typeof entry === "boolean" ||
      (typeof entry === "number" && Number.isFinite(entry))) fields[key] = entry;
  }
  return fields;
}

export function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
