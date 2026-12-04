import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { nextDemoOrderNumber } from "@/lib/orders/orderNumbers";
import { bootstrapPostgres } from "./support/postgres";

describe("Incus demo order numbers", () => {
  it("allocates distinct sequential numbers and resets for the Jakarta calendar year", async () => {
    const date = new Date("2040-06-01T00:00:00Z");
    const numbers = await Promise.all(
      Array.from({ length: 10 }, () => nextDemoOrderNumber(date)),
    );
    expect(numbers).toEqual(
      Array.from(
        { length: 10 },
        (_, index) => `INC2040${String(index + 1).padStart(4, "0")}`,
      ),
    );
    expect(await nextDemoOrderNumber(new Date("2040-12-31T17:00:00Z"))).toBe(
      "INC20410001",
    );
  });
});

describe("Incus database order numbers", () => {
  let pg: Awaited<ReturnType<typeof bootstrapPostgres>>;
  beforeAll(async () => {
    pg = await bootstrapPostgres();
  });
  afterAll(async () => {
    await pg?.close();
  });
  const insert = async (number: string | null = null) => {
    const result = await pg.query<{ order_number: string }>(
      "insert into public.orders(id,order_number,customer_name,customer_email,customer_phone,fulfillment_type,subtotal,total) values ($1,$2,'Fixture','invoice@example.test','081234567890','click_and_collect',1000,1000) returning order_number",
      [randomUUID(), number],
    );
    return result.rows[0].order_number;
  };

  it("generates year-based invoice numbers, advances imported numbers, and avoids reuse after deletion", async () => {
    const year = (
      await pg.query<{ year: string }>(
        "select extract(year from current_timestamp at time zone 'Asia/Jakarta')::text as year",
      )
    ).rows[0].year;
    expect(await insert()).toBe(`INC${year}0001`);
    const allocated = await Promise.all(
      Array.from({ length: 5 }, () => insert()),
    );
    expect(new Set(allocated).size).toBe(5);
    expect(allocated.sort()).toEqual(
      [2, 3, 4, 5, 6].map((n) => `INC${year}${String(n).padStart(4, "0")}`),
    );
    await pg.query("delete from public.orders where order_number=$1", [
      `INC${year}0006`,
    ]);
    expect(await insert()).toBe(`INC${year}0007`);
    expect(await insert(`INC${year}1520`)).toBe(`INC${year}1520`);
    expect(await insert()).toBe(`INC${year}1521`);
    expect(await insert("LEGACY-ORDER-001")).toBe("LEGACY-ORDER-001");
  });

  it("rolls back an unused invoice number with a failed order transaction", async () => {
    await pg.exec("begin");
    const failed = await insert();
    await pg.exec("rollback");
    expect(await insert()).toBe(failed);
  });

  it("keeps numbers unique when the sequence exceeds four digits", async () => {
    const year = (
      await pg.query<{ year: string }>(
        "select extract(year from current_timestamp at time zone 'Asia/Jakarta')::text as year",
      )
    ).rows[0].year;
    await insert(`INC${year}9999`);
    expect(await insert()).toBe(`INC${year}10000`);
  });
});
