/**
 * Asset report: breakdown history and prediction, parts replaced (with value and how
 * often), and predicted part usage, for a chosen set of assets over a period.
 *
 * Definitions (also returned to the page, so people can see how numbers are worked out):
 * - Breakdown: a job of type "Breakdown" on the asset.
 * - MTBF: mean days between the starts of consecutive breakdowns, over all history.
 * - MTTR: mean hours from a breakdown being raised to it being completed (in the period).
 * - Predicted next breakdown: last breakdown + MTBF. Needs 2+ breakdowns; confidence is
 *   Low (2), Fair (3-4) or Good (5+), and drops a level if the gaps vary a lot.
 * - A part replacement: parts issued to a job on the asset (net of returns to stores),
 *   counted once per job (or per day for issues without a job).
 * - Replacement interval: mean days between replacements of that part on that asset.
 * - Predicted usage: average quantity per replacement × replacements expected in the
 *   window (window ÷ interval). Needs 2+ replacements.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { assets, inventory, jobs, locations, stockTransactions, assetReportScopeSchema, type AssetReportScope } from "@shared/schema";
import { ukDate } from "../calendar";

export { assetReportScopeSchema, type AssetReportScope };

const DAY = 86_400_000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY;

/** Gaps in days between consecutive sorted dates. */
function gapsOf(dates: string[]): number[] {
  const s = [...dates].sort();
  const out: number[] = [];
  for (let i = 1; i < s.length; i++) out.push(daysBetween(s[i - 1], s[i]));
  return out;
}

function confidence(count: number, gaps: number[]): "Low" | "Fair" | "Good" {
  let level = count >= 5 ? 2 : count >= 3 ? 1 : 0;
  const m = mean(gaps);
  if (m && gaps.length >= 2) {
    const sd = Math.sqrt(gaps.reduce((s, g) => s + (g - m) ** 2, 0) / gaps.length);
    if (sd / m > 0.75) level = Math.max(0, level - 1);
  }
  return (["Low", "Fair", "Good"] as const)[level];
}

export const ASSET_REPORT_DEFINITIONS = {
  mtbf: "Mean days between the starts of consecutive breakdown jobs on the asset (all history).",
  mttr: "Mean hours from a breakdown job being raised to being completed, for breakdowns completed in the period.",
  predictedBreakdown: "Last breakdown plus MTBF. Needs at least 2 breakdowns. Confidence: Low (2), Fair (3–4), Good (5+), one level lower when the gaps vary a lot.",
  replacement: "Parts issued to a job on the asset, less any returned to stores, counted once per job.",
  interval: "Mean days between replacements of that part on that asset (all history).",
  forecast: "Average quantity per replacement × replacements expected in the window. Needs at least 2 replacements.",
  orderNow: "Order now: stock on hand won't cover the usage expected during the part's lead time plus 30 days.",
};

export async function assetReport(companyId: number, scopeInput: Partial<AssetReportScope>, opts: { showCost: boolean }) {
  const scope = assetReportScopeSchema.parse(scopeInput);
  const today = ukDate(new Date())!;
  const from = addDays(today, -Math.round(scope.months * 30.44));

  const [allAssets, locs, parts] = await Promise.all([
    db.select({
      id: assets.id, name: assets.name, locationId: assets.locationId, parentAssetId: assets.parentAssetId,
      category: assets.category, subCategory: assets.subCategory, status: assets.status, criticality: assets.criticality,
    }).from(assets).where(eq(assets.companyId, companyId)),
    db.select().from(locations).where(eq(locations.companyId, companyId)),
    db.select({
      id: inventory.id, name: inventory.name, unit: inventory.unit, stock: inventory.stock, minStock: inventory.minStock,
      unitCost: inventory.unitCost, leadTime: inventory.leadTime,
    }).from(inventory).where(eq(inventory.companyId, companyId)),
  ]);

  // ------------------------------------------------------------------ which assets
  const byId = new Map(allAssets.map((a) => [a.id, a]));
  const locById = new Map(locs.map((l) => [l.id, l]));
  const placeOf = (a: (typeof allAssets)[number]) =>
    (a.locationId ? locById.get(a.locationId) : undefined)
    ?? (a.parentAssetId ? locById.get(byId.get(a.parentAssetId)?.locationId ?? "") : undefined);
  const childrenOf = new Map<string, string[]>();
  for (const a of allAssets) if (a.parentAssetId) {
    if (!childrenOf.has(a.parentAssetId)) childrenOf.set(a.parentAssetId, []);
    childrenOf.get(a.parentAssetId)!.push(a.id);
  }
  const withDescendants = (id: string, out = new Set<string>()) => {
    if (out.has(id)) return out;
    out.add(id);
    for (const c of childrenOf.get(id) ?? []) withDescendants(c, out);
    return out;
  };

  let inScope = allAssets.filter((a) => {
    const loc = placeOf(a);
    if (scope.siteId && loc?.siteId !== scope.siteId) return false;
    if (scope.locationId && loc?.id !== scope.locationId && a.locationId !== scope.locationId) return false;
    if (scope.category && norm(a.category) !== norm(scope.category)) return false;
    if (scope.subCategory && norm(a.subCategory) !== norm(scope.subCategory)) return false;
    return true;
  });
  if (scope.assetId) {
    const ids = scope.includeChildren ? withDescendants(scope.assetId) : new Set([scope.assetId]);
    inScope = inScope.filter((a) => ids.has(a.id));
  }
  const ids = inScope.map((a) => a.id);
  // An empty id list matches nothing (drizzle renders inArray(x, []) as false).

  // ------------------------------------------------------------------ history
  const [breakdownRows, movementRows] = await Promise.all([
    db.select({ id: jobs.id, assetId: jobs.assetId, title: jobs.title, createdAt: jobs.createdAt, completedAt: jobs.completedAt, status: jobs.status })
      .from(jobs)
      .where(and(eq(jobs.companyId, companyId), eq(jobs.type, "Breakdown"), inArray(jobs.assetId, ids))),
    db.select({
      partId: stockTransactions.partId, partName: stockTransactions.partName, type: stockTransactions.type,
      quantity: stockTransactions.quantity, value: stockTransactions.value, createdAt: stockTransactions.createdAt,
      date: stockTransactions.date, jobId: stockTransactions.jobId, assetId: stockTransactions.assetId,
    }).from(stockTransactions)
      .where(and(eq(stockTransactions.companyId, companyId), inArray(stockTransactions.type, ["Job Issue", "Return to Stores"]),
        inArray(stockTransactions.assetId, ids))),
  ]);

  // ------------------------------------------------------------------ parts replaced
  type Event = { date: string; qty: number; value: number; jobId: string | null };
  const eventsByKey = new Map<string, Map<string, Event>>(); // asset|part -> group -> event
  for (const m of movementRows) {
    if (!m.assetId) continue;
    const date = ukDate(m.createdAt) ?? ukDate(m.date);
    if (!date) continue;
    const sign = m.type === "Return to Stores" ? -1 : 1;
    const key = `${m.assetId}|${m.partId}`;
    const group = m.jobId ? `job:${m.jobId}` : `day:${date}`;
    if (!eventsByKey.has(key)) eventsByKey.set(key, new Map());
    const g = eventsByKey.get(key)!;
    const e = g.get(group) ?? { date, qty: 0, value: 0, jobId: m.jobId };
    if (date < e.date) e.date = date; // a job's replacement counts from its first issue
    e.qty += sign * Math.abs(m.quantity);
    e.value += -Number(m.value ?? 0); // issues are stored as negative value, returns positive
    g.set(group, e);
  }

  const partInfo = new Map(parts.map((p) => [p.id, p]));
  const partsReplaced = Array.from(eventsByKey.entries()).map(([key, groups]) => {
    const [assetId, partId] = key.split("|");
    const events = Array.from(groups.values()).filter((e) => e.qty > 0).sort((a, b) => a.date.localeCompare(b.date));
    if (events.length === 0) return null;
    const inPeriod = events.filter((e) => e.date >= from);
    const gaps = gapsOf(events.map((e) => e.date));
    const interval = mean(gaps);
    const avgQty = mean(events.map((e) => e.qty))!;
    const last = events[events.length - 1].date;
    const forecast = (days: number) => (interval && interval > 0 ? r1((avgQty * days) / interval) : null);
    const p = partInfo.get(partId);
    return {
      assetId, assetName: byId.get(assetId)?.name ?? assetId,
      partId, partName: p?.name ?? movementRows.find((m) => m.partId === partId)?.partName ?? partId, unit: p?.unit ?? "",
      timesReplaced: inPeriod.length,
      quantity: inPeriod.reduce((s, e) => s + e.qty, 0),
      value: opts.showCost ? r2(inPeriod.reduce((s, e) => s + e.value, 0)) : null,
      timesReplacedAllTime: events.length,
      firstReplaced: events[0].date,
      lastReplaced: last,
      intervalDays: interval === null ? null : Math.round(interval),
      avgQuantity: r1(avgQty),
      nextDue: interval === null ? null : addDays(last, Math.round(interval)),
      forecast30: forecast(30), forecast90: forecast(90), forecast365: forecast(365),
      dates: inPeriod.map((e) => ({ date: e.date, quantity: e.qty, jobId: e.jobId })),
    };
  }).filter((x): x is NonNullable<typeof x> => x !== null)
    .filter((x) => x.timesReplaced > 0 || x.nextDue !== null)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || b.quantity - a.quantity || a.assetId.localeCompare(b.assetId));

  // ------------------------------------------------------------------ per asset
  const assetRows = inScope.map((a) => {
    const mine = breakdownRows.filter((j) => j.assetId === a.id).sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime());
    const dates = mine.map((j) => ukDate(j.createdAt)!);
    const gaps = gapsOf(dates);
    const mtbf = mean(gaps);
    const repairs = mine.filter((j) => j.completedAt && ukDate(j.completedAt)! >= from)
      .map((j) => (j.completedAt!.getTime() - j.createdAt.getTime()) / 3_600_000);
    const last = dates[dates.length - 1] ?? null;
    const predicted = mtbf !== null && last ? addDays(last, Math.round(mtbf)) : null;
    const myParts = partsReplaced.filter((p) => p.assetId === a.id);
    const loc = placeOf(a);
    return {
      assetId: a.id, name: a.name, location: loc?.name ?? null, category: a.category, subCategory: a.subCategory,
      status: a.status, criticality: a.criticality,
      breakdowns: dates.filter((d) => d >= from).length,
      breakdownsAllTime: dates.length,
      mtbfDays: mtbf === null ? null : r1(mtbf),
      mttrHours: repairs.length ? r1(mean(repairs)!) : null,
      lastBreakdown: last,
      predictedNextBreakdown: predicted,
      predictedOverdue: !!predicted && predicted < today,
      confidence: mtbf === null ? null : confidence(dates.length, gaps),
      openBreakdowns: mine.filter((j) => j.status !== "Completed").length,
      partsReplaced: myParts.reduce((s, p) => s + p.timesReplaced, 0),
      partsValue: opts.showCost ? r2(myParts.reduce((s, p) => s + (p.value ?? 0), 0)) : null,
    };
  }).sort((x, y) => {
    // Most useful first: predicted soonest, then most breakdowns.
    if (x.predictedNextBreakdown && y.predictedNextBreakdown) return x.predictedNextBreakdown.localeCompare(y.predictedNextBreakdown);
    if (x.predictedNextBreakdown) return -1;
    if (y.predictedNextBreakdown) return 1;
    return y.breakdowns - x.breakdowns || x.name.localeCompare(y.name);
  });

  // ------------------------------------------------------------------ predicted usage per part
  const usage = new Map<string, { partId: string; partName: string; unit: string; f30: number; f90: number; f365: number; assets: Set<string>; nextDue: string | null }>();
  for (const p of partsReplaced) {
    if (p.forecast365 === null) continue;
    const u = usage.get(p.partId) ?? { partId: p.partId, partName: p.partName, unit: p.unit, f30: 0, f90: 0, f365: 0, assets: new Set<string>(), nextDue: null };
    u.f30 += p.forecast30 ?? 0; u.f90 += p.forecast90 ?? 0; u.f365 += p.forecast365 ?? 0;
    u.assets.add(p.assetId);
    if (p.nextDue && (!u.nextDue || p.nextDue < u.nextDue)) u.nextDue = p.nextDue;
    usage.set(p.partId, u);
  }
  const predictedUsage = Array.from(usage.values()).map((u) => {
    const p = partInfo.get(u.partId);
    const stock = p?.stock ?? 0;
    const lead = Math.max(0, p?.leadTime ?? 0);
    const needOverLead = (u.f365 / 365) * (lead + 30);
    const unitCost = p?.unitCost === null || p?.unitCost === undefined ? null : Number(p.unitCost);
    return {
      partId: u.partId, partName: u.partName, unit: u.unit,
      assets: u.assets.size,
      onHand: stock, minStock: p?.minStock ?? 0, leadTimeDays: lead,
      next30: r1(u.f30), next90: r1(u.f90), next365: r1(u.f365),
      nextDue: u.nextDue,
      value365: opts.showCost && unitCost !== null ? r2(u.f365 * unitCost) : null,
      orderNow: stock < Math.ceil(needOverLead),
    };
  }).sort((a, b) => Number(b.orderNow) - Number(a.orderNow) || b.next90 - a.next90);

  const soon = addDays(today, 30);
  return {
    scope, from, to: today, today, showCost: opts.showCost,
    totals: {
      assets: inScope.length,
      breakdowns: assetRows.reduce((s, a) => s + a.breakdowns, 0),
      partReplacements: partsReplaced.reduce((s, p) => s + p.timesReplaced, 0),
      partsQuantity: partsReplaced.reduce((s, p) => s + p.quantity, 0),
      partsValue: opts.showCost ? r2(partsReplaced.reduce((s, p) => s + (p.value ?? 0), 0)) : null,
      predictedBreakdowns30: assetRows.filter((a) => a.predictedNextBreakdown && a.predictedNextBreakdown <= soon).length,
      partsToOrder: predictedUsage.filter((u) => u.orderNow).length,
    },
    assets: assetRows,
    partsReplaced,
    predictedUsage,
    definitions: ASSET_REPORT_DEFINITIONS,
  };
}
export type AssetReport = Awaited<ReturnType<typeof assetReport>>;
