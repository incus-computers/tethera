export function isSyntheticPhoneEmail(email: unknown): boolean {
  return typeof email === "string" && email.trim().toLowerCase().endsWith("@phone.invalid");
}
