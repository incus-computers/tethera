export const PRODUCT_TEXT_SORTS = [
  { value: "sku-asc", label: "SKU low to high" },
  { value: "sku-desc", label: "SKU high to low" },
  { value: "name-asc", label: "Product name A–Z" },
  { value: "name-desc", label: "Product name Z–A" },
] as const;

type TextSort = (typeof PRODUCT_TEXT_SORTS)[number]["value"];

export function isProductTextSort(sort?: string): sort is TextSort {
  return PRODUCT_TEXT_SORTS.some(option => option.value === sort);
}

function skuKey(sku: string) {
  return (sku.toLowerCase().match(/\d+|\D+/g) ?? []).map(part => {
    if (!/^\d/.test(part)) return `1${part}`;
    const digits = part.replace(/^0+/, "") || "0";
    return `0${String(digits.length).padStart(8, "0")}${digits}`;
  });
}

function compareKeys(left: string[], right: string[]) {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return left.length - right.length;
}

export function sortProductsByText<T extends { id: string; name: string; sku: string }>(products: T[], sort: TextSort) {
  const direction = sort.endsWith("asc") ? 1 : -1;
  const bySku = sort.startsWith("sku");
  return products.map(product => ({ product, key: bySku ? skuKey(product.sku) : [product.name.toLowerCase()] }))
    .sort((left, right) => direction * compareKeys(left.key, right.key) || left.product.id.localeCompare(right.product.id))
    .map(({ product }) => product);
}
