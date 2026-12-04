import { MOCK_COMPONENTS } from '@/lib/data/mockHardware';
import type { ProductVariantRow } from './types';

/** Every demo repository sees the same initial variants, regardless of load order. */
export function demoVariantRows(): ProductVariantRow[] {
  return MOCK_COMPONENTS.flatMap(product => (product.variations || []).map(variant => {
    const legacySale = variant.salePrice == null && variant.originalPrice != null && variant.originalPrice > variant.price;
    return {
      id: variant.id, product_id: product.id, sku: variant.sku || variant.id,
      name: variant.name, attribute_type: 'configuration', attribute_value: variant.name,
      price: legacySale ? variant.originalPrice! : variant.price,
      sale_price: variant.salePrice ?? (legacySale ? variant.price : null),
      stock_quantity: variant.stockCount, reserved_quantity: 0, weight_grams: 1500,
      is_active: variant.isActive !== false,
    };
  }));
}
