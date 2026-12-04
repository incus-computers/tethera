"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Pagination } from "@/lib/db/pagination";
import {
  MAX_PURCHASE_COST, MAX_PURCHASE_LINES, MAX_PURCHASE_QUANTITY, purchaseStatus,
  type PurchaseLine, type PurchaseOrder, type PurchaseReceipt, type PurchaseReceiptLine, type Supplier,
} from "@/lib/purchasing/types";
import { formatRupiah } from "@/lib/utils/currency";

const panel = "space-y-4 rounded-xl border border-white/10 bg-[#12141A] p-4 sm:p-5";
const field = "block min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm";
const button = "min-h-[44px] rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium hover:bg-white/5 disabled:opacity-40";
const primary = `${button} border-cyan-700 text-cyan-300`;

type SupplierList = { suppliers: Supplier[]; pagination: Pagination };
type OrderList = { orders: PurchaseOrder[]; pagination: Pagination };
type Detail = { order: PurchaseOrder; lines: PurchaseLine[]; receipts: Array<PurchaseReceipt & {items: PurchaseReceiptLine[]}>; pagination: Pagination };

function orderNumber(id: string) { return `PO-${id.replaceAll("-", "").slice(0, 12).toUpperCase()}`; }
function date(value: string) { return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(value)); }

async function request<T>(query: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/purchasing${query}`, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok || !data.success) throw new Error(data.error || data.detail || "Could not load purchasing records.");
  return data;
}

function usePurchasing<T>(query: string, refresh: number) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    request<T>(query, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ data, loading: false });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ error: error.message, loading: false });
    });
    return () => controller.abort();
  }, [query, refresh]);
  return state;
}

function useSave(onSaved: (id: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ key: string; body: string } | null>(null);
  async function save(input: object) {
    if (busy) return;
    const body = JSON.stringify(input);
    if (attempt.current?.body !== body) attempt.current = { key: crypto.randomUUID(), body };
    setBusy(true);
    setError("");
    try {
      const result = await request<{ id: string }>("", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current.key }, body,
      });
      attempt.current = null;
      onSaved(result.id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save purchasing record.");
    } finally { setBusy(false); }
  }
  return { save, busy, error, setError };
}

function Pages({ pagination, onPage }: { pagination: Pagination; onPage: (page: number) => void }) {
  const { page, totalPages } = pagination;
  if (totalPages < 2) return null;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
    <span>Page {page} of {totalPages}</span>
    <button type="button" className={button} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
  </div>;
}

function SupplierForm({ supplier, close, onSaved }: { supplier?: Supplier; close: () => void; onSaved: () => void }) {
  const { save, busy, error } = useSave(onSaved);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = { name: form.get("name"), contact: form.get("contact") };
    void save(supplier ? { action: "update_supplier", supplierId: supplier.id, expectedRevision: supplier.revision, ...fields }
      : { action: "create_supplier", ...fields });
  }
  return <form className={panel} onSubmit={submit} aria-label={supplier ? "Edit supplier" : "Add supplier"}>
    <h2 className="font-semibold">{supplier ? "Edit supplier" : "Add supplier"}</h2>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
      <label className="space-y-1 text-sm">Supplier name<input autoFocus name="name" required maxLength={140} defaultValue={supplier?.name} className={field} /></label>
      <label className="space-y-1 text-sm">Contact details (optional)<input name="contact" maxLength={240} defaultValue={supplier?.contact ?? ""} className={field} /></label>
      <div className="flex gap-2">
        <button className={primary} type="submit">{busy ? "Saving…" : "Save supplier"}</button>
        <button className={button} type="button" onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function OrderForm({ supplier, close, onSaved }: { supplier: Supplier; close: () => void; onSaved: (id: string) => void }) {
  const { save, busy, error } = useSave(onSaved);
  const [rows, setRows] = useState([0]);
  const nextRow = useRef(1);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const items = rows.map(row => ({ sku: form.get(`sku-${row}`), quantity: Number(form.get(`quantity-${row}`)), unitCost: Number(form.get(`cost-${row}`)) }));
    void save({ action: "create_order", supplierId: supplier.id, reference: form.get("reference"), items });
  }
  return <form className={panel} onSubmit={submit} aria-label="New purchase order">
    <div><h2 className="font-semibold">New purchase order</h2><p className="text-sm text-slate-300">{supplier.name}</p></div>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <fieldset disabled={busy} className="space-y-3">
      <label className="block max-w-md space-y-1 text-sm">Supplier order reference (optional)<input autoFocus name="reference" maxLength={140} className={field} /></label>
      <p className="text-sm text-slate-300">Use the SKU from Products &amp; Stock. For products with variants, enter the variant SKU.</p>
      {rows.map((row, index) => <div key={row} className="grid items-end gap-2 rounded-lg border border-white/10 p-3 sm:grid-cols-[2fr_1fr_1.4fr_auto]">
        <label className="text-sm">Catalog SKU<input aria-label={`Catalog SKU ${index + 1}`} name={`sku-${row}`} maxLength={140} required className={field} /></label>
        <label className="text-sm">Quantity<input aria-label={`Quantity ${index + 1}`} name={`quantity-${row}`} type="number" min={1} max={MAX_PURCHASE_QUANTITY} defaultValue={1} required className={field} /></label>
        <label className="text-sm">Unit cost (IDR)<input aria-label={`Unit cost ${index + 1}`} name={`cost-${row}`} type="number" min={0} max={MAX_PURCHASE_COST} required className={field} /></label>
        <button className={button} type="button" disabled={rows.length === 1} onClick={() => setRows(previous => previous.filter(value => value !== row))}>Remove</button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={rows.length >= MAX_PURCHASE_LINES} onClick={() => { const row = nextRow.current++; setRows(previous => [...previous, row]); }}>Add line</button>
        <button className={primary} type="submit">{busy ? "Saving…" : "Create purchase order"}</button>
        <button className={button} type="button" onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function ReceiptForm({ order, lines, onSaved }: { order: PurchaseOrder; lines: PurchaseLine[]; onSaved: () => void }) {
  const { save, busy, error, setError } = useSave(onSaved);
  const openLines = lines.filter(line => line.received_quantity < line.quantity);
  if (!openLines.length) return null;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const items = openLines.flatMap(line => {
      const quantity = Number(form.get(`received-${line.id}`));
      if (!quantity) return [];
      const unitCost = form.get(`unit-${line.id}`);
      return [{ lineId: line.id, quantity, unitCost: unitCost === "" ? null : Number(unitCost), freightAndFees: Number(form.get(`fees-${line.id}`)) }];
    });
    if (!items.length) { setError("Enter the units that arrived for at least one item."); return; }
    void save({ action: "receive", orderId: order.id, reference: form.get("reference"), items });
  }
  return <form className={panel} onSubmit={submit} aria-label="Record delivery">
    <h2 className="font-semibold">Record delivery</h2>
    <p className="text-sm text-slate-300">Enter only the units that arrived. Add sellable units to stock separately in Products &amp; Stock.</p>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <fieldset disabled={busy} className="space-y-3">
      <label className="block max-w-md space-y-1 text-sm">Delivery reference (optional)<input name="reference" maxLength={140} className={field} /></label>
      {openLines.map(line => <div key={line.id} className="space-y-2 rounded-lg border border-white/10 p-3">
        <p className="text-sm font-medium">{line.sku} · {line.quantity - line.received_quantity} outstanding</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-sm">Units received<input name={`received-${line.id}`} aria-label={`Units received for ${line.sku}`} type="number" min={0} max={line.quantity - line.received_quantity} className={field} /></label>
          <label className="text-sm">Actual unit cost (IDR)<input name={`unit-${line.id}`} aria-label={`Actual unit cost for ${line.sku}`} type="number" min={0} max={MAX_PURCHASE_COST} placeholder={String(line.unit_cost)} className={field} /></label>
          <label className="text-sm">Line freight and fees (IDR)<input name={`fees-${line.id}`} aria-label={`Freight and fees for ${line.sku}`} type="number" min={0} max={MAX_PURCHASE_COST} placeholder="0" className={field} /></label>
        </div>
      </div>)}
      <button className={primary} type="submit">{busy ? "Saving…" : "Save delivery"}</button>
    </fieldset>
  </form>;
}

function OrderDetail({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const result = usePurchasing<Detail>(`?orderId=${encodeURIComponent(id)}&page=${page}`, refresh);
  if (result.loading) return <p role="status">Loading purchase order…</p>;
  if (result.error || !result.data) return <p role="alert" className="text-rose-300">{result.error}</p>;
  const { order, lines, receipts, pagination } = result.data;
  const byId = new Map(lines.map(line => [line.id, line]));
  return <div className="space-y-4">
    {notice && <p role="status" className="text-emerald-300">{notice}</p>}
    <section className={panel}>
      <div className="flex flex-wrap justify-between gap-2">
        <div><h2 className="text-lg font-semibold">{orderNumber(order.id)} · {order.supplier_name}</h2>
          <p className="text-sm text-slate-300">{date(order.created_at)}{order.reference && ` · ${order.reference}`}</p></div>
        <p className="text-sm">{purchaseStatus(order)} · {order.ordered_units - order.received_units} outstanding</p>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-sm">
        <thead className="text-slate-300"><tr><th>Item</th><th>Unit cost</th><th>Ordered</th><th>Received</th><th>Outstanding</th></tr></thead>
        <tbody>{lines.map(line => <tr key={line.id} className="border-t border-white/10">
          <th scope="row" className="py-2 pr-3 font-medium">{line.name}<span className="block text-slate-400">{line.sku}</span></th>
          <td>{formatRupiah(line.unit_cost)}</td><td>{line.quantity}</td><td>{line.received_quantity}</td><td>{line.quantity - line.received_quantity}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
    <ReceiptForm order={order} lines={lines} onSaved={() => { setPage(1); setRefresh(value => value + 1); setNotice("Delivery recorded."); }} />
    <section className={panel}>
      <h2 className="font-semibold">Deliveries</h2>
      {!receipts.length && <p className="text-sm text-slate-300">No deliveries recorded.</p>}
      {receipts.map(receipt => <details key={receipt.id} className="rounded-lg border border-white/10 px-3">
        <summary className="min-h-[44px] cursor-pointer py-3 text-sm">{receipt.reference || date(receipt.recorded_at)} · {receipt.items.reduce((sum, item) => sum + item.quantity, 0)} units</summary>
        <p className="text-sm text-slate-300">{date(receipt.recorded_at)} · {receipt.recorded_by}</p>
        <div className="overflow-x-auto"><table className="mb-2 w-full min-w-[34rem] text-left text-sm">
          <thead className="text-slate-300"><tr><th>SKU</th><th>Units</th><th>Unit cost</th><th>Freight and fees</th><th>Landed unit cost</th></tr></thead>
          <tbody>{receipt.items.map(item => <tr key={item.id} className="border-t border-white/10">
            <th scope="row" className="py-2 font-medium">{byId.get(item.line_id)?.sku}</th><td>{item.quantity}</td><td>{formatRupiah(item.unit_cost)}</td>
            <td>{formatRupiah(item.freight_and_fees)}</td><td>{formatRupiah(item.unit_cost + item.freight_and_fees / item.quantity)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>)}
      <Pages pagination={pagination} onPage={setPage} />
    </section>
  </div>;
}

function Suppliers({ select }: { select: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [form, setForm] = useState<{ type: "supplier"; supplier?: Supplier } | { type: "order"; supplier: Supplier } | null>(null);
  const [notice, setNotice] = useState("");
  const { data, error, loading } = usePurchasing<SupplierList>(`?kind=suppliers&page=${page}`, refresh);
  return <div className="space-y-4">
    {notice && <p role="status" className="text-emerald-300">{notice}</p>}
    {form?.type === "supplier" && <SupplierForm key={form.supplier?.id ?? "new"} supplier={form.supplier} close={() => setForm(null)}
      onSaved={() => { setForm(null); setRefresh(value => value + 1); setNotice("Supplier saved."); }} />}
    {form?.type === "order" && <OrderForm key={form.supplier.id} supplier={form.supplier} close={() => setForm(null)} onSaved={select} />}
    <section className={panel}>
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Suppliers</h2>
        <button type="button" className={primary} onClick={() => { setNotice(""); setForm({ type: "supplier" }); }}>Add supplier</button></div>
      {loading && <p role="status">Loading suppliers…</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {data && <>
        {!data.suppliers.length && <p className="text-sm text-slate-300">Add a supplier to create your first purchase order.</p>}
        <ul className="divide-y divide-white/10">{data.suppliers.map(supplier => <li key={supplier.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 break-words"><p className="font-medium">{supplier.name}</p>{supplier.contact && <p className="text-sm text-slate-300">{supplier.contact}</p>}</div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} aria-label={`Edit ${supplier.name}`} onClick={() => setForm({ type: "supplier", supplier })}>Edit</button>
            <button type="button" className={primary} aria-label={`New purchase order for ${supplier.name}`} onClick={() => setForm({ type: "order", supplier })}>New purchase order</button>
          </div>
        </li>)}</ul>
        <Pages pagination={data.pagination} onPage={setPage} />
      </>}
    </section>
  </div>;
}

function Orders({ select, newOrder }: { select: (id: string) => void; newOrder: () => void }) {
  const [page, setPage] = useState(1);
  const { data, error, loading } = usePurchasing<OrderList>(`?page=${page}`, 0);
  return <section className={panel}>
    <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Purchase orders</h2>
      <button type="button" className={primary} onClick={newOrder}>New purchase order</button></div>
    {loading && <p role="status">Loading purchase orders…</p>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {data && <>
      {!data.orders.length && <p className="text-sm text-slate-300">No purchase orders yet.</p>}
      <ul className="divide-y divide-white/10">{data.orders.map(order => <li key={order.id}>
        <button className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-2 px-2 py-2 text-left hover:bg-white/5" type="button" onClick={() => select(order.id)}>
          <span><span className="block font-medium">{orderNumber(order.id)} · {order.supplier_name}</span>
            {order.reference && <span className="text-sm text-slate-300">{order.reference}</span>}</span>
          <span className="text-sm text-slate-300">{purchaseStatus(order)} · {order.ordered_units - order.received_units} outstanding</span>
        </button>
      </li>)}</ul>
      <Pages pagination={data.pagination} onPage={setPage} />
    </>}
  </section>;
}

export function PurchasingPanel() {
  const [view, setView] = useState<"orders" | "suppliers">("orders");
  const [orderId, setOrderId] = useState<string | null>(null);
  const openOrder = (id: string) => { setView("orders"); setOrderId(id); };
  return <section aria-label="Purchasing" className="space-y-4">
    <nav aria-label="Purchasing views" className="flex flex-wrap gap-2">
      <button className={view === "orders" ? primary : button} aria-current={view === "orders" ? "page" : undefined} type="button" onClick={() => { setOrderId(null); setView("orders"); }}>Purchase orders</button>
      <button className={view === "suppliers" ? primary : button} aria-current={view === "suppliers" ? "page" : undefined} type="button" onClick={() => { setOrderId(null); setView("suppliers"); }}>Suppliers</button>
    </nav>
    {view === "suppliers" ? <Suppliers select={openOrder} />
      : orderId ? <OrderDetail key={orderId} id={orderId} /> : <Orders select={openOrder} newOrder={() => setView("suppliers")} />}
  </section>;
}
