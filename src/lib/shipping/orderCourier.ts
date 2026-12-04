type CourierRecord = {
  fulfillment_type?: string;
  courier_info?: { courier_company?: string | null; service_code?: string | null; service_name?: string | null; provider?: string | null } | null;
  courier_provider?: string | null;
  courier_service_code?: string | null;
};

const carrierNames: Readonly<Record<string, string>> = {
  jne: "JNE Express",
  jnt: "J&T Express",
  jntcargo: "J&T Cargo",
  sicepat: "SiCepat Ekspres",
  anteraja: "AnterAja",
  gojek: "Gojek",
  grab: "Grab",
};

export function getCheckoutCourier(info: CourierRecord["courier_info"]) {
  const company = info?.courier_company;
  const service = info?.service_code;
  if (typeof company !== "string" || !/^[a-z0-9_]{2,30}$/.test(company) ||
      typeof service !== "string" || !/^[a-zA-Z0-9_-]{1,60}$/.test(service)) return null;
  return { company, service };
}

export function getOrderShippingMethod(order: CourierRecord): string {
  if (order.fulfillment_type === "click_and_collect") return "Click & Collect";

  const info = order.courier_info;
  const company = info?.courier_company || [info?.provider, order.courier_provider].find(provider => provider && provider.toLowerCase() !== "biteship");
  const name = info?.service_name?.trim();
  const service = name || info?.service_code || order.courier_service_code;
  if (!company) return service || "Courier not recorded";

  const code = company.toLowerCase();
  const carrier = Object.hasOwn(carrierNames, code) ? carrierNames[code] : company.toUpperCase();
  if (!service) return carrier;
  if (name && (name.toLowerCase().startsWith(carrier.toLowerCase()) || name.toLowerCase().startsWith(`${code} `))) return name;
  return `${carrier} · ${service}`;
}
