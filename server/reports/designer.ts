/**
 * Report Designer engine. Each source is loaded with a fixed, company-scoped query
 * (no user-supplied SQL); filters, date ranges, grouping and totals are then applied
 * to those rows using only the whitelisted fields in shared/reportDesigner.ts.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  assets, inventory, jobLabour, jobs, locations, purchaseOrders, sites, stockTransactions, supplierInvoices,
  suppliers, users,
} from "@shared/schema";
import {
  REPORT_SOURCES, fieldOf, measureKey, measureLabel, reportSpecSchema,
  type FieldDef, type ReportSpec, type SourceKey,
} from "@shared/reportDesigner";

type Row = Record<string, string | number | null>;
const MAX_ROWS = 50_000;

const ukDate = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return typeof d === "string" ? d.slice(0, 10) : null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(date);
};
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Line/area and site names for an asset's location. */
async function placeLookup(companyId: number) {
  const [locs, siteRows] = await Promise.all([
    db.select({ id: locations.id, name: locations.name, siteId: locations.siteId }).from(locations).where(eq(locations.companyId, companyId)),
    db.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.companyId, companyId)),
  ]);
  const siteName = new Map(siteRows.map((s) => [s.id, s.name]));
  const byId = new Map(locs.map((l) => [l.id, { line: l.name, site: siteName.get(l.siteId) ?? l.siteId ?? null }]));
  return (locationId: string | null | undefined) => (locationId ? byId.get(locationId) : undefined);
}

// ------------------------------------------------------------------ sources

const loaders: Record<SourceKey, (companyId: number) => Promise<Row[]>> = {
  async jobs(companyId) {
    const place = await placeLookup(companyId);
    const [rows, labour, parts] = await Promise.all([
      db.select({
        id: jobs.id, title: jobs.title, type: jobs.type, status: jobs.status, priority: jobs.priority,
        assetId: jobs.assetId, assetName: assets.name, category: assets.category, subCategory: assets.subCategory,
        criticality: assets.criticality, locationId: assets.locationId, engineer: users.name, template: jobs.templateName,
        createdAt: jobs.createdAt, dueDate: jobs.dueDate, completedAt: jobs.completedAt,
      }).from(jobs)
        .leftJoin(assets, and(eq(assets.companyId, jobs.companyId), eq(assets.id, jobs.assetId)))
        .leftJoin(users, eq(users.id, jobs.assigneeId))
        .where(eq(jobs.companyId, companyId)).limit(MAX_ROWS),
      db.select({
        jobId: jobLabour.jobId, hours: sql<string>`sum(${jobLabour.hours})`, cost: sql<string>`sum(${jobLabour.hours} * coalesce(${jobLabour.rate}, 0))`,
      }).from(jobLabour).where(eq(jobLabour.companyId, companyId)).groupBy(jobLabour.jobId),
      db.select({ jobId: stockTransactions.jobId, value: sql<string>`sum(-${stockTransactions.value})` }).from(stockTransactions)
        .where(and(eq(stockTransactions.companyId, companyId), inArray(stockTransactions.type, ["Job Issue", "Return to Stores"])))
        .groupBy(stockTransactions.jobId),
    ]);
    const lab = new Map(labour.map((l) => [l.jobId, l]));
    const pv = new Map(parts.map((p) => [p.jobId, Number(p.value)]));
    const today = ukDate(new Date())!;
    return rows.map((j) => {
      const p = place(j.locationId);
      const done = j.status === "Completed";
      const due = j.dueDate ? String(j.dueDate).slice(0, 10) : null;
      return {
        id: j.id, title: j.title, type: j.type ?? "Breakdown", status: j.status, priority: j.priority,
        assetId: j.assetId, assetName: j.assetName, category: j.category, subCategory: j.subCategory, criticality: j.criticality,
        line: p?.line ?? null, site: p?.site ?? null, engineer: j.engineer, template: j.template,
        createdAt: ukDate(j.createdAt), dueDate: due, completedAt: ukDate(j.completedAt),
        overdue: !done && !!due && due < today ? "Yes" : "No",
        hoursToComplete: j.completedAt ? r2((j.completedAt.getTime() - j.createdAt.getTime()) / 3_600_000) : null,
        labourHours: lab.has(j.id) ? r2(Number(lab.get(j.id)!.hours)) : 0,
        labourCost: lab.has(j.id) ? r2(Number(lab.get(j.id)!.cost)) : 0,
        partsValue: r2(pv.get(j.id) ?? 0),
      };
    });
  },

  async assets(companyId) {
    const place = await placeLookup(companyId);
    const yearAgo = new Date(Date.now() - 365 * 86_400_000);
    const [rows, counts] = await Promise.all([
      db.select().from(assets).where(eq(assets.companyId, companyId)).limit(MAX_ROWS),
      db.select({
        assetId: jobs.assetId,
        open: sql<number>`count(*) filter (where ${jobs.status} <> 'Completed')::int`,
        bd: sql<number>`count(*) filter (where coalesce(${jobs.type}, 'Breakdown') = 'Breakdown' and ${jobs.createdAt} >= ${yearAgo})::int`,
      }).from(jobs).where(eq(jobs.companyId, companyId)).groupBy(jobs.assetId),
    ]);
    const c = new Map(counts.map((x) => [x.assetId, x]));
    return rows.map((a) => {
      const p = place(a.locationId);
      return {
        id: a.id, name: a.name, category: a.category, subCategory: a.subCategory, status: a.status, criticality: a.criticality,
        line: p?.line ?? null, site: p?.site ?? null, manufacturer: a.manufacturer, model: a.model, parentAssetId: a.parentAssetId,
        installDate: ukDate(a.installDate as unknown as string), openJobs: c.get(a.id)?.open ?? 0, breakdowns12m: c.get(a.id)?.bd ?? 0,
      };
    });
  },

  async partsUsed(companyId) {
    const place = await placeLookup(companyId);
    const rows = await db.select({
      createdAt: stockTransactions.createdAt, date: stockTransactions.date, partId: stockTransactions.partId, partName: stockTransactions.partName,
      partCategory: inventory.category, quantity: stockTransactions.quantity, value: stockTransactions.value,
      jobId: stockTransactions.jobId, jobType: jobs.type, assetId: stockTransactions.assetId, assetName: assets.name,
      assetCategory: assets.category, locationId: assets.locationId,
    }).from(stockTransactions)
      .leftJoin(inventory, and(eq(inventory.companyId, stockTransactions.companyId), eq(inventory.id, stockTransactions.partId)))
      .leftJoin(jobs, and(eq(jobs.companyId, stockTransactions.companyId), eq(jobs.id, stockTransactions.jobId)))
      .leftJoin(assets, and(eq(assets.companyId, stockTransactions.companyId), eq(assets.id, stockTransactions.assetId)))
      .where(and(eq(stockTransactions.companyId, companyId), inArray(stockTransactions.type, ["Job Issue", "Return to Stores"])))
      .limit(MAX_ROWS);
    return rows.map((t) => {
      const p = place(t.locationId);
      // Issues are stored as negative movements; report them as quantities used.
      return {
        date: ukDate(t.createdAt) ?? ukDate(t.date), partId: t.partId, partName: t.partName, partCategory: t.partCategory,
        quantity: -Number(t.quantity), value: t.value === null ? null : r2(-Number(t.value)),
        jobId: t.jobId, jobType: t.jobType, assetId: t.assetId, assetName: t.assetName, assetCategory: t.assetCategory,
        line: p?.line ?? null, site: p?.site ?? null,
      };
    });
  },

  async stock(companyId) {
    const [rows, sups] = await Promise.all([
      db.select().from(inventory).where(eq(inventory.companyId, companyId)).limit(MAX_ROWS),
      db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.companyId, companyId)),
    ]);
    const sup = new Map(sups.map((s) => [s.id, s.name]));
    return rows.map((i) => ({
      id: i.id, name: i.name, category: i.category, stock: i.stock, minStock: i.minStock,
      belowMin: i.stock < i.minStock ? "Yes" : "No", unit: i.unit, unitCost: num(i.unitCost),
      stockValue: i.unitCost === null ? null : r2(i.stock * Number(i.unitCost)), bin: i.binId,
      supplier: i.primarySupplierId ? sup.get(i.primarySupplierId) ?? i.primarySupplierId : null,
      leadTime: i.leadTime, lastUsed: ukDate(i.lastUsed),
    }));
  },

  async purchaseOrders(companyId) {
    const [rows, inv] = await Promise.all([
      db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, companyId)).limit(MAX_ROWS),
      db.select({ poId: supplierInvoices.poId, total: sql<string>`sum(${supplierInvoices.total})` }).from(supplierInvoices)
        .where(eq(supplierInvoices.companyId, companyId)).groupBy(supplierInvoices.poId),
    ]);
    const invoiced = new Map(inv.map((i) => [i.poId, Number(i.total)]));
    return rows.map((p) => ({
      id: p.id, supplier: p.vendor, status: p.status, currency: p.currency,
      totalHome: num(p.totalHome) ?? num(p.total), invoicedTotal: r2(invoiced.get(p.id) ?? 0), items: p.items,
      jobId: p.jobId, requestedBy: p.requestedBy, createdAt: ukDate(p.createdAt), expectedDate: ukDate(p.expectedDate),
    }));
  },

  async invoices(companyId) {
    const rows = await db.select({
      invoiceNumber: supplierInvoices.invoiceNumber, poId: supplierInvoices.poId, supplier: purchaseOrders.vendor,
      deliveryNote: supplierInvoices.deliveryNote, currency: supplierInvoices.currency, invoiceDate: supplierInvoices.invoiceDate,
      dueDate: supplierInvoices.dueDate, net: supplierInvoices.net, vat: supplierInvoices.vat, total: supplierInvoices.total,
      poStatus: purchaseOrders.status,
    }).from(supplierInvoices)
      .innerJoin(purchaseOrders, and(eq(purchaseOrders.companyId, supplierInvoices.companyId), eq(purchaseOrders.id, supplierInvoices.poId)))
      .where(eq(supplierInvoices.companyId, companyId)).limit(MAX_ROWS);
    return rows.map((i) => ({ ...i, invoiceDate: ukDate(i.invoiceDate), dueDate: ukDate(i.dueDate), net: num(i.net), vat: num(i.vat), total: num(i.total) }));
  },
};

// ------------------------------------------------------------------ dates

function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const mondayOf = (ymd: string) => addDays(ymd, -((new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7));

/** The [from, to] UK dates (inclusive) a preset covers; nulls mean open-ended. */
export function dateRange(preset: string, from?: string | null, to?: string | null, today = ukDate(new Date())!): [string | null, string | null] {
  const [y, m] = [today.slice(0, 4), today.slice(5, 7)];
  const monthStart = `${y}-${m}-01`;
  switch (preset) {
    case "today": return [today, today];
    case "yesterday": return [addDays(today, -1), addDays(today, -1)];
    case "thisWeek": return [mondayOf(today), addDays(mondayOf(today), 6)];
    case "lastWeek": return [addDays(mondayOf(today), -7), addDays(mondayOf(today), -1)];
    case "last7": return [addDays(today, -6), today];
    case "thisMonth": return [monthStart, today];
    case "lastMonth": {
      const end = addDays(monthStart, -1);
      return [`${end.slice(0, 7)}-01`, end];
    }
    case "last30": return [addDays(today, -29), today];
    case "last90": return [addDays(today, -89), today];
    case "thisYear": return [`${y}-01-01`, today];
    case "last365": return [addDays(today, -364), today];
    case "custom": return [from ?? null, to ?? null];
    default: return [null, null];
  }
}

const bucketOf = (ymd: string, bucket: string) =>
  bucket === "month" ? ymd.slice(0, 7) : bucket === "week" ? `w/c ${mondayOf(ymd)}` : ymd;

// ------------------------------------------------------------------ run

export type ReportColumn = { key: string; label: string; type: FieldDef["type"] };
export type ReportResult = {
  spec: ReportSpec;
  title: string;
  columns: ReportColumn[];
  rows: Row[];
  totalRows: number;
  truncated: boolean;
  /** Plain-English summary of what the report shows. */
  description: string;
  hiddenMoney: boolean;
};

/** Removes anything that isn't a real field of the source (and money, for people who can't see costs). */
export function cleanSpec(input: unknown, showCost: boolean): ReportSpec {
  const spec = reportSpecSchema.parse(input);
  const ok = (k: string | null | undefined) => {
    const f = fieldOf(spec.source, k);
    return !!f && (showCost || f.type !== "money");
  };
  const src = REPORT_SOURCES[spec.source];
  const columns = spec.columns.filter(ok);
  const dateField = spec.date?.field && ok(spec.date.field) && fieldOf(spec.source, spec.date.field)!.type === "date" ? spec.date.field : src.dateField;
  const groupBy = spec.groupBy && ok(spec.groupBy) ? spec.groupBy : null;
  const measures = spec.measures.filter((m) => m.agg === "count" || (ok(m.field) && ["number", "money"].includes(fieldOf(spec.source, m.field)!.type)));
  return {
    ...spec,
    columns: columns.length ? columns : src.defaultColumns.filter(ok),
    filters: spec.filters.filter((f) => ok(f.field)),
    date: spec.date ? { ...spec.date, field: dateField } : undefined,
    groupBy,
    dateBucket: groupBy && fieldOf(spec.source, groupBy)!.type === "date" ? spec.dateBucket ?? "day" : null,
    measures: measures.length ? measures : [{ agg: "count" }],
    sort: spec.sort && (ok(spec.sort.field) || spec.sort.field === "count" || spec.sort.field.includes(":")) ? spec.sort : null,
  };
}

function matches(row: Row, f: ReportSpec["filters"][number], type: FieldDef["type"]): boolean {
  const v = row[f.field];
  const s = v === null || v === undefined ? "" : String(v).toLowerCase();
  const values = (Array.isArray(f.value) ? f.value : f.value === null || f.value === undefined ? [] : [f.value]).map((x) => String(x).toLowerCase());
  const n = typeof f.value === "number" ? f.value : Number(f.value);
  switch (f.op) {
    case "empty": return s === "";
    case "notEmpty": return s !== "";
    case "is": return values.length === 0 ? true : values.includes(s);
    case "isNot": return !values.includes(s);
    case "in": return values.length === 0 ? true : values.includes(s);
    case "contains": return values.some((x) => s.includes(x));
    default: {
      if (v === null || v === undefined) return false;
      if (type === "date") {
        const d = String(v), c = String(f.value ?? "");
        return f.op === "gt" ? d > c : f.op === "gte" ? d >= c : f.op === "lt" ? d < c : d <= c;
      }
      const x = Number(v);
      if (Number.isNaN(n)) return true;
      return f.op === "gt" ? x > n : f.op === "gte" ? x >= n : f.op === "lt" ? x < n : x <= n;
    }
  }
}

function describe(spec: ReportSpec, from: string | null, to: string | null): string {
  const src = REPORT_SOURCES[spec.source];
  const parts: string[] = [src.label];
  for (const f of spec.filters) {
    const label = fieldOf(spec.source, f.field)?.label ?? f.field;
    const val = Array.isArray(f.value) ? f.value.join(", ") : f.value ?? "";
    parts.push(`${label} ${f.op === "isNot" ? "is not" : f.op === "contains" ? "contains" : f.op === "empty" ? "is blank" : f.op === "notEmpty" ? "is not blank" : f.op === "in" ? "is" : ["gt", "gte", "lt", "lte"].includes(f.op) ? { gt: ">", gte: "≥", lt: "<", lte: "≤" }[f.op as "gt"] : "is"} ${val}`.trim());
  }
  if (from || to) {
    const dl = fieldOf(spec.source, spec.date?.field)?.label.toLowerCase() ?? "date";
    parts.push(from && to ? (from === to ? `${dl} ${from}` : `${dl} ${from} to ${to}`) : from ? `${dl} from ${from}` : `${dl} up to ${to}`);
  }
  if (spec.groupBy) parts.push(`by ${fieldOf(spec.source, spec.groupBy)?.label.toLowerCase()}${spec.dateBucket && spec.dateBucket !== "day" ? ` (${spec.dateBucket})` : ""}`);
  return parts.join(" · ");
}

export async function runReport(companyId: number, input: unknown, opts: { showCost: boolean }): Promise<ReportResult> {
  const spec = cleanSpec(input, opts.showCost);
  const src = REPORT_SOURCES[spec.source];
  const fields = src.fields as FieldDef[];
  let rows = await loaders[spec.source](companyId);

  // Date range on the chosen date field.
  const [from, to] = dateRange(spec.date?.preset ?? "all", spec.date?.from, spec.date?.to);
  if (from || to) {
    const df = spec.date!.field!;
    rows = rows.filter((r) => {
      const d = r[df] ? String(r[df]).slice(0, 10) : null;
      return !!d && (!from || d >= from) && (!to || d <= to);
    });
  }
  for (const f of spec.filters) {
    const type = fieldOf(spec.source, f.field)!.type;
    rows = rows.filter((r) => matches(r, f, type));
  }

  const hiddenMoney = !opts.showCost && fields.some((f) => f.type === "money");
  let columns: ReportColumn[];
  let out: Row[];

  if (spec.groupBy) {
    const g = fieldOf(spec.source, spec.groupBy)!;
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      let k = r[spec.groupBy] === null || r[spec.groupBy] === undefined || r[spec.groupBy] === "" ? "(blank)" : String(r[spec.groupBy]);
      if (g.type === "date" && k !== "(blank)") k = bucketOf(k.slice(0, 10), spec.dateBucket ?? "day");
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    columns = [
      { key: spec.groupBy, label: g.label + (g.type === "date" && spec.dateBucket && spec.dateBucket !== "day" ? ` (${spec.dateBucket})` : ""), type: g.type === "date" ? "text" : g.type },
      ...spec.measures.map((m) => ({
        key: measureKey(m), label: measureLabel(spec.source, m),
        type: (m.agg === "count" ? "number" : fieldOf(spec.source, m.field)!.type) as FieldDef["type"],
      })),
    ];
    out = Array.from(groups.entries()).map(([k, rs]) => {
      const row: Row = { [spec.groupBy!]: k };
      for (const m of spec.measures) {
        if (m.agg === "count") { row.count = rs.length; continue; }
        const vals = rs.map((r) => r[m.field!]).filter((v) => v !== null && v !== undefined && v !== "").map(Number);
        row[measureKey(m)] = vals.length === 0 ? null
          : m.agg === "sum" ? r2(vals.reduce((a, b) => a + b, 0))
          : m.agg === "avg" ? r2(vals.reduce((a, b) => a + b, 0) / vals.length)
          : m.agg === "min" ? Math.min(...vals) : Math.max(...vals);
      }
      return row;
    });
    const sortKey = spec.sort?.field ?? (g.type === "date" ? spec.groupBy : measureKey(spec.measures[0]));
    const dir = spec.sort ? spec.sort.dir : g.type === "date" ? "asc" : "desc";
    out.sort((a, b) => compare(a[sortKey], b[sortKey]) * (dir === "asc" ? 1 : -1));
  } else {
    columns = spec.columns.map((k) => {
      const f = fieldOf(spec.source, k)!;
      return { key: k, label: f.label, type: f.type };
    });
    const sortKey = spec.sort?.field && fieldOf(spec.source, spec.sort.field) ? spec.sort.field : spec.date?.field ?? src.dateField;
    const dir = spec.sort?.dir ?? "desc";
    out = rows.map((r) => Object.fromEntries(spec.columns.map((k) => [k, r[k] ?? null])) as Row);
    const full = rows;
    const order = full.map((r, i) => i).sort((a, b) => compare(full[a][sortKey], full[b][sortKey]) * (dir === "asc" ? 1 : -1));
    out = order.map((i) => out[i]);
  }

  const totalRows = out.length;
  const title = spec.title?.trim() || describe(spec, from, to);
  return { spec, title, columns, rows: out.slice(0, spec.limit), totalRows, truncated: totalRows > spec.limit, description: describe(spec, from, to), hiddenMoney };
}

function compare(a: unknown, b: unknown) {
  if (a === b) return 0;
  if (a === null || a === undefined || a === "") return 1;
  if (b === null || b === undefined || b === "") return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en-GB", { numeric: true });
}

/** Values people are likely to name in a question (lines, sites, categories, engineers…), for the AI. */
export async function knownValues(companyId: number) {
  const [locs, siteRows, cats, people, parts] = await Promise.all([
    db.select({ name: locations.name, type: locations.type }).from(locations).where(eq(locations.companyId, companyId)),
    db.select({ name: sites.name }).from(sites).where(eq(sites.companyId, companyId)),
    db.selectDistinct({ category: assets.category, subCategory: assets.subCategory }).from(assets).where(eq(assets.companyId, companyId)),
    db.select({ name: users.name }).from(users).where(eq(users.companyId, companyId)),
    db.selectDistinct({ category: inventory.category }).from(inventory).where(eq(inventory.companyId, companyId)),
  ]);
  const uniq = (xs: (string | null | undefined)[]) => Array.from(new Set(xs.filter((x): x is string => !!x && !!x.trim()))).sort().slice(0, 300);
  return {
    lines: uniq(locs.map((l) => l.name)),
    sites: uniq(siteRows.map((s) => s.name)),
    assetCategories: uniq(cats.map((c) => c.category)),
    assetSubCategories: uniq(cats.map((c) => c.subCategory)),
    engineers: uniq(people.map((p) => p.name)),
    partCategories: uniq(parts.map((p) => p.category)),
  };
}
