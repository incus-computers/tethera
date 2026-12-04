import { formatIndonesiaDate } from "@/lib/i18n/indonesia";
import type { StorefrontProfile } from "@/lib/storefront/types";
import { escapeHtml, invoiceAmounts, type InvoiceDownloadData } from "@/lib/utils/invoiceDownload";

type InvoiceSeller = Pick<StorefrontProfile, "brand" | "legalName" | "pickupAddress" | "supportEmail" | "whatsapp" | "timeZone" | "status" | "documents" | "policyVersion" | "effectiveDate">;

export function renderPrintInvoice(order: InvoiceDownloadData, seller: InvoiceSeller, nonce?: string): string {
  const amounts = invoiceAmounts(order);
  const h = escapeHtml;
  const money = (value: number) => `Rp ${value.toLocaleString("id-ID")}`;
  const payment = order.status === "refunded" ? "Refunded" : order.status === "partially_refunded"
    ? "Partially refunded" : order.paidAt ? "Payment received" : "Payment not confirmed";
  const street = [order.shippingAddress?.street, order.shippingAddress?.unit].filter(Boolean).join(", ");
  const locality = [order.shippingAddress?.subdistrict, order.shippingAddress?.city, order.shippingAddress?.province, order.shippingAddress?.postalCode].filter(Boolean).join(", ");
  const collection = order.fulfillmentMethod === "click_and_collect";
  const rows = (order.items || []).map((item, index) => {
    const saved = order.financialSnapshot?.lines[index];
    const details = [item.variant && !item.name.includes(item.variant) ? item.variant : "", item.sku ? `SKU ${item.sku}` : ""].filter(Boolean);
    return `<tr><td><strong>${h(item.name)}</strong>${details.length ? `<small>${h(details.join(" · "))}</small>` : ""}</td>
      <td class="number">${h(item.quantity)}</td><td class="number">${money(item.price)}</td>
      <td class="number">${money(saved?.gross ?? item.price * item.quantity)}${saved?.discount ? `<small>−${money(saved.discount)} discount</small>` : ""}</td></tr>`;
  }).join("");
  const summary = (label: string, value: number) =>
    `<div><dt>${h(label)}</dt><dd>${value < 0 ? "−" : ""}${money(Math.abs(value))}</dd></div>`;
  const tax = amounts.taxPolicy?.mode === "inclusive"
    ? summary("Amount before included tax", amounts.net!) + summary("Included tax", amounts.tax!)
    : amounts.taxPolicy?.mode === "not_collected" ? summary("Tax not collected", 0) : "";
  const sellerName = seller.status === "demo" ? seller.brand : seller.legalName || seller.brand;
  const invoiceDate = formatIndonesiaDate(order.createdAt, "en", seller.timeZone);
  const warranty = order.warrantyTerms ?? {
    document: seller.documents.warranty.en, version: seller.policyVersion, effectiveDate: seller.effectiveDate, demo: seller.status === "demo",
  };
  const warrantyStatus = seller.status === "demo" || warranty.demo
    ? "Demo warranty · Sample terms"
    : !order.warrantyTerms && seller.status !== "published" ? "Draft warranty terms" : "";
  const warrantySections = warranty.document.sections.map(({ heading, text }) =>
    `<section class="warranty-section"><h2>${h(heading)}</h2><p>${h(text)}</p></section>`).join("");
  const logo = `<img class="logo" src="/incus-logo.svg" width="153" height="58" alt="${h(seller.brand)}">`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Invoice ${h(order.orderNumber)} | ${h(seller.brand)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    :root { color-scheme: only light; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 13px/1.45 Arial, sans-serif; color: #151a23; background: #f2f4f6; }
    h1, h2, p, dl, dd { margin: 0; }
    .actions { max-width: 210mm; margin: 0 auto; padding: 16px 24px; display: flex; justify-content: end; }
    button { min-height: 42px; padding: 0 16px; border: 0; border-radius: 5px; background: #192331; color: white; font: inherit; cursor: pointer; }
    .sheet { max-width: 210mm; margin: 0 auto 28px; padding: 14mm; background: white; box-shadow: 0 4px 22px #0f172a17; overflow-wrap: anywhere; }
    .heading, .parties { display: grid; grid-template-columns: 1.25fr 1fr; gap: 22px; break-inside: avoid; }
    .heading { border-bottom: 2px solid #273444; padding-bottom: 18px; }
    .logo { display: block; width: 153px; height: auto; margin: 0 0 10px; }
    h1 { font-size: 30px; line-height: 1.15; margin: 0 0 5px; }
    .invoice-details { text-align: right; }
    .reference { font-size: 17px; font-weight: 700; }
    .parties { margin: 17px 0 20px; }
    h2 { font-size: 13px; margin: 0 0 5px; }
    .payment { justify-self: end; width: 100%; border-left: 1px solid #cbd5e1; padding-left: 14px; }
    .muted, small { color: #475467; }
    .demo { margin: 0 0 12px; padding: 6px 9px; border: 1px solid #8a691b; color: #624910; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    thead { display: table-header-group; }
    th, td { border-bottom: 1px solid #d3dae2; text-align: left; padding: 8px 7px; vertical-align: top; }
    th { border-top: 1px solid #9ba9b9; color: #344054; font-size: 12px; }
    tr { break-inside: avoid; }
    .number { text-align: right; white-space: nowrap; }
    small { display: block; margin-top: 3px; font-size: 11px; }
    .totals { width: min(100%, 310px); margin: 16px 0 0 auto; break-inside: avoid; font-variant-numeric: tabular-nums; }
    .totals > div, .grand-total { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; }
    .totals dd, .grand-total strong { white-space: nowrap; text-align: right; }
    .grand-total { border-top: 2px solid #273444; margin-top: 6px; padding-top: 8px; font-size: 17px; font-weight: 700; }
    footer { margin-top: 24px; padding-top: 9px; border-top: 1px solid #d3dae2; color: #475467; font-size: 11px; break-inside: avoid; }
    .warranty-status, .warranty-section { margin-top: 15px; }
    .warranty-section h2 { break-after: avoid; }
    .warranty-section p { white-space: pre-line; }
    @media screen {
      .sheet { aspect-ratio: 210 / 297; }
    }
    @media screen and (max-width: 560px) {
      .actions { padding-inline: 14px; }
      .sheet { padding: 18px 12px; }
      .heading, .parties { gap: 10px; }
      .logo { width: min(100%, 136px); }
      h1 { font-size: 24px; }
      th, td { padding-inline: 4px; }
      .number small { white-space: normal; }
    }
    @media print {
      body { background: white; }
      .actions { display: none; }
      .sheet { max-width: none; margin: 0; padding: 0; box-shadow: none; }
      .warranty { break-before: page; }
    }
  </style>
</head>
<body>
  <div class="actions"><button type="button" id="print-invoice">Print / Save as PDF</button></div>
  <main>
  <article class="sheet" aria-labelledby="invoice-heading">
    ${seller.status === "demo" ? '<p class="demo">Demo invoice · Sample order</p>' : ""}
    <header class="heading">
      <div>
        ${logo}
        <p><strong>${h(sellerName)}</strong></p>
        ${seller.pickupAddress ? `<p>${h(seller.pickupAddress)}</p>` : ""}
        ${seller.supportEmail ? `<p>${h(seller.supportEmail)}</p>` : ""}
        ${seller.whatsapp ? `<p>WhatsApp +${h(seller.whatsapp)}</p>` : ""}
      </div>
      <div class="invoice-details">
        <h1 id="invoice-heading">Invoice</h1>
        <p class="reference">${h(order.orderNumber)}</p>
        <p class="muted">Order date · ${h(invoiceDate)}</p>
      </div>
    </header>
    <div class="parties">
      <section>
        <h2>${collection ? "Customer" : "Ship to"}</h2>
        <p><strong>${h(order.customer?.name || "Customer")}</strong></p>
        ${street ? `<p>${h(street)}</p>` : ""}
        ${locality ? `<p>${h(locality)}</p>` : ""}
      </section>
      <section class="payment">
        <h2>Payment &amp; fulfillment</h2>
        <p><strong>${h(payment)}</strong></p>
        ${order.status === "cancelled" ? "<p>Order cancelled</p>" : ""}
        ${order.paymentChannel ? `<p>${h(order.paymentChannel)}</p>` : ""}
        <p>${h(collection ? "Click & Collect" : order.deliveryService || "Delivery")}</p>
      </section>
    </div>
    <table aria-label="Invoice items">
      <thead><tr><th scope="col">Item / service</th><th scope="col" class="number">Qty</th><th scope="col" class="number">Unit price</th><th scope="col" class="number">Amount</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4">Order item details unavailable.</td></tr>'}</tbody>
    </table>
    <section class="totals" aria-label="Invoice totals">
      <dl>
        ${summary("Merchandise", amounts.subtotal)}
        ${amounts.assemblyFee ? summary("Assembly", amounts.assemblyFee) : ""}
        ${!collection || amounts.shippingFee ? summary("Delivery", amounts.shippingFee - (amounts.insuranceFee ?? 0)) : ""}
        ${amounts.insuranceFee !== undefined ? summary("Shipping insurance", amounts.insuranceFee) : ""}
        ${amounts.discountAmount ? summary("Discount", -amounts.discountAmount) : ""}
        ${tax}
      </dl>
      <div class="grand-total"><span>Order total</span><strong>${money(amounts.grandTotal)}</strong></div>
    </section>
    <footer>Keep this invoice for order and warranty support.</footer>
  </article>
  <article class="sheet warranty" aria-labelledby="warranty-heading">
    <header class="heading">
      <div>
        ${logo}
        <h1 id="warranty-heading">${h(warranty.document.title)}</h1>
      </div>
      <div class="invoice-details">
        <p class="reference">${h(order.orderNumber)}</p>
        <p class="muted">Policy version · ${h(warranty.version)}</p>
        ${warranty.effectiveDate ? `<p class="muted">Effective · ${h(warranty.effectiveDate)}</p>` : ""}
      </div>
    </header>
    ${warrantyStatus ? `<p class="demo warranty-status">${h(warrantyStatus)}</p>` : ""}
    ${warrantySections}
    <footer>
      <strong>${h(sellerName)}</strong>
      ${seller.supportEmail ? `<p>${h(seller.supportEmail)}</p>` : ""}
      ${seller.whatsapp ? `<p>WhatsApp +${h(seller.whatsapp)}</p>` : ""}
    </footer>
  </article>
  </main>
  <script nonce="${h(nonce)}">document.getElementById('print-invoice').addEventListener('click', () => window.print());</script>
</body>
</html>`;
}
