import type { Promotion, PromotionDiscountType } from "@/lib/db/types";
import { AdminInputError, boolean, MAX_QUANTITY, percentage, readFields, rupiah, text, wholeNumber } from "./input";

const TYPES: ReadonlySet<string> = new Set<PromotionDiscountType>(["percentage", "fixed_amount", "free_shipping", "buy_x_get_y"]);

function promotionDate(value: unknown, field: string, endOfDay = false) {
  if (value === null) return null;
  const input = text(value, field, 40);
  const parsed = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(input);
  if (parsed) {
    const [, day, hour, minute, seconds = "00", fraction = "", zone = "+07:00"] = parsed;
    const midnight = new Date(day + "T00:00:00Z");
    if (Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === day &&
        (!hour || (Number(hour) < 24 && Number(minute) < 60 && Number(seconds) < 60))) {
      const time = hour ? `${hour}:${minute}:${seconds}${fraction}` : endOfDay ? "23:59:59.999" : "00:00:00";
      const instant = new Date(`${day}T${time}${zone}`);
      if (Number.isFinite(instant.getTime())) return instant.toISOString();
    }
  }
  throw new AdminInputError(field, `${field} must be a valid date or ISO date and time.`);
}

function readRule(value: unknown) {
  if (value === null) return null;
  const rule = readFields(value, {
    buy_sku: (v, f) => text(v, f, 160), get_sku: (v, f) => text(v, f, 160),
    buy_quantity: (v, f) => wholeNumber(v, f, MAX_QUANTITY, 1),
    get_discount_percent: percentage,
  }, "Buy X Get Y");
  const { buy_sku, get_sku, buy_quantity, get_discount_percent } = rule;
  if (!buy_sku || !get_sku || buy_quantity === undefined || get_discount_percent === undefined) {
    throw new AdminInputError("buy_x_get_y", "Buy X Get Y requires both SKUs, a buy quantity, and a discount percentage.");
  }
  return { buy_sku, buy_quantity, get_sku, get_discount_percent };
}

function limit(value: unknown, field: string) {
  return value === null ? null : wholeNumber(value, field, MAX_QUANTITY);
}

function selection(value: unknown, field: string) {
  if (!Array.isArray(value) || value.length > 100) throw new AdminInputError(field, `${field} may contain up to 100 entries.`);
  return Array.from(new Set(value.map(item => text(item, field, 160))));
}

function mirror<T>(left: T | undefined, right: T | undefined, field: string): T | undefined {
  if (left !== undefined && right !== undefined && left !== right) throw new AdminInputError(field, `Conflicting values for ${field}.`);
  return left !== undefined ? left : right;
}

export function readPromotionFields(input: unknown) {
  const { starts_at, start_date, ends_at, end_date, max_global_uses, usage_limit, ...fields } = readFields(input, {
    code: (v, f) => {
      const code = text(v, f, 64).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(code)) throw new AdminInputError(f, "Promo codes use up to 64 letters, numbers, hyphens and underscores.");
      return code;
    },
    title: (v, f) => text(v, f, 200),
    description: (v, f) => text(v, f, 4000, false),
    is_active: boolean,
    discount_type: (v, f) => {
      if (typeof v !== "string" || !TYPES.has(v)) throw new AdminInputError(f, "Choose a supported discount type.");
      return v as PromotionDiscountType;
    },
    discount_value: (v, f) => {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new AdminInputError(f, "Discount value must be a number.");
      return v;
    },
    min_spend: (v, f) => v === null ? null : rupiah(v, f),
    max_discount: (v, f) => v === null ? null : rupiah(v, f),
    starts_at: promotionDate, start_date: promotionDate,
    ends_at: (v, f) => promotionDate(v, f, true), end_date: (v, f) => promotionDate(v, f, true),
    max_global_uses: limit, usage_limit: limit, max_uses_per_user: limit,
    eligible_categories: selection, eligible_product_ids: selection, buy_x_get_y: readRule,
  }, "Promotion");
  const startsAt = mirror(starts_at, start_date, "start date");
  const endsAt = mirror(ends_at, end_date, "end date");
  const globalLimit = mirror(max_global_uses, usage_limit, "global usage limit");
  return {
    ...fields,
    ...(startsAt !== undefined && { starts_at: startsAt, start_date: startsAt }),
    ...(endsAt !== undefined && { ends_at: endsAt, end_date: endsAt }),
    ...(globalLimit !== undefined && { max_global_uses: globalLimit, usage_limit: globalLimit }),
  };
}

function checkPromotion(fields: Partial<Promotion>) {
  if (fields.discount_type === "percentage") {
    const pct = percentage(fields.discount_value, "Percentage discount");
    if (pct <= 0) throw new AdminInputError("discount_value", "Percentage discount must be greater than 0.");
  } else if (fields.discount_type === "fixed_amount") {
    const amount = rupiah(fields.discount_value, "Discount value");
    if (amount <= 0) throw new AdminInputError("discount_value", "Fixed discount amount must be greater than 0.");
  } else {
    rupiah(fields.discount_value, "Discount value");
  }
  if (fields.discount_type === "buy_x_get_y" && !readRule(fields.buy_x_get_y ?? null)) {
    throw new AdminInputError("buy_x_get_y", "Enter a Buy X Get Y rule.");
  }
  const start = fields.starts_at ?? fields.start_date;
  const end = fields.ends_at ?? fields.end_date;
  if (start && end && Date.parse(end) < Date.parse(start)) {
    throw new AdminInputError("ends_at", "The end date must be on or after the start date.");
  }
}

export function readPromotionCreation(input: unknown, now = new Date()) {
  const fields = readPromotionFields(input);
  const { code, title } = fields;
  if (!code || !title) throw new AdminInputError("promotion", "Promotion code and title are required.");
  const startsAt = fields.starts_at === undefined ? now.toISOString() : fields.starts_at;
  const defaultEnd = new Date(Math.max(now.getTime(), startsAt ? Date.parse(startsAt) : 0) + 30 * 86400000).toISOString();
  const endsAt = fields.ends_at === undefined ? defaultEnd : fields.ends_at;
  const promotion = {
    description: "", is_active: true, discount_type: "percentage" as const, discount_value: 0,
    ...fields, code, title, starts_at: startsAt, start_date: startsAt, ends_at: endsAt, end_date: endsAt,
  };
  if (promotion.discount_type !== "buy_x_get_y" && promotion.buy_x_get_y) {
    throw new AdminInputError("buy_x_get_y", "Use the Buy X Get Y discount type for this rule.");
  }
  checkPromotion(promotion);
  return promotion;
}

export function readPromotionUpdate(input: unknown, current: Promotion) {
  const fields = readPromotionFields(input);
  if (!Object.keys(fields).length) throw new AdminInputError("promotion", "Supply at least one promotion change.");
  if ((fields.discount_type ?? current.discount_type) !== "buy_x_get_y") {
    if (fields.buy_x_get_y) throw new AdminInputError("buy_x_get_y", "Use the Buy X Get Y discount type for this rule.");
    if (fields.discount_type !== undefined) fields.buy_x_get_y = null;
  }
  checkPromotion({ ...current, ...fields });
  return fields;
}
