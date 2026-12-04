import "server-only";
import { BaseRepository, db } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";

const counters = new BaseRepository<{ id: string; lastNumber: number }>(
  "order_number_counters",
);

export async function nextDemoOrderNumber(now = new Date()): Promise<string> {
  await db.orders.findMany();
  await counters.findMany();
  return demoTransaction(async () => {
    const year = new Intl.DateTimeFormat("en", {
      year: "numeric",
      timeZone: "Asia/Jakarta",
    }).format(now);
    const prefix = `INC${year}`;
    const existing = await counters.findById(year);
    const orders = await db.orders.findMany();
    const highest = orders.reduce((last, order) => {
      if (!order.order_number.startsWith(prefix)) return last;
      const number = order.order_number.slice(prefix.length);
      return /^\d{4,}$/.test(number) ? Math.max(last, Number(number)) : last;
    }, existing?.lastNumber ?? 0);
    const lastNumber = highest + 1;
    if (existing) await counters.update(year, { lastNumber });
    else await counters.create({ id: year, lastNumber });
    return prefix + String(lastNumber).padStart(4, "0");
  });
}
