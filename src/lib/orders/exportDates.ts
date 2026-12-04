import { AdminInputError } from "@/lib/admin/input";

export const ORDER_EXPORT_PERIODS = [
  { value: "today", label: "Today" },
  { value: "last-week", label: "Last week" },
  { value: "last-month", label: "Last month" },
  { value: "custom", label: "Custom date range" },
] as const;

const jakartaClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const dayMs = 86_400_000;
const wibOffsetMs = 7 * 60 * 60 * 1000;

export function orderExportDateTime(value: string | Date) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const fields = Object.fromEntries(jakartaClock.formatToParts(date).map(part => [part.type, part.value]));
  return `${fields.year.padStart(4, "0")}-${fields.month}-${fields.day} ${fields.hour}:${fields.minute}:${fields.second}`;
}

function calendarDate(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AdminInputError("dates", "Choose both a start date and an end date.");
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() === 0 || date.toISOString().slice(0, 10) !== value) {
    throw new AdminInputError("dates", "Choose valid calendar dates.");
  }
  return date;
}

export function orderExportDates(period: string, from?: string | null, to?: string | null, now = new Date()) {
  const today = calendarDate(orderExportDateTime(now).slice(0, 10));
  let first = today;
  let last = today;
  switch (period) {
    case "today": break;
    case "last-week": {
      const monday = today.getTime() - ((today.getUTCDay() + 6) % 7) * dayMs;
      first = new Date(monday - 7 * dayMs);
      last = new Date(monday - dayMs);
      break;
    }
    case "last-month": {
      first = new Date(today);
      first.setUTCMonth(today.getUTCMonth() - 1, 1);
      last = new Date(today);
      last.setUTCDate(0);
      break;
    }
    case "custom":
      first = calendarDate(from);
      last = calendarDate(to);
      break;
    default: throw new AdminInputError("period", "Choose an available export period.");
  }
  if (first > last) throw new AdminInputError("dates", "The end date must be on or after the start date.");
  return {
    from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10),
    startAt: new Date(first.getTime() - wibOffsetMs).toISOString(),
    endBefore: new Date(last.getTime() + dayMs - wibOffsetMs).toISOString(),
  };
}
