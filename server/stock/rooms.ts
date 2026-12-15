/**
 * Store-room stock: which store rooms hold a part, how much is in each, and the per-room
 * minimum, reorder quantity and bin. The ledger (./ledger.ts) is still the only code that
 * changes quantities; this module answers "which store room?" and manages the room settings.
 *
 * inventory.stock stays the part's total. Stock not yet given a store room (parts that have
 * no part_stock rows) keeps working as before, on the total alone.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { bins, inventory, partStock, stockTransactions, storeRooms, type PartStock, type PartStockInput } from "@shared/schema";
import type { Tx } from "./ledger";

export class RoomError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Q = typeof db | Tx;

export async function roomsOf(q: Q, companyId: number, partId: string, lock = false) {
  const base = q.select().from(partStock)
    .where(and(eq(partStock.companyId, companyId), eq(partStock.partId, partId)))
    .orderBy(asc(partStock.storeRoomId));
  return lock ? base.for("update") : base;
}

async function roomName(q: Q, companyId: number, id: string) {
  const [r] = await q.select({ name: storeRooms.name }).from(storeRooms).where(and(eq(storeRooms.companyId, companyId), eq(storeRooms.id, id)));
  return r?.name ?? null;
}

/** The store room a bin is in. */
export async function roomOfBin(q: Q, companyId: number, binId: string): Promise<string> {
  const [b] = await q.select({ storeRoomId: bins.storeRoomId }).from(bins).where(and(eq(bins.companyId, companyId), eq(bins.id, binId)));
  if (!b) throw new RoomError(`Bin ${binId} not found`, 404);
  return b.storeRoomId;
}

/**
 * Picks the store-room row a movement applies to (locked), creating it for stock coming into a
 * store room the part isn't in yet. Returns null for parts with no store rooms (total only).
 *
 *  - storeRoomId given: that room (stock going out must already be there).
 *  - not given, one room: that room.
 *  - not given, a return to stores against a job: the room it was issued from.
 *  - not given, several rooms: an error naming them, so the screen asks which.
 */
export async function resolveMovementRoom(
  tx: Tx, companyId: number, partId: string, partName: string,
  opts: { storeRoomId?: string | null; delta: number; type: string; jobId?: string | null },
): Promise<PartStock | null> {
  const rows = await roomsOf(tx, companyId, partId, true);
  let wanted = opts.storeRoomId ?? null;

  if (!wanted && rows.length > 1 && opts.type === "Return to Stores" && opts.jobId) {
    const [last] = await tx.select({ storeRoomId: stockTransactions.storeRoomId }).from(stockTransactions)
      .where(and(eq(stockTransactions.companyId, companyId), eq(stockTransactions.partId, partId),
        eq(stockTransactions.jobId, opts.jobId), eq(stockTransactions.type, "Job Issue"), sql`${stockTransactions.storeRoomId} is not null`))
      .orderBy(sql`${stockTransactions.date} desc`).limit(1);
    wanted = last?.storeRoomId ?? null;
  }

  if (!wanted) {
    if (rows.length === 0) return null;
    if (rows.length === 1) return rows[0];
    const names = await Promise.all(rows.map(async (r) => `${(await roomName(tx, companyId, r.storeRoomId)) ?? r.storeRoomId} (${r.stock})`));
    throw new RoomError(`${partName} is kept in ${rows.length} store rooms: ${names.join(", ")}. Choose which store room.`);
  }

  const row = rows.find((r) => r.storeRoomId === wanted);
  if (row) return row;
  const name = await roomName(tx, companyId, wanted);
  if (!name) throw new RoomError(`Store room ${wanted} not found`, 404);
  if (opts.delta < 0) throw new RoomError(`${partName} isn't kept in ${name}`);
  // First stock into a new store room for this part.
  const [created] = await tx.insert(partStock).values({ companyId, partId, storeRoomId: wanted, stock: 0, minStock: 0 }).returning();
  return created;
}

/** Keeps the part's summary fields in step with its store rooms: total minimum and a main bin. */
export async function syncPartSummary(q: Q, companyId: number, partId: string) {
  const rows = await roomsOf(q, companyId, partId);
  if (rows.length === 0) return;
  const minStock = rows.reduce((n, r) => n + r.minStock, 0);
  const main = [...rows].sort((a, b) => b.stock - a.stock)[0];
  await q.update(inventory).set({ minStock, ...(main.binId ? { binId: main.binId } : {}) })
    .where(and(eq(inventory.companyId, companyId), eq(inventory.id, partId)));
}

/**
 * Parts still on the old single-bin model get a store-room row the first time they're given a
 * bin: all their current stock moves into that bin's store room.
 */
export async function adoptBin(q: Q, companyId: number, partId: string, binId: string | null | undefined) {
  if (!binId) return;
  const rows = await roomsOf(q, companyId, partId);
  const storeRoomId = await roomOfBin(q, companyId, binId);
  if (rows.length === 0) {
    const [part] = await q.select().from(inventory).where(and(eq(inventory.companyId, companyId), eq(inventory.id, partId)));
    if (!part) return;
    await q.insert(partStock).values({
      companyId, partId, storeRoomId, binId, stock: part.stock, minStock: part.minStock, reorderQty: part.reorderQty, lastStockTaken: part.lastStockTaken,
    }).onConflictDoNothing();
  } else if (rows.length === 1 && rows[0].storeRoomId !== storeRoomId) {
    // A part in one store room given a bin in another: it has moved there.
    await q.update(partStock).set({ storeRoomId, binId })
      .where(and(eq(partStock.companyId, companyId), eq(partStock.partId, partId), eq(partStock.storeRoomId, rows[0].storeRoomId)));
  } else {
    const row = rows.find((r) => r.storeRoomId === storeRoomId);
    if (row && row.binId !== binId) {
      await q.update(partStock).set({ binId })
        .where(and(eq(partStock.companyId, companyId), eq(partStock.partId, partId), eq(partStock.storeRoomId, storeRoomId)));
    }
  }
}

/** Every store-room row, with store room and site names (for the inventory and store room pages). */
export async function listPartStock(companyId: number) {
  return db.select({
    partId: partStock.partId, storeRoomId: partStock.storeRoomId, storeRoomName: storeRooms.name, siteId: storeRooms.siteId,
    binId: partStock.binId, stock: partStock.stock, minStock: partStock.minStock, reorderQty: partStock.reorderQty,
    lastStockTaken: partStock.lastStockTaken,
  }).from(partStock)
    .innerJoin(storeRooms, and(eq(storeRooms.companyId, partStock.companyId), eq(storeRooms.id, partStock.storeRoomId)))
    .where(eq(partStock.companyId, companyId))
    .orderBy(asc(partStock.partId), asc(storeRooms.name));
}

/** Adds a part to a store room, or changes its bin, minimum or reorder quantity there. */
export async function setPartRoom(companyId: number, partId: string, storeRoomId: string, input: PartStockInput) {
  return db.transaction(async (tx) => {
    const [part] = await tx.select().from(inventory).where(and(eq(inventory.companyId, companyId), eq(inventory.id, partId))).for("update");
    if (!part) throw new RoomError(`Part ${partId} not found`, 404);
    if (!(await roomName(tx, companyId, storeRoomId))) throw new RoomError(`Store room ${storeRoomId} not found`, 404);
    if (input.binId && (await roomOfBin(tx, companyId, input.binId)) !== storeRoomId) {
      throw new RoomError(`Bin ${input.binId} isn't in that store room`);
    }
    const rows = await roomsOf(tx, companyId, partId, true);
    // A part on the old model keeps its existing stock in its first store room.
    const opening = rows.length === 0 ? part.stock : 0;
    await tx.insert(partStock).values({
      companyId, partId, storeRoomId, binId: input.binId ?? null, stock: opening,
      minStock: input.minStock ?? 0, reorderQty: input.reorderQty ?? null,
    }).onConflictDoUpdate({
      target: [partStock.companyId, partStock.partId, partStock.storeRoomId],
      set: { binId: input.binId ?? null, minStock: input.minStock ?? 0, reorderQty: input.reorderQty ?? null },
    });
    await syncPartSummary(tx, companyId, partId);
    return roomsOf(tx, companyId, partId);
  });
}

/** Takes a part out of a store room (only when none is left there). */
export async function removePartRoom(companyId: number, partId: string, storeRoomId: string) {
  return db.transaction(async (tx) => {
    const rows = await roomsOf(tx, companyId, partId, true);
    const row = rows.find((r) => r.storeRoomId === storeRoomId);
    if (!row) throw new RoomError("That part isn't in that store room", 404);
    if (row.stock !== 0) throw new RoomError(`There are still ${row.stock} in that store room. Issue, move or adjust them to 0 first.`);
    await tx.delete(partStock).where(and(eq(partStock.companyId, companyId), eq(partStock.partId, partId), eq(partStock.storeRoomId, storeRoomId)));
    await syncPartSummary(tx, companyId, partId);
  });
}

/** Store rooms per part (for validating PO lines). */
export async function roomsByPart(q: Q, companyId: number, partIds: string[]) {
  const map = new Map<string, PartStock[]>();
  if (!partIds.length) return map;
  const rows = await q.select().from(partStock).where(and(eq(partStock.companyId, companyId), inArray(partStock.partId, partIds)));
  for (const r of rows) map.set(r.partId, [...(map.get(r.partId) ?? []), r]);
  return map;
}

/** Part-level minimum / reorder edits apply to the store room when the part is in just one. */
export async function applyPartLevelSettings(q: Q, companyId: number, partId: string, data: { minStock?: number | null; reorderQty?: number | null }) {
  if (data.minStock === undefined && data.reorderQty === undefined) return;
  const rows = await roomsOf(q, companyId, partId);
  if (rows.length !== 1) return;
  await q.update(partStock).set({
    ...(data.minStock !== undefined && data.minStock !== null ? { minStock: data.minStock } : {}),
    ...(data.reorderQty !== undefined ? { reorderQty: data.reorderQty } : {}),
  }).where(and(eq(partStock.companyId, companyId), eq(partStock.partId, partId), eq(partStock.storeRoomId, rows[0].storeRoomId)));
}
