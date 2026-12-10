/**
 * Report Designer: the data sources and fields a report can use, and the report
 * specification (shared by the builder screen, the AI assistant and the server).
 * The server only ever reads the whitelisted fields below.
 */
import { z } from "zod";

export type FieldType = "text" | "number" | "date" | "money";
export type FieldDef = {
  key: string;
  label: string;
  type: FieldType;
  /** Shown to the AI so it maps everyday words to the right field. */
  hint?: string;
};
export type SourceDef = {
  label: string;
  description: string;
  /** Default date field for "this week", "last month" and so on. */
  dateField: string;
  /** Columns ticked when the source is first chosen. */
  defaultColumns: string[];
  fields: FieldDef[];
};

export const REPORT_SOURCES = {
  jobs: {
    label: "Jobs and breakdowns",
    description: "Every job: breakdowns, PMs and work requests, with asset, line, engineer, hours and parts cost.",
    dateField: "createdAt",
    defaultColumns: ["id", "title", "type", "status", "priority", "assetName", "line", "engineer", "createdAt"],
    fields: [
      { key: "id", label: "Job", type: "text" },
      { key: "title", label: "Title", type: "text" },
      { key: "type", label: "Type", type: "text", hint: "Breakdown, Planned (= PM / PPM / preventive), Request (= WR / work request)" },
      { key: "status", label: "Status", type: "text", hint: "Open, Scheduled, In Progress, Completed" },
      { key: "priority", label: "Priority", type: "text", hint: "Low, Medium, High, Critical" },
      { key: "assetId", label: "Asset ID", type: "text" },
      { key: "assetName", label: "Asset", type: "text" },
      { key: "category", label: "Asset category", type: "text" },
      { key: "subCategory", label: "Asset sub-category", type: "text" },
      { key: "criticality", label: "Asset criticality", type: "text" },
      { key: "line", label: "Line / area", type: "text", hint: "the location the asset is on, e.g. 'Prod Line 5'" },
      { key: "site", label: "Site", type: "text" },
      { key: "engineer", label: "Engineer", type: "text", hint: "who the job is assigned to; blank = unassigned" },
      { key: "template", label: "Template", type: "text" },
      { key: "createdAt", label: "Raised", type: "date" },
      { key: "dueDate", label: "Due", type: "date" },
      { key: "completedAt", label: "Completed", type: "date" },
      { key: "overdue", label: "Overdue", type: "text", hint: "Yes or No: past due date and not completed" },
      { key: "hoursToComplete", label: "Hours raised to completed", type: "number", hint: "elapsed hours from raised to completed (downtime proxy for breakdowns)" },
      { key: "labourHours", label: "Labour hours", type: "number" },
      { key: "labourCost", label: "Labour cost", type: "money" },
      { key: "partsValue", label: "Parts value", type: "money" },
    ],
  },
  assets: {
    label: "Assets",
    description: "The asset register with location, category, status and open jobs.",
    dateField: "installDate",
    defaultColumns: ["id", "name", "category", "line", "status", "criticality", "openJobs"],
    fields: [
      { key: "id", label: "Asset ID", type: "text" },
      { key: "name", label: "Asset", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "subCategory", label: "Sub-category", type: "text" },
      { key: "status", label: "Status", type: "text", hint: "Operational, Down, Maintenance, Retired…" },
      { key: "criticality", label: "Criticality", type: "text" },
      { key: "line", label: "Line / area", type: "text" },
      { key: "site", label: "Site", type: "text" },
      { key: "manufacturer", label: "Manufacturer", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "parentAssetId", label: "Parent asset", type: "text" },
      { key: "installDate", label: "Installed", type: "date" },
      { key: "openJobs", label: "Open jobs", type: "number" },
      { key: "breakdowns12m", label: "Breakdowns (last 12 months)", type: "number" },
    ],
  },
  partsUsed: {
    label: "Parts used on jobs",
    description: "Parts issued to jobs (returns count as negative), with job, asset and line.",
    dateField: "date",
    defaultColumns: ["date", "partId", "partName", "quantity", "value", "jobId", "assetName", "line"],
    fields: [
      { key: "date", label: "Date", type: "date" },
      { key: "partId", label: "Part", type: "text" },
      { key: "partName", label: "Part name", type: "text" },
      { key: "partCategory", label: "Part category", type: "text" },
      { key: "quantity", label: "Quantity", type: "number" },
      { key: "value", label: "Value", type: "money" },
      { key: "jobId", label: "Job", type: "text" },
      { key: "jobType", label: "Job type", type: "text" },
      { key: "assetId", label: "Asset ID", type: "text" },
      { key: "assetName", label: "Asset", type: "text" },
      { key: "assetCategory", label: "Asset category", type: "text" },
      { key: "line", label: "Line / area", type: "text" },
      { key: "site", label: "Site", type: "text" },
    ],
  },
  stock: {
    label: "Parts and stock",
    description: "Stock levels, minimums, value, bin and supplier for every part.",
    dateField: "lastUsed",
    defaultColumns: ["id", "name", "category", "stock", "minStock", "belowMin", "stockValue", "bin"],
    fields: [
      { key: "id", label: "Part", type: "text" },
      { key: "name", label: "Part name", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "stock", label: "In stock", type: "number" },
      { key: "minStock", label: "Minimum", type: "number" },
      { key: "belowMin", label: "Below minimum", type: "text", hint: "Yes or No" },
      { key: "unit", label: "Unit", type: "text" },
      { key: "unitCost", label: "Unit cost", type: "money" },
      { key: "stockValue", label: "Stock value", type: "money" },
      { key: "bin", label: "Bin", type: "text" },
      { key: "supplier", label: "Supplier", type: "text" },
      { key: "leadTime", label: "Lead time (days)", type: "number" },
      { key: "lastUsed", label: "Last used", type: "date" },
    ],
  },
  purchaseOrders: {
    label: "Purchase orders",
    description: "POs with supplier, status, value, delivery and invoicing.",
    dateField: "createdAt",
    defaultColumns: ["id", "supplier", "status", "totalHome", "createdAt", "expectedDate"],
    fields: [
      { key: "id", label: "PO", type: "text" },
      { key: "supplier", label: "Supplier", type: "text" },
      { key: "status", label: "Status", type: "text", hint: "Draft, Pending Approval, Approved, Rejected, Awaiting Delivery, Partial Delivery, Fully Delivered, Closed, Fully Invoiced, Cancelled" },
      { key: "currency", label: "Currency", type: "text" },
      { key: "totalHome", label: "Total (GBP)", type: "money" },
      { key: "invoicedTotal", label: "Invoiced (inc. VAT)", type: "money" },
      { key: "items", label: "Lines", type: "number" },
      { key: "jobId", label: "Job", type: "text" },
      { key: "requestedBy", label: "Requested by", type: "text" },
      { key: "createdAt", label: "Raised", type: "date" },
      { key: "expectedDate", label: "Expected", type: "date" },
    ],
  },
  invoices: {
    label: "Supplier invoices",
    description: "Supplier invoices entered against POs and delivery notes.",
    dateField: "invoiceDate",
    defaultColumns: ["invoiceNumber", "supplier", "poId", "invoiceDate", "net", "vat", "total"],
    fields: [
      { key: "invoiceNumber", label: "Invoice", type: "text" },
      { key: "poId", label: "PO", type: "text" },
      { key: "supplier", label: "Supplier", type: "text" },
      { key: "deliveryNote", label: "Delivery note", type: "text" },
      { key: "currency", label: "Currency", type: "text" },
      { key: "invoiceDate", label: "Invoice date", type: "date" },
      { key: "dueDate", label: "Payment due", type: "date" },
      { key: "net", label: "Net", type: "money" },
      { key: "vat", label: "VAT", type: "money" },
      { key: "total", label: "Total", type: "money" },
      { key: "poStatus", label: "PO status", type: "text" },
    ],
  },
} satisfies Record<string, SourceDef>;

export type SourceKey = keyof typeof REPORT_SOURCES;
export const SOURCE_KEYS = Object.keys(REPORT_SOURCES) as [SourceKey, ...SourceKey[]];

export const FILTER_OPS = ["is", "isNot", "in", "contains", "gt", "gte", "lt", "lte", "empty", "notEmpty"] as const;
export const FILTER_OP_LABELS: Record<(typeof FILTER_OPS)[number], string> = {
  is: "is", isNot: "is not", in: "is one of", contains: "contains", gt: ">", gte: "≥", lt: "<", lte: "≤", empty: "is blank", notEmpty: "is not blank",
};
export const DATE_PRESETS = [
  "all", "today", "yesterday", "thisWeek", "lastWeek", "last7", "thisMonth", "lastMonth", "last30", "last90", "thisYear", "last365", "custom",
] as const;
export const DATE_PRESET_LABELS: Record<(typeof DATE_PRESETS)[number], string> = {
  all: "Any time", today: "Today", yesterday: "Yesterday", thisWeek: "This week (Mon–Sun)", lastWeek: "Last week",
  last7: "Last 7 days", thisMonth: "This month", lastMonth: "Last month", last30: "Last 30 days", last90: "Last 90 days",
  thisYear: "This year", last365: "Last 12 months", custom: "Between dates",
};
export const AGGREGATES = ["count", "sum", "avg", "min", "max"] as const;
export const AGG_LABELS: Record<(typeof AGGREGATES)[number], string> = { count: "Count", sum: "Total", avg: "Average", min: "Lowest", max: "Highest" };
export const DATE_BUCKETS = ["day", "week", "month"] as const;
export const CHART_TYPES = ["none", "bar", "line", "pie"] as const;

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const key = z.string().trim().min(1).max(60);

export const reportSpecSchema = z.object({
  source: z.enum(SOURCE_KEYS),
  title: z.string().trim().max(200).optional(),
  /** Columns for a list report (ignored when grouping). */
  columns: z.array(key).max(30).default([]),
  filters: z.array(z.object({
    field: key,
    op: z.enum(FILTER_OPS),
    value: z.union([z.string().max(500), z.number(), z.array(z.string().max(200)).max(100)]).optional().nullable(),
  })).max(20).default([]),
  date: z.object({
    field: key.optional(),
    preset: z.enum(DATE_PRESETS).default("all"),
    from: ymd.optional().nullable(),
    to: ymd.optional().nullable(),
  }).optional(),
  /** Summarise: one row per value of this field (and per day/week/month for a date field). */
  groupBy: key.optional().nullable(),
  dateBucket: z.enum(DATE_BUCKETS).optional().nullable(),
  measures: z.array(z.object({ agg: z.enum(AGGREGATES), field: key.optional().nullable() })).max(6).default([{ agg: "count" }]),
  sort: z.object({ field: key, dir: z.enum(["asc", "desc"]).default("desc") }).optional().nullable(),
  limit: z.number().int().min(1).max(5000).default(500),
  chart: z.enum(CHART_TYPES).default("none"),
});
export type ReportSpec = z.infer<typeof reportSpecSchema>;

export const fieldOf = (source: SourceKey, k: string | null | undefined): FieldDef | undefined =>
  (REPORT_SOURCES[source].fields as FieldDef[]).find((f) => f.key === k);

/** Name of a measure's output column, e.g. "count" or "sum:partsValue". */
export const measureKey = (m: { agg: string; field?: string | null }) => (m.agg === "count" ? "count" : `${m.agg}:${m.field}`);
export const measureLabel = (source: SourceKey, m: { agg: string; field?: string | null }) =>
  m.agg === "count" ? "Count" : `${AGG_LABELS[m.agg as keyof typeof AGG_LABELS] ?? m.agg} ${fieldOf(source, m.field)?.label.toLowerCase() ?? m.field}`;

export const savedReportInputSchema = z.object({
  name: z.string().trim().min(1, "Give the report a name").max(120),
  description: z.string().trim().max(500).optional().nullable(),
  shared: z.boolean().default(true),
  spec: reportSpecSchema,
}).strict();
export type SavedReportInput = z.infer<typeof savedReportInputSchema>;

export const reportAskSchema = z.object({
  question: z.string().trim().min(3, "Ask a question").max(1000),
  /** The report currently on screen, so follow-ups like "now by engineer" work. */
  current: reportSpecSchema.optional().nullable(),
}).strict();
