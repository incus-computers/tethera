import "server-only";
import { auditIdentity, type StaffAuditActor } from "@/lib/admin/audit";
import { hasPermission } from "@/lib/auth/rbac";
import { BaseRepository, DatabaseError, db, getServerSupabase } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { BENCH_TEST_RESULTS, type BenchTest, type BenchTestResult } from "./benchTest";
import { RefundError, requestKey, text } from "./contracts";

const benchTests = new BaseRepository<BenchTest>("return_bench_tests");

export async function readReturnBenchTests(orderId: string) {
  const records: BenchTest[] = [];
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const page = await benchTests.findMany({ order_id: orderId }, { orderBy: "recorded_at", orderDirection: "desc", limit, offset });
    records.push(...page);
    if (page.length < limit) return records;
  }
}

export async function recordReturnBenchTest(body: unknown, key: unknown, actor: StaffAuditActor) {
  if (!hasPermission(actor.role, "returns:inspect")) throw new RefundError("Return inspection permission required.", 403);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RefundError("Enter the bench-test details.", 400);
  const data = body as Record<string, unknown>;
  if (typeof data.result !== "string" || !Object.hasOwn(BENCH_TEST_RESULTS, data.result)) {
    throw new RefundError("Choose a bench-test result.", 400);
  }
  const id = requestKey(key);
  const details = {
    rma_id: text(data.rmaId, "return case", 150),
    order_item_id: text(data.orderItemId, "returned item", 150),
    reported_fault: text(data.reportedFault, "reported fault", 1000),
    tests_performed: text(data.testsPerformed, "tests performed", 2000),
    observations: text(data.observations, "observations", 3000),
    result: data.result as BenchTestResult,
  };
  if (Object.values(details).some(value => value.includes("\0"))) throw new RefundError("Enter valid bench-test details.", 400);

  const client = getServerSupabase();
  if (client) {
    const { data: saved, error } = await client.rpc("record_return_bench_test", {
      p_id: id, p_test: details, p_actor: actor,
    });
    if (error?.code === "PT404" || error?.code === "PT409" || error?.code === "22023") {
      throw new RefundError(error.message, error.code === "PT404" ? 404 : error.code === "PT409" ? 409 : 400);
    }
    if (error || !saved?.id) throw new DatabaseError("recordReturnBenchTest", "return_bench_tests", error?.code);
    return saved as BenchTest;
  }

  return demoTransaction(async () => {
    const rma = await db.rma.returnRequests.findById(details.rma_id);
    if (!rma) throw new RefundError("Return case not found.", 404);
    const previous = await benchTests.findById(id);
    if (previous) {
      if (previous.recorded_by !== actor.id || (Object.keys(details) as (keyof typeof details)[]).some(key => previous[key] !== details[key])) {
        throw new RefundError("This bench test request conflicts with one already saved.");
      }
      return previous;
    }
    if (!["item_received", "inspected"].includes(rma.status)) {
      throw new RefundError("Bench tests can be recorded after the item is received and before the case is closed.");
    }
    const { items } = await db.orders.getOrderWithItems(rma.order_id);
    if (!items.some(item => item.id === details.order_item_id && item.product_id)) {
      throw new RefundError("This item does not belong to the return order.", 404);
    }
    if (rma.warranty_order_item_id && details.order_item_id !== rma.warranty_order_item_id) {
      throw new RefundError("Record the bench test for the item named in this warranty claim.");
    }
    const saved = await benchTests.create({
      id, order_id: rma.order_id, ...details, recorded_at: new Date().toISOString(),
      recorded_by: actor.id, recorded_by_name: actor.name,
    });
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role), action: "RMA_BENCH_TEST_RECORDED", entity_type: "rma", entity_id: rma.id,
      after_state: { bench_test_id: id, order_item_id: saved.order_item_id, bench_result: saved.result },
      changed_fields: ["bench_test_id", "order_item_id", "bench_result"],
    });
    return saved;
  });
}
