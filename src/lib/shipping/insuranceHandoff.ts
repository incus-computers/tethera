export type InsuranceHandoff = "hold" | "pickup_review";

export function getInsuranceHandoff(info: { insurance_handoff?: InsuranceHandoff | null } | null | undefined) {
  return info?.insurance_handoff === "hold" || info?.insurance_handoff === "pickup_review" ? info.insurance_handoff : null;
}

export function shipmentInsuranceHandoff(status: string, pickedUp: boolean, expected: number | null, confirmed: number | null): InsuranceHandoff | null {
  if (expected != null && expected > 0 && expected === confirmed) return null;
  if (pickedUp || status === "returned") return "pickup_review";
  return ["failed", "cancelled", "rejected"].includes(status) ? null : "hold";
}

export const INSURANCE_HANDOFF_MESSAGES = {
  hold: "Full-value insurance is unconfirmed. Hold the parcel and check the booking in Biteship before handing it over.",
  pickup_review: "The carrier reports pickup while full-value insurance is unconfirmed. Review the booking in Biteship immediately.",
} satisfies Record<InsuranceHandoff, string>;

export const INSURANCE_HANDOFF_LABELS = {
  hold: "Insurance hold",
  pickup_review: "Pickup needs insurance review",
} satisfies Record<InsuranceHandoff, string>;
