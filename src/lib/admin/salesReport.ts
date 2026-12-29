import { orderExportDateTime } from "@/lib/orders/exportDates";
import { formatRupiah } from "@/lib/utils/currency";

export const formatReportAmount = (amount: number | null | undefined) =>
  amount == null ? "Unavailable" : formatRupiah(amount);

export interface SalesBucket {
  day: string;
  productId: string | null;
  paid: number;
  refunded: number;
  orders: number;
  units: number;
  merchandise: number;
  netMerchandise: number;
  cost: number;
  missingMerchandise: boolean;
  missingProfit: boolean;
}

export interface ReportLine {
  productId: string;
  order: { id: string; order_number: string; paid_at: string; customer_name: string; status: string };
  item: { id: string; quantity: number; unit_price: number };
  revenue: number | null;
  profit: number | null;
}

export interface SalesReportData {
  buckets: SalesBucket[];
  recentLines: ReportLine[];
  asOf: string;
}

export function reportDays(now: Date) {
  const today = Date.parse(orderExportDateTime(now).slice(0, 10) + "T00:00:00Z");
  return Array.from({ length: 14 }, (_, i) => new Date(today - (13 - i) * 86_400_000).toISOString().slice(0, 10));
}

export function emptySalesBucket(day: string, productId: string | null = null): SalesBucket {
  return { day, productId, paid: 0, refunded: 0, orders: 0, units: 0, merchandise: 0, netMerchandise: 0, cost: 0, missingMerchandise: false, missingProfit: false };
}

export function addSalesBucket(totals: SalesBucket, row: SalesBucket) {
  totals.paid += row.paid;
  totals.refunded += row.refunded;
  totals.orders += row.orders;
  totals.units += row.units;
  totals.merchandise += row.merchandise;
  totals.netMerchandise += row.netMerchandise;
  totals.cost += row.cost;
  totals.missingMerchandise ||= row.missingMerchandise;
  totals.missingProfit ||= row.missingProfit;
  return totals;
}

const total = (rows: SalesBucket[]) => rows.reduce(addSalesBucket, emptySalesBucket(""));
const net = (row: SalesBucket) => row.paid - row.refunded;
const profit = (row: SalesBucket) => row.missingProfit ? null : row.netMerchandise - row.cost - row.refunded;
const growth = (current: number | null, previous: number | null) =>
  current != null && previous != null && previous > 0 ? Math.round((current - previous) / previous * 100) : null;
const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });

export function summarizeSalesReport(report: SalesReportData) {
  const dates = reportDays(new Date(report.asOf));
  const days = dates.slice(7);
  const thisWeek = days[0];
  const shop = report.buckets.filter(row => row.productId === null);
  const weekly = total(shop.filter(row => row.day >= thisWeek));
  const previous = total(shop.filter(row => row.day >= dates[0] && row.day < thisWeek));
  const lifetime = total(shop);
  const weeklyGrossProfit = profit(weekly);
  const dailyBreakdown = days.map((dateStr, i) => {
    const row = shop.find(bucket => bucket.day === dateStr) ?? emptySalesBucket(dateStr);
    const shortLabel = weekday.format(new Date(dateStr));
    return { dateStr, shortLabel, label: i === 6 ? "Today" : i === 5 ? "Yesterday" : shortLabel,
      revenue: net(row), profit: profit(row), orders: row.orders, units: row.units };
  });
  return {
    weeklySales: net(weekly), weeklyRefunds: weekly.refunded, weeklyGrossProfit, weeklyUnits: weekly.units,
    weeklyOrdersCount: weekly.orders, weeklyAov: weekly.orders ? Math.round(weekly.paid / weekly.orders) : null,
    weeklyMarginPct: weeklyGrossProfit != null && weekly.netMerchandise > 0
      ? Math.round(weeklyGrossProfit / weekly.netMerchandise * 100) : null,
    profitGrowthPct: growth(weeklyGrossProfit, profit(previous)), salesGrowthPct: growth(net(weekly), net(previous)),
    lifetimeSales: net(lifetime), lifetimeGrossProfit: profit(lifetime), lifetimeOrdersCount: lifetime.orders,
    lifetimeAov: lifetime.orders ? Math.round(lifetime.paid / lifetime.orders) : null,
    dailyBreakdown,
  };
}

export type SalesSummary = ReturnType<typeof summarizeSalesReport>;

export function summarizeProductSales(report: SalesReportData, id: string) {
  const rows = report.buckets.filter(row => row.productId === id);
  const week = reportDays(new Date(report.asOf)).slice(7);
  const weekly = total(rows.filter(row => row.day >= week[0]));
  const lifetime = total(rows);
  const weeklyProfit = profit(weekly);
  const merchandise = (row: SalesBucket) => row.missingMerchandise ? null : row.merchandise - row.refunded;
  return {
    weeklyUnits: weekly.units, weeklyRevenue: merchandise(weekly), weeklyGrossProfit: weeklyProfit,
    unitCost: weeklyProfit != null && weekly.units ? Math.round(weekly.cost / weekly.units) : null,
    unitGrossProfit: weeklyProfit != null && weekly.units ? Math.round(weeklyProfit / weekly.units) : null,
    marginPct: weeklyProfit != null && weekly.netMerchandise > 0 ? Math.round(weeklyProfit / weekly.netMerchandise * 100) : null,
    lifetimeUnits: lifetime.units, lifetimeRevenue: merchandise(lifetime), lifetimeGrossProfit: profit(lifetime),
    orders: report.recentLines.filter(line => line.productId === id),
    dailySales7D: Object.fromEntries(week.map(day => {
      const row = rows.find(bucket => bucket.day === day) ?? emptySalesBucket(day);
      return [day, { units: row.units, revenue: merchandise(row), profit: profit(row) }];
    })),
  };
}
