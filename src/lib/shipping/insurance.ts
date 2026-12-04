/** Indicative Biteship premium for unquoted goods and the isolated shipping demo. */
export function estimateShippingInsurance(goodsValue: number): number {
  return Math.ceil(Math.max(0, goodsValue) / 200);
}
