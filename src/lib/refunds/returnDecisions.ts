import "server-only";
import { auditIdentity, type StaffAuditActor } from "@/lib/admin/audit";
import { hasPermission } from "@/lib/auth/rbac";
import { BaseRepository, DatabaseError, db, getServerSupabase } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { readReturnBenchTests } from "./benchTests";
import { RefundError, requestKey, text } from "./contracts";
import { RETURN_DECISION_OPTIONS, type ReturnDecision, type ReturnDecisionOutcome } from "./returnDecision";

const decisions = new BaseRepository<ReturnDecision>("return_decisions");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readUuid(value: unknown, error: string) {
  if (typeof value !== "string" || !uuidPattern.test(value)) throw new RefundError(error, 400);
  return value.toLowerCase();
}

export async function readReturnDecisions(orderId: string) {
  const records: ReturnDecision[] = [];
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const page = await decisions.findMany({ order_id: orderId }, { orderBy: "recorded_at", orderDirection: "desc", limit, offset });
    records.push(...page);
    if (page.length < limit) return records;
  }
}

function auditDetails(decision: ReturnDecision) {
  return { decision_id: decision.id, decision_outcome: decision.outcome, bench_test_count: decision.bench_test_ids.length };
}

export async function recordReturnDecision(body: unknown, key: unknown, actor: StaffAuditActor) {
  if (!hasPermission(actor.role, "refunds:write")) throw new RefundError("Permission to record return decisions is required.", 403);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RefundError("Enter the return decision.", 400);
  const input = body as Record<string, unknown>;
  if (typeof input.outcome !== "string" || !Object.hasOwn(RETURN_DECISION_OPTIONS, input.outcome)) {
    throw new RefundError("Choose a return decision.", 400);
  }
  const evidenceError = "Select supporting bench tests from this return case.";
  if (!Array.isArray(input.benchTestIds) || input.benchTestIds.length < 1 || input.benchTestIds.length > 100) {
    throw new RefundError(evidenceError, 400);
  }
  const id = requestKey(key);
  const details = {
    rma_id: text(input.rmaId, "return case", 150),
    outcome: input.outcome as ReturnDecisionOutcome,
    reason: text(input.reason, "decision reason", 2000),
    bench_test_ids: Array.from(new Set(input.benchTestIds.map(value => readUuid(value, evidenceError)))).sort(),
    expected_decision_id: input.expectedDecisionId === null
      ? null : readUuid(input.expectedDecisionId, "Invalid previous return decision."),
  };
  if (details.rma_id.includes("\0") || details.reason.includes("\0")) throw new RefundError("Enter valid return decision details.", 400);

  const client = getServerSupabase();
  if (client) {
    const { data: saved, error } = await client.rpc("record_return_decision", { p_id: id, p_decision: details, p_actor: actor });
    if (error?.code === "PT404" || error?.code === "PT409" || error?.code === "22023") {
      throw new RefundError(error.message, error.code === "PT404" ? 404 : error.code === "PT409" ? 409 : 400);
    }
    if (error || !saved?.id) throw new DatabaseError("recordReturnDecision", "return_decisions", error?.code);
    return saved as ReturnDecision;
  }

  return demoTransaction(async () => {
    const rma = await db.rma.returnRequests.findById(details.rma_id);
    if (!rma) throw new RefundError("Return case not found.", 404);
    const previous = await decisions.findById(id);
    if (previous) {
      if (previous.recorded_by !== actor.id || previous.rma_id !== rma.id || previous.outcome !== details.outcome ||
        previous.reason !== details.reason || previous.supersedes_id !== details.expected_decision_id ||
        JSON.stringify(previous.bench_test_ids) !== JSON.stringify(details.bench_test_ids)) {
        throw new RefundError("This decision request conflicts with one already saved.");
      }
      return previous;
    }
    if (rma.status !== "inspected") {
      throw new RefundError("Record the decision after inspection and before closing this return case.");
    }
    const [current] = await decisions.findMany({ rma_id: rma.id }, { orderBy: "revision", orderDirection: "desc", limit: 1 });
    if ((current?.id ?? null) !== details.expected_decision_id) {
      throw new RefundError("The return decision has changed. Reload the case before recording a revision.");
    }
    const tests = new Map((await readReturnBenchTests(rma.order_id)).filter(test => test.rma_id === rma.id).map(test => [test.id, test]));
    if (details.bench_test_ids.some(test => !tests.has(test))) {
      throw new RefundError("Every supporting bench test must belong to this return case.");
    }
    if (rma.warranty_order_item_id && details.bench_test_ids.some(id => tests.get(id)?.order_item_id !== rma.warranty_order_item_id)) {
      throw new RefundError("Select supporting bench tests for the item named in this warranty claim.");
    }
    const { expected_decision_id, ...decision } = details;
    const saved = await decisions.create({
      id, order_id: rma.order_id, ...decision, supersedes_id: expected_decision_id,
      revision: (current?.revision ?? 0) + 1, recorded_at: new Date().toISOString(),
      recorded_by: actor.id, recorded_by_name: actor.name,
    });
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role), action: "RMA_DECISION_RECORDED", entity_type: "rma", entity_id: rma.id,
      before_state: current ? auditDetails(current) : null, after_state: auditDetails(saved),
      changed_fields: ["decision_id", "decision_outcome", "bench_test_count"],
    });
    return saved;
  });
}
