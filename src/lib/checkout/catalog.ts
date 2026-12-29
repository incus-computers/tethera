import "server-only";
import { createHash } from "crypto";
import { db, BaseRepository, ProductVariantRow, Product, OrderItem } from "@/lib/db";
import { MOCK_COMPONENTS, SERVICE_TIERS } from "@/lib/data/mockHardware";
import { isDemoMode } from "@/lib/runtime/environment";
import { ShippableItem } from "@/lib/shipping/types";
import { CheckoutError } from "./errors";
import { catalogParcel } from "@/lib/shipping/packages";
import { normalizeIndonesianPhone } from "@/lib/i18n/indonesia";
import type { PolicyAcceptance } from "@/lib/storefront/types";
import { formFactorRank, includesCpuCooler, normalizeHardwareSpecs } from "@/lib/data/hardwareSpecs";
import { cpuHasIntegratedGraphics, requiredBuildSlots } from "@/lib/builder/buildRequirements";

export const MAX_QUANTITY = 100;
export function integer(value: unknown, label: string, min = 0, max = 9_999_999_999): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new CheckoutError(`Invalid ${label}.`);
  return value;
}
export function money(value: unknown, label = "catalog price"): number {
  const n = typeof value === "string" && /^\d+(\.0+)?$/.test(value) ? Number(value) : value;
  return integer(n, label);
}
function text(value: unknown, label: string, max = 250): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new CheckoutError(`Invalid ${label}.`);
  return value.trim();
}
export const checkoutProducts = new BaseRepository<Product>("products");
export const checkoutVariants = new BaseRepository<ProductVariantRow>("product_variants");
export interface Selection { productId: string; variantId: string | null; quantity: number }
export interface CheckoutInput {
  customer: { name: string; email: string; phone: string; customerId: string };
  fulfillmentType: "delivery" | "click_and_collect";
  items: Selection[];
  builds: { name: string; parts: Record<string, Selection>; serviceId: string }[];
  address: Record<string, any> | null;
  rate: { courierId: string; serviceCode: string } | null;
  promoCode: string | null;
  notes: string;
  expectedTotal: number | null;
  expectedInsuranceFee?: number;
  policyAcceptance?: PolicyAcceptance;
}
function selection(item: any): Selection {
  if (!item || typeof item !== "object" || Array.isArray(item)) throw new CheckoutError("Invalid cart item.");
  const raw=item.item || item;
  const selected=item.variantId || item.variationId || item.variant_id || raw.variantId || raw.variationId;
  const variantId=selected?text(selected,"variant identifier",100):null;
  let productId=text(raw.parentProductId ?? item.product_id ?? raw.id,"product identifier",250);
  // Existing storefront variation tiles carry a composite display ID.
  if(variantId && productId.endsWith(`-var-${variantId}`)) productId=productId.slice(0,-(`-var-${variantId}`).length);
  return { productId:text(productId,"product identifier",100), variantId,
    quantity: integer(item.quantity === undefined ? 1 : item.quantity, "quantity", 1, MAX_QUANTITY) };
}
export function normalizeBasket(body: any): Pick<CheckoutInput, "items" | "builds"> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CheckoutError("Invalid basket.");
  if ((body.items !== undefined && !Array.isArray(body.items)) || (body.customPCs !== undefined && !Array.isArray(body.customPCs))) throw new CheckoutError("Invalid basket.");
  const items = (body.items || []).map(selection);
  const builds = (body.customPCs || []).filter((pc: any) => !pc?.isPrebuilt).map((pc: any) => {
    if (!pc?.parts || typeof pc.parts !== "object" || Array.isArray(pc.parts) || Object.keys(pc.parts).length > 20) throw new CheckoutError("Invalid build parts.");
    const parts: Record<string, Selection> = Object.create(null);
    for (const key of Object.keys(pc.parts).sort()) if (pc.parts[key]) {
      if (!["cpu","cooler","motherboard","ram","gpu","storage_primary","storage_secondary","storage_tertiary","case","psu","os","mouse","keyboard","headphones","mousepad","other_peripherals"].includes(key)) throw new CheckoutError("Unknown build slot.");
      parts[key] = selection({ ...pc.parts[key], quantity: 1 });
    }
    const tier = SERVICE_TIERS.find(t => pc.serviceTier?.id ? t.id === pc.serviceTier.id : t.name === pc.serviceTier?.name);
    if (!tier) throw new CheckoutError("Unknown assembly service.");
    return { name: text(pc.name || "Custom PC", "build name", 100), parts, serviceId: tier.id };
  });
  for (const pc of (body.customPCs || []).filter((pc: any) => pc?.isPrebuilt)) items.push(selection({id:pc.catalogProductId,quantity:1}));
  if (!items.length && !builds.length) throw new CheckoutError("Your basket is empty.");
  if (items.length > 100 || builds.length > 10 || items.length + builds.reduce((n: number, b: any) => n + Object.keys(b.parts).length, 0) > 100) throw new CheckoutError("Basket is too large.");
  return { items, builds };
}

export function normalizePromoCode(code: unknown) {
  return text(code, "promotion code", 80).toUpperCase();
}

function deliveryPostcode(address: any): string {
  if (!address || typeof address !== "object") throw new CheckoutError("Delivery address required.");
  if (address.country !== undefined && address.country !== "Indonesia" && address.country !== "ID") throw new CheckoutError("Delivery is available only within Indonesia.");
  const postalCode = text(address.postalCode, "delivery postalCode");
  if (!/^\d{5}$/.test(postalCode)) throw new CheckoutError("Invalid Indonesian postal code.");
  return postalCode;
}

export function normalizeShippingRates(body: any) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CheckoutError("Invalid shipping rates request.");
  return { ...normalizeBasket(body), address: { postalCode: deliveryPostcode(body.shippingAddress) } };
}

export function normalizeCheckout(body: any): CheckoutInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CheckoutError("Invalid checkout request.");
  const c = body.customer;
  if (!c?.name || !c?.email || !c?.phone) throw new CheckoutError("Customer name, phone, and email are required.");
  const email = text(c.email, "email").toLowerCase();
  let phone:string;
  try { phone=normalizeIndonesianPhone(c.phone); } catch(error) { throw new CheckoutError((error as Error).message); }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[\d\s()-]{8,30}$/.test(phone)) throw new CheckoutError("Invalid email or phone.");
  if (!["delivery", "click_and_collect"].includes(body.fulfillmentType)) throw new CheckoutError("Invalid fulfillment type.");
  const { items, builds } = normalizeBasket(body);
  let address: Record<string, any> | null = null, rate: CheckoutInput["rate"] = null;
  if (body.fulfillmentType === "delivery") {
    const a = body.shippingAddress;
    const postalCode = deliveryPostcode(a);
    address = {};
    for (const key of ["street", "subdistrict", "city", "province"]) address[key] = text(a[key], `delivery ${key}`);
    address.postalCode = postalCode;
    for (const key of ["unit", "deliveryNotes"]) address[key] = a[key] ? text(a[key], key, 1000) : "";
    address.country = "Indonesia";
    // Rate and booking use this same saved destination, rather than a previous browser location.
    // Postal routing is saved and reused; stale area IDs/coordinates from browser location state are ignored.
    rate = { courierId: text(body.selectedRate?.courierId, "courier", 40), serviceCode: text(body.selectedRate?.serviceCode, "courier service", 80) };
  }
  let policy:PolicyAcceptance|undefined;
  if (body.policyAcceptance !== undefined) {
    const a=body.policyAcceptance;
    if(!a || a.accepted!==true || !["id","en"].includes(a.locale) || typeof a.version!=="string" || a.version.length>60 || typeof a.hash!=="string" || !/^[a-f0-9]{64}$/.test(a.hash)) throw new CheckoutError("Please read and accept the purchase terms and warranty policy.");
    policy={accepted:true,version:a.version,hash:a.hash,locale:a.locale};
  }
  return { customer: { name: text(c.name, "customer name", 120), email, phone, customerId: text(c.customerId, "verified owner", 150) }, fulfillmentType: body.fulfillmentType,
    items, builds, address, rate, promoCode: body.promoCode ? normalizePromoCode(body.promoCode) : null,
    notes: body.notes ? text(body.notes, "notes", 2000) : "", expectedTotal: body.expectedTotal === undefined ? null : integer(body.expectedTotal, "expected total"),
    ...(body.expectedInsuranceFee !== undefined ? { expectedInsuranceFee: integer(body.expectedInsuranceFee, "expected shipping insurance") } : {}), ...(policy?{policyAcceptance:policy}:{}) };
}
export function checkoutFingerprint(input: CheckoutInput) { return createHash("sha256").update(JSON.stringify(input)).digest("hex"); }
export function catalogSnapshot(p: Product) { return { id: p.id, is_active: p.is_active, retail_price: p.retail_price, sale_price: p.sale_price ?? null, specs: p.specs || {}, sku: p.sku, name: p.name, category_id: p.category_id ?? null, category_slug: p.category_slug ?? null, pc_builder_slot: p.pc_builder_slot ?? null, warranty_months: p.warranty_months ?? null }; }
export function variantSnapshot(v: ProductVariantRow) {
  return {
    id: v.id, product_id: v.product_id, is_active: v.is_active, price: v.price, sale_price: v.sale_price ?? null,
    sku: v.sku, name: v.name, weight_grams: v.weight_grams ?? null, shipping: v.shipping ?? null,
    attribute_type: v.attribute_type, attribute_value: v.attribute_value, attributes: v.attributes ?? null,
  };
}

export async function priceBasket(input: Pick<CheckoutInput, "items" | "builds" | "address">) {
  const lines: Partial<OrderItem>[] = [], catalog = new Map<string, any>(), variants = new Map<string, any>();
  const stock = new Map<string, Selection>(), packages: ShippableItem[] = [], eligibleItems: any[] = [];
  let subtotal = 0, assemblyFee = 0;
  async function resolve(s: Selection, build?: string, slot?: string) {
    const p = await checkoutProducts.findById(s.productId);
    if (!p?.is_active) throw new CheckoutError("A selected product is unavailable.", 409);
    catalog.set(p.id, catalogSnapshot(p));
    let v: ProductVariantRow | null = null;
    if (s.variantId) {
      v = await checkoutVariants.findById(s.variantId);
      if (!v?.is_active || v.product_id !== p.id) throw new CheckoutError("The selected variant is unavailable for this product.", 409);
      variants.set(v.id, variantSnapshot(v));
    } else {
      const options = await checkoutVariants.findMany({ product_id: p.id, is_active: true }, { limit: 1 });
      const legacyOnly = !options.length && (p.variations || p.specs?.variations)?.length &&
        !(await checkoutVariants.findMany({ product_id: p.id }, { limit: 1 })).length;
      if (options.length || legacyOnly) throw new CheckoutError("Choose an available product variant.", 409);
    }
    if (slot) {
      const expectedSlot = slot === "storage_secondary" || slot === "storage_tertiary" ? "storage_primary" : slot;
      if (!p.pc_builder_slot || (p.pc_builder_slot !== expectedSlot && p.pc_builder_slot !== slot)) throw new CheckoutError(`Invalid product for build slot ${slot}.`);
    }
    const unit = money(v ? v.sale_price ?? v.price : p.sale_price ?? p.retail_price);
    if (unit === 0) throw new CheckoutError(`${v?.name ?? p.name} is unavailable until its selling price is set.`, 409);
    subtotal = integer(subtotal + unit * s.quantity, "basket total");
    const key = JSON.stringify([p.id, v?.id || null]);
    const existing = stock.get(key);
    stock.set(key, { ...s, quantity: integer((existing?.quantity || 0) + s.quantity, "combined quantity", 1, MAX_QUANTITY) });
    const rawCost = v?.cost_price ?? p.cost_price ?? null;
    const unitCost = typeof rawCost === "number" && Number.isSafeInteger(rawCost) && rawCost >= 0 ? rawCost : null;
    lines.push({ product_id: p.id, variant_id: v?.id || null, quantity: s.quantity, unit_price: unit, unit_cost_snapshot: unitCost, is_custom_build: !!build,
      product_title_snapshot: p.name, sku_snapshot: v?.sku || p.sku, variant_title_snapshot: v?.name || null,
      checkout_metadata: { warrantyMonths: p.warranty_months ?? null, ...(build ? { build, slot } : {}) } } as any);
    eligibleItems.push({ lineIndex:lines.length-1, product_id: p.id, category_slug: p.category_slug, quantity: s.quantity, unit_price: unit,sku:v?.sku||p.sku });
    return { p, v, unit };
  }
  function parcel(p:Product,v:ProductVariantRow|null,unit:number,quantity:number,assembled=false):ShippableItem {
    try{return catalogParcel(p,v,unit,quantity,assembled);}catch{throw new CheckoutError("Shipping package information is incomplete. Configure this product/variant's packed measurements and handling.",409);}
  }
  for (const s of input.items) { const r = await resolve(s); if (input.address) packages.push(parcel(r.p, r.v, r.unit, s.quantity)); }
  for (const [index, build] of Array.from(input.builds.entries())) {
    const tier = SERVICE_TIERS.find(t => t.id === build.serviceId)!;
    const isAssembledBuild = tier.id !== "srv-self";
    const buildId = `build-${index + 1}`;
    const parts: Record<string, Awaited<ReturnType<typeof resolve>> & { quantity: number }> = {};
    for (const [slot, selection] of Object.entries(build.parts)) {
      parts[slot] = { ...await resolve(selection, isAssembledBuild ? buildId : undefined, slot), quantity: selection.quantity };
    }
    const specs = Object.fromEntries(Object.entries(parts).map(([slot, part]) => [slot, normalizeHardwareSpecs(part.p.specs || {})]));
    if (isAssembledBuild) {
      const cpu = parts.cpu;
      const cpuVariant = cpu?.v;
      const savedVariations = cpu?.p.variations ?? cpu?.p.specs?.variations;
      const savedVariant = cpuVariant?.attributes == null && cpuVariant && Array.isArray(savedVariations)
        ? savedVariations.find((variant) => variant.id === cpuVariant.id) ?? savedVariations.find((variant) => variant.sku === cpuVariant.sku)
        : undefined;
      const variantAttributes = cpuVariant
        ? cpuVariant.attributes ?? savedVariant?.attributes ?? { [cpuVariant.attribute_type]: cpuVariant.attribute_value }
        : undefined;
      const bundledCooler = includesCpuCooler(specs.cpu, variantAttributes);
      for (const slot of requiredBuildSlots(bundledCooler)) {
        if (!parts[slot]) throw new CheckoutError(slot === "cooler" ? "Select a CPU cooler for this build." : `Build requires ${slot}.`);
      }
      if (!specs.cpu.socket || specs.cpu.socket !== specs.motherboard.socket) throw new CheckoutError("CPU and motherboard sockets must match.");
      const ram = specs.ram.ramType, boardRam = specs.motherboard.ramType;
      if (!ram || !boardRam || ram !== boardRam) throw new CheckoutError("Memory and motherboard types must match.");
      if (specs.ram.memoryType === "Laptop Memory") throw new CheckoutError("Laptop memory does not fit this desktop build.");
      if (specs.cooler?.coolingType === "Cooling Fans") throw new CheckoutError("Case fans do not replace a CPU cooler.");
      const caseSize = formFactorRank(specs.case.formFactor);
      if (caseSize && formFactorRank(specs.motherboard.formFactor) > caseSize) throw new CheckoutError("The motherboard is larger than this case supports.");
      const radiator = specs.cooler?.radiatorSizeMm, radiatorLimit = specs.case.radiatorSizeMm;
      if (typeof radiator === "number" && typeof radiatorLimit === "number" && radiator > radiatorLimit) {
        throw new CheckoutError("The case does not support the selected radiator size.");
      }
      const gpuLength = specs.gpu?.lengthMm, clearance = specs.case.maxGpuLengthMm;
      if (parts.gpu && (typeof gpuLength !== "number" || gpuLength <= 0 || typeof clearance !== "number" || gpuLength > clearance)) throw new CheckoutError("GPU clearance cannot be verified.");
      if (!parts.gpu && !cpuHasIntegratedGraphics(parts.cpu?.p.specs as Record<string, unknown> | undefined, parts.cpu?.p.name)) {
        throw new CheckoutError("Select a discrete graphics card: the chosen processor has no integrated graphics.");
      }
      const power = Object.values(specs).reduce((n, part) => n + Number(part.tdpWatts ?? 0), 100);
      if (!Number.isFinite(power) || typeof specs.psu.wattage !== "number" || specs.psu.wattage < Math.ceil(power * 1.3)) throw new CheckoutError("Power supply capacity is insufficient or missing.");
    }
    assemblyFee += money(tier.price, "assembly fee");
    if (tier.price) lines.push({ quantity: 1, unit_price: tier.price, is_custom_build: isAssembledBuild, product_title_snapshot: tier.name, sku_snapshot: tier.id, checkout_metadata: { build: buildId, serviceId: tier.id } });
    if (!input.address) continue;

    if (!isAssembledBuild) {
      for (const { p, v, unit, quantity } of Object.values(parts)) {
        packages.push(parcel(p, v, unit, quantity));
      }
    } else {
      const externalPeripheralSlots = new Set(["keyboard", "mouse", "headphones", "mousepad", "other_peripherals"]);
      let towerGoodsValue = 0;
      for (const [slotKey, part] of Object.entries(parts)) {
        if (externalPeripheralSlots.has(slotKey)) {
          packages.push(parcel(part.p, part.v, part.unit, part.quantity));
        } else {
          towerGoodsValue += part.unit * part.quantity;
        }
      }
      packages.push(parcel(parts.case.p, parts.case.v, towerGoodsValue, 1, true));
    }
  }
  integer(assemblyFee, "assembly total");
  for (const s of Array.from(stock.values())) {
    if (s.variantId) {
      const v = await checkoutVariants.findById(s.variantId);
      if (!v || v.stock_quantity - v.reserved_quantity < s.quantity) throw new CheckoutError("Insufficient variant stock.",409);
    } else {
      const inv = await db.inventory.getByProductAndStore(s.productId);
      if (!inv || inv.stock_on_hand - inv.stock_reserved < s.quantity) throw new CheckoutError("Insufficient product stock.",409);
    }
  }
  return { lines, catalog: Array.from(catalog.values()), variants: Array.from(variants.values()), stock: Array.from(stock.values()), packages, eligibleItems, subtotal, assemblyFee };
}
