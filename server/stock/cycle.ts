/**
 * Inventory cycle check: every bin is counted at least every N months (the store room's cycle,
 * or the bin's own). A stock take stamps each bin it covers with today's date; bins past their
 * due date are listed on the stock take and store room pages and in a weekly reminder.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { bins, partStock, inventory, storeRooms } from "@shared/schema";
import type { Tx } from "./ledger";

type Q = typeof db | Tx;

export const DUE_SOON_DAYS = 14;

/** Adds whole months to a UK date (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

export type CycleStatus = "Never counted" | "Overdue" | "Due soon" | "Counted";

/** Every bin with its last count, cycle, due date and status (overdue first). */
export async function cycleList(companyId: number) {
  const today = ukToday();
  const soon = new Date(`${today}T12:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + DUE_SOON_DAYS);
  const soonYmd = soon.toISOString().slice(0, 10);
  const rows = await db.select({
    binId: bins.id, description: bins.description, lastCountedAt: bins.lastCountedAt, binEvery: bins.countEveryMonths,
    storeRoomId: storeRooms.id, storeRoomName: storeRooms.name, roomEvery: storeRooms.countEveryMonths, siteId: storeRooms.siteId,
  }).from(bins)
    .innerJoin(storeRooms, and(eq(storeRooms.companyId, bins.companyId), eq(storeRooms.id, bins.storeRoomId)))
    .where(eq(bins.companyId, companyId));
  // Parts recorded in each bin (per store room, or on the old single-bin field).
  const inRooms = await db.select({ binId: partStock.binId, partId: partStock.partId }).from(partStock).where(eq(partStock.companyId, companyId));
  const legacy = await db.select({ binId: inventory.binId, partId: inventory.id }).from(inventory).where(eq(inventory.companyId, companyId));
  const roomed = new Set(inRooms.map((r) => r.partId));
  const partsIn = new Map<string, Set<string>>();
  for (const r of [...inRooms, ...legacy.filter((l) => !roomed.has(l.partId))]) {
    if (!r.binId) continue;
    if (!partsIn.has(r.binId)) partsIn.set(r.binId, new Set());
    partsIn.get(r.binId)!.add(r.partId);
  }
  const order: Record<CycleStatus, number> = { "Never counted": 0, Overdue: 1, "Due soon": 2, Counted: 3 };
  return rows.map((r) => {
    const every = r.binEvery ?? r.roomEvery ?? 6;
    const last = r.lastCountedAt ? String(r.lastCountedAt).slice(0, 10) : null;
    const due = last ? addMonths(last, every) : null;
    const status: CycleStatus = !last ? "Never counted" : due! < today ? "Overdue" : due! <= soonYmd ? "Due soon" : "Counted";
    return {
      binId: r.binId, description: r.description, storeRoomId: r.storeRoomId, storeRoomName: r.storeRoomName, siteId: r.siteId,
      lastCountedAt: last, everyMonths: every, ownCycle: r.binEvery !== null, dueDate: due, status, parts: partsIn.get(r.binId)?.size ?? 0,
    };
  }).sort((a, b) => order[a.status] - order[b.status] || (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || a.binId.localeCompare(b.binId));
}

/** Stamps bins as counted today (inside the stock take's transaction). */
export async function markBinsCounted(q: Q, companyId: number, binIds: string[]) {
  const ids = Array.from(new Set(binIds.filter(Boolean)));
  if (!ids.length) return 0;
  const rows = await q.update(bins).set({ lastCountedAt: ukToday() })
    .where(and(eq(bins.companyId, companyId), inArray(bins.id, ids))).returning({ id: bins.id });
  return rows.length;
}
