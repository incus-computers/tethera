export const MAX_CATALOG_IDR = 9_999_999_999;
export const MAX_QUANTITY = 2_147_483_647;

export class AdminInputError extends Error {
  constructor(readonly field: string, message: string) {
    super(message);
  }
}

export function inputObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new AdminInputError(field, `${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

type FieldReader = (value: unknown, field: string) => unknown;

export function readFields<T extends Record<string, FieldReader>>(value: unknown, schema: T, field = "Request") {
  const entries = Object.entries(inputObject(value, field)).filter(([, entry]) => entry !== undefined).map(([key, entry]) => {
    if (!Object.prototype.hasOwnProperty.call(schema, key)) {
      throw new AdminInputError(key, `${field} cannot set ${key}.`);
    }
    return [key, schema[key](entry, key)];
  });
  return Object.fromEntries(entries) as Partial<{ [K in keyof T]: ReturnType<T[K]> }>;
}

export function text(value: unknown, field: string, max: number, required = true): string {
  if (typeof value !== "string" || (required && !value.trim()) || value.length > max || value.includes("\0")) {
    throw new AdminInputError(field, `${field} must be ${required ? "non-empty " : ""}text of up to ${max} characters.`);
  }
  return value.trim();
}

export function boolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new AdminInputError(field, `${field} must be true or false.`);
  return value;
}

export function wholeNumber(value: unknown, field: string, max: number, min = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new AdminInputError(field, `${field} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function rupiah(value: unknown, field: string): number {
  return wholeNumber(value, field, MAX_CATALOG_IDR);
}

export function percentage(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 1e-8) {
    throw new AdminInputError(field, `${field} must be between 0 and 100 with at most two decimal places.`);
  }
  return value;
}
