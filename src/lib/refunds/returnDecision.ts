export const RETURN_DECISION_OPTIONS = {
  repair: "Repair",
  replacement: "Replacement",
  refund: "Refund",
  rejection: "Rejection",
} as const;

export type ReturnDecisionOutcome = keyof typeof RETURN_DECISION_OPTIONS;

export interface ReturnDecision {
  id: string;
  rma_id: string;
  order_id: string;
  outcome: ReturnDecisionOutcome;
  reason: string;
  bench_test_ids: string[];
  supersedes_id: string | null;
  revision: number;
  recorded_by: string;
  recorded_by_name: string;
  recorded_at: string;
}
