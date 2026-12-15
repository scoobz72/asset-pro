/**
 * Fixed lists shared by the UI dropdowns, the API validation and the import template.
 * Kept free of imports so the browser can use them without pulling in the ORM.
 */
export const LOCATION_TYPES = ["Building", "Production area", "Line", "Room", "Other"] as const;
export const ASSET_STATUSES = ["Operational", "Maintenance", "Down", "In Storage", "Loaned Out"] as const;
export const CRITICALITIES = ["A", "B", "C"] as const;
/** Kinds of file that can be attached to an asset. */
export const DOCUMENT_KINDS = ["Drawing", "Manual", "Certificate", "Document"] as const;
/** File types an asset document may be (by extension) and how they are served. */
export const DOCUMENT_TYPES: Record<string, { mime: string; inline: boolean }> = {
  pdf: { mime: "application/pdf", inline: true },
  png: { mime: "image/png", inline: true },
  jpg: { mime: "image/jpeg", inline: true },
  jpeg: { mime: "image/jpeg", inline: true },
  gif: { mime: "image/gif", inline: true },
  webp: { mime: "image/webp", inline: true },
  dwg: { mime: "application/acad", inline: false },
  dxf: { mime: "application/dxf", inline: false },
  doc: { mime: "application/msword", inline: false },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", inline: false },
  xls: { mime: "application/vnd.ms-excel", inline: false },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", inline: false },
  txt: { mime: "text/plain", inline: false },
  csv: { mime: "text/csv", inline: false },
};
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const PART_UNITS = ["pcs", "m", "mm", "L", "ml", "kg", "g", "box", "pack", "set", "pair", "roll"] as const;

/**
 * Stock movement types. Every stock change goes through the server ledger with one of these
 * (docs/asset-stock-jobs-plan.md 1.1). "In" types add stock and create a FIFO lot; "out"
 * types consume the oldest lots first; "either" types take a signed quantity.
 */
export const STOCK_IN_TYPES = ["Stock In", "Purchase Order", "Return to Stores", "Transfer In"] as const;
export const STOCK_OUT_TYPES = ["Job Issue", "Stock Out - Damaged", "Stock Out - Missing", "Transfer Out"] as const;
export const STOCK_EITHER_TYPES = ["Stock Take Adjustment", "Import Adjustment"] as const;
export const STOCK_MOVEMENT_TYPES = [...STOCK_IN_TYPES, ...STOCK_OUT_TYPES, ...STOCK_EITHER_TYPES] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];
/** Types a person can choose on the Inventory page (stock takes and imports have their own screens). */
export const MANUAL_MOVEMENT_TYPES = [...STOCK_IN_TYPES, ...STOCK_OUT_TYPES] as const;

/** The company's home currency: stock, FIFO and all reports are in this currency. */
export const HOME_CURRENCY = "GBP" as const;

/**
 * Currencies a supplier or PO can use: GBP plus those in the European Central Bank's daily
 * reference rates (the rate source, see server/purchasing/rates.ts).
 */
export const CURRENCIES = [
  "GBP", "EUR", "USD", "CHF", "DKK", "SEK", "NOK", "PLN", "CZK", "HUF", "RON", "BGN", "ISK", "TRY",
  "JPY", "CNY", "HKD", "SGD", "KRW", "INR", "IDR", "MYR", "PHP", "THB", "AUD", "NZD", "CAD", "MXN",
  "BRL", "ZAR", "ILS",
] as const;
export type Currency = (typeof CURRENCIES)[number];

const SYMBOLS: Record<string, string> = {
  GBP: "£", EUR: "€", USD: "$", JPY: "¥", CNY: "¥", INR: "₹", KRW: "₩", TRY: "₺", ILS: "₪", PHP: "₱",
  THB: "฿", PLN: "zł", CHF: "CHF ", AUD: "A$", NZD: "NZ$", CAD: "C$", HKD: "HK$", SGD: "S$", ZAR: "R", BRL: "R$", MXN: "MX$",
};
export const currencySymbol = (code: string) => SYMBOLS[code] ?? `${code} `;

/**
 * Formats an amount so its currency is always clear: symbol, amount and code,
 * e.g. "£10.50 GBP" or "€12.40 EUR".
 */
export function formatMoney(amount: number | string | null | undefined, currency: string, decimals = 2): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  const body = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: decimals, maximumFractionDigits: Math.max(decimals, 2) });
  return `${n < 0 ? "−" : ""}${currencySymbol(currency)}${body} ${currency}`;
}

/** Purchase order statuses, in lifecycle order (docs/asset-stock-jobs-plan.md P.2). */
export const SUPPLIER_STATUSES = ["Pending", "Approved", "Rejected"] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const PO_STATUSES = [
  "Draft", "Pending Approval", "Approved", "Rejected", "Awaiting Delivery", "Partial Delivery", "Fully Delivered",
  "Closed", "Fully Invoiced", "Cancelled",
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
/** Statuses where goods are still expected (count as "on order"). */
export const PO_OPEN_STATUSES = ["Draft", "Pending Approval", "Approved", "Awaiting Delivery", "Partial Delivery"] as const;
/** Statuses where goods have arrived, so supplier invoices can be entered against them. */
export const PO_INVOICEABLE_STATUSES = ["Partial Delivery", "Fully Delivered", "Closed"] as const;

export const JOB_TYPES = ["Breakdown", "Planned", "Request"] as const;
/** How each job type is shown: Planned = PM, Request = Work Request (WR). */
export const JOB_TYPE_LABELS: Record<(typeof JOB_TYPES)[number], string> = {
  Planned: "PM (planned maintenance)",
  Breakdown: "Breakdown",
  Request: "Work request (WR)",
};
export const JOB_TYPE_SHORT: Record<(typeof JOB_TYPES)[number], string> = { Planned: "PM", Breakdown: "Breakdown", Request: "WR" };
export const JOB_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
export const REQUEST_URGENCIES = ["Low", "Medium", "High"] as const;
/** Maintenance request lifecycle: submitted from the portal, then triaged into a job or rejected. */
export const REQUEST_STATUSES = ["Submitted", "Converted", "Rejected"] as const;
/** Default job priority for a request's urgency (the triager can change it). */
export const URGENCY_PRIORITY: Record<string, (typeof JOB_PRIORITIES)[number]> = { Low: "Low", Medium: "Medium", High: "High" };

export const ABSENCE_REASONS = ["Holiday", "Sickness", "Training", "Other"] as const;
/** Utilisation target band shown on reports (booked job hours ÷ shift hours). */
export const UTILISATION_TARGET = { low: 0.7, high: 0.85 } as const;

/**
 * Notification kinds. `roles` = who can receive it (null = everyone); `defaultOn` = roles it's on for
 * until the person changes it. `devices` = where its pushes go: phones (engineers on the floor),
 * desktop browsers (stores and planning), or both. Every kind still shows in the bell everywhere.
 */
const LEADS = ["Lead", "Manager", "Admin", "PlatformAdmin"];
export const NOTIFY_KINDS = {
  job_assigned: { label: "Jobs assigned to me", help: "When a job is given to you, or a request is turned into a job for you.", roles: null, defaultOn: null, devices: "mobile" },
  request_new: { label: "New fault requests", help: "Each request submitted on the Request Portal or the mobile app, for triage. Line-stopped requests are flagged as urgent.", roles: LEADS, defaultOn: LEADS, devices: "mobile" },
  breakdown: { label: "Breakdowns", help: "A High or Critical breakdown job is raised, and when it's fixed (with how long it was down).", roles: LEADS, defaultOn: LEADS, devices: "mobile" },
  job_unassigned: { label: "New jobs with nobody assigned", help: "A job was created but no one has it yet.", roles: LEADS, defaultOn: LEADS, devices: "mobile" },
  request_update: { label: "Updates on my requests", help: "When a request you raised becomes a job, is fixed, or is rejected.", roles: null, defaultOn: null, devices: "mobile" },
  job_overdue: { label: "Overdue jobs", help: "Each morning at 7:00: your jobs past their due date (Leads also get the team total).", roles: null, defaultOn: null, devices: "mobile" },
  util_daily: { label: "My day recap", help: "Each weekday at 17:00: hours booked against your shift (utilisation) and jobs completed.", roles: null, defaultOn: null, devices: "mobile" },
  team_daily: { label: "Team day recap", help: "Each weekday at 17:00: team utilisation, jobs completed, breakdowns, PPM done and overdue jobs.", roles: LEADS, defaultOn: LEADS, devices: "mobile" },
  stock_low: { label: "Low stock alerts", help: "Straight away when a part drops to its minimum stock or runs out.", roles: LEADS, defaultOn: LEADS, devices: "desktop" },
  cycle_count: { label: "Cycle counts overdue", help: "Each morning at 7:00 until you acknowledge it: bins overdue or never counted for their inventory cycle check.", roles: LEADS, defaultOn: LEADS, devices: "all" },
  audit_overdue: { label: "Asset audits overdue", help: "Each morning at 7:00 until you acknowledge it: open asset audits past their scheduled date (yours, or all for Leads).", roles: null, defaultOn: null, devices: "all" },
  supplier_approval: { label: "Suppliers awaiting approval", help: "Procurement only: when someone adds a new supplier that needs approving before it can be used.", roles: null, defaultOn: null, devices: "desktop" },
  stock_daily: { label: "Daily stock summary", help: "Each morning at 7:00: parts out of stock and at or below their minimum.", roles: null, defaultOn: LEADS, devices: "desktop" },
} as const;
export type NotifyKind = keyof typeof NOTIFY_KINDS;
export type NotifyDevices = "mobile" | "desktop" | "all";
export const NOTIFY_DEVICE_LABELS: Record<NotifyDevices, string> = { mobile: "Phone", desktop: "Desktop", all: "Phone and desktop" };
/** The end-of-day recaps (utilisation and team), UK time, Monday to Friday. */
export const DAY_RECAP_HOUR = 17;
export const STOCK_DIGEST_HOUR = 7;
