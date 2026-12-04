export const BENCH_TEST_RESULTS = {
  fault_confirmed: "Fault confirmed",
  no_fault_found: "No fault found",
  inconclusive: "Inconclusive",
} as const;

export type BenchTestResult = keyof typeof BENCH_TEST_RESULTS;

export interface BenchTest {
  id: string;
  rma_id: string;
  order_id: string;
  order_item_id: string;
  reported_fault: string;
  tests_performed: string;
  observations: string;
  result: BenchTestResult;
  recorded_by: string;
  recorded_by_name: string;
  recorded_at: string;
}
