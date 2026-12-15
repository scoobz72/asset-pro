/**
 * Purchase orders: drafting, approval, sending, goods receipt and reorder
 * (docs/asset-stock-jobs-plan.md phase P). Every change runs in a transaction with the PO
 * row locked, and is written to the PO's event log.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  purchaseOrders, purchaseOrderLines, goodsReceipts, goodsReceiptLines, poEvents,
  suppliers, inventory, jobs, users, bins, storeRooms, supplierInvoices, supplierInvoiceLines,
  type PoDraftInput, type GoodsReceiptInput, type SupplierInvoiceInput, type PurchaseOrder, type PurchaseOrderLine,
} from "@shared/schema";
import { HOME_CURRENCY, PO_OPEN_STATUSES, formatMoney } from "@shared/constants";
import { recordMovement, ukToday, type Tx } from "../stock/ledger";
import { adoptBin, listPartStock, roomOfBin, roomsByPart } from "../stock/rooms";
import { quoteRate, toHome, type RateQuote } from "./rates";
import {
  checkTransition, checkApprover, canManage, isPrivilegedRole, outstanding, lineDeliveryStatus,
  statusAfterReceipt, suggestedQuantity, poTotal, round2, invoiceProblem, type PoAction, type PoActor,
} from "./rules";

/** A problem with the request, shown to the user. */
export class PoError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const NUMBERING_LOCK = 515151;

async function lockPo(tx: Tx, companyId: number, id: string): Promise<PurchaseOrder> {
  const [po] = await tx.select().from(purchaseOrders)
    .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)))
    .for("update");
  if (!po) throw new PoError(`PO ${id} not found`, 404);
  return po;
}

function allow(po: PurchaseOrder, action: PoAction) {
  const problem = checkTransition(po.status, action);
  if (problem) throw new PoError(problem, 409);
}

function mustManage(po: PurchaseOrder, actor: PoActor) {
  if (!canManage(actor, po.createdById)) {
    throw new PoError("Only the person who raised this PO, or a Manager/Admin, can do that.", 403);
  }
}

async function logEvent(tx: Tx, companyId: number, poId: string, actor: PoActor, action: string, note?: string | null) {
  await tx.insert(poEvents).values({ companyId, poId, userName: actor.name, action, note: note ?? null });
}

async function nextPoNumber(tx: Tx, companyId: number): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(${NUMBERING_LOCK}, ${companyId})`);
  const [row] = await tx.select({
    max: sql<number>`coalesce(max((substring(${purchaseOrders.id} from '^PO-(\\d+)$'))::int), 0)`,
  }).from(purchaseOrders).where(eq(purchaseOrders.companyId, companyId));
  return `PO-${String(Number(row?.max ?? 0) + 1).padStart(5, "0")}`;
}

function rateText(currency: string, q: RateQuote): string {
  if (q.source === "Home") return `${currency} (home currency)`;
  return `1 ${currency} = ${formatMoney(q.rate, HOME_CURRENCY, 4)} (${q.source}${q.source === "ECB" ? `, ${q.rateDate}` : ""})`;
}

/** Rate for today: a Manager's override, or the latest ECB rate. */
async function resolveRate(tx: Tx, currency: string, actor: PoActor, override?: number | null): Promise<RateQuote> {
  const today = ukToday();
  if (currency === HOME_CURRENCY) return { rate: 1, rateDate: today, source: "Home" };
  if (override) {
    if (!isPrivilegedRole(actor.role)) throw new PoError("Only a Manager or Admin can enter an exchange rate.", 403);
    return { rate: override, rateDate: today, source: "Manual" };
  }
  const q = await quoteRate(tx, currency, today);
  if (!q) throw new PoError(`No exchange rate for ${currency} is available yet. A Manager or Admin can enter one.`, 409);
  return q;
}

// ------------------------------------------------------------------ drafting

/** The bin codes in `ids` that exist for this company. */
async function knownBins(tx: Tx, companyId: number, ids: (string | null | undefined)[]): Promise<Set<string>> {
  const wanted = Array.from(new Set(ids.filter((b): b is string => !!b)));
  if (wanted.length === 0) return new Set();
  const rows = await tx.select({ id: bins.id }).from(bins).where(and(eq(bins.companyId, companyId), inArray(bins.id, wanted)));
  return new Set(rows.map((b) => b.id));
}

async function validateLines(tx: Tx, companyId: number, lines: PoDraftInput["lines"]) {
  const partIds = Array.from(new Set(lines.map((l) => l.partId).filter((p): p is string => !!p)));
  const parts = partIds.length === 0 ? [] : await tx.select({ id: inventory.id, name: inventory.name, binId: inventory.binId }).from(inventory)
    .where(and(eq(inventory.companyId, companyId), inArray(inventory.id, partIds)));
  const byId = new Map(parts.map((p) => [p.id, p]));
  const roomRows = await roomsByPart(tx, companyId, partIds);
  const binRows = await tx.select({ id: bins.id, storeRoomId: bins.storeRoomId }).from(bins).where(eq(bins.companyId, companyId));
  const roomOfBinId = new Map(binRows.map((b) => [b.id, b.storeRoomId]));
  const roomList = await tx.select({ id: storeRooms.id, name: storeRooms.name }).from(storeRooms).where(eq(storeRooms.companyId, companyId));
  const roomName = new Map(roomList.map((r) => [r.id, r.name]));
  return lines.map((l, i) => {
    const n = i + 1;
    if (l.partId && !byId.has(l.partId)) throw new PoError(`Line ${n}: part ${l.partId} not found`);
    const description = (l.description ?? "").trim() || (l.partId ? byId.get(l.partId)!.name : "");
    if (!description) throw new PoError(`Line ${n}: enter a description for a non-stock item`);
    if (l.binId && !roomOfBinId.has(l.binId)) throw new PoError(`Line ${n}: bin ${l.binId} not found`);
    if (!l.partId) return { lineNo: n, partId: null, description, quantity: l.quantity, unitPrice: Number(l.unitPrice), binId: null, storeRoomId: null };

    // Which store room this line replenishes: chosen, else the bin's, else the part's only one.
    const part = byId.get(l.partId)!;
    const held = roomRows.get(l.partId) ?? [];
    let storeRoomId = l.storeRoomId ?? (l.binId ? roomOfBinId.get(l.binId)! : null);
    if (storeRoomId && !roomName.has(storeRoomId)) throw new PoError(`Line ${n}: store room ${storeRoomId} not found`);
    if (!storeRoomId) {
      if (held.length === 1) storeRoomId = held[0].storeRoomId;
      else if (held.length > 1) {
        throw new PoError(`Line ${n}: ${part.name} is kept in ${held.length} store rooms (${held.map((h) => roomName.get(h.storeRoomId) ?? h.storeRoomId).join(", ")}). Choose which store room this line replenishes.`);
      }
    }
    if (l.binId && storeRoomId && roomOfBinId.get(l.binId) !== storeRoomId) {
      throw new PoError(`Line ${n}: bin ${l.binId} isn't in ${roomName.get(storeRoomId) ?? storeRoomId}`);
    }
    // Default bin: the part's bin in that store room (or its old single bin, if that's in the room).
    const inRoom = held.find((h) => h.storeRoomId === storeRoomId);
    const legacyBin = part.binId && (!storeRoomId || roomOfBinId.get(part.binId) === storeRoomId) ? part.binId : null;
    const binId = l.binId || inRoom?.binId || legacyBin || null;
    return { lineNo: n, partId: l.partId, description, quantity: l.quantity, unitPrice: Number(l.unitPrice), binId, storeRoomId };
  });
}

/** New suppliers can't be used on a PO until a Procurement user has approved them. */
function assertSupplierApproved(supplier: { id: string; name: string; status: string; rejectionReason?: string | null }) {
  if (supplier.status === "Approved") return;
  throw new PoError(supplier.status === "Rejected"
    ? `Supplier ${supplier.name} was rejected${supplier.rejectionReason ? ` (${supplier.rejectionReason})` : ""} and can't be used on a PO`
    : `Supplier ${supplier.name} is awaiting approval by Procurement and can't be used on a PO yet`, 409);
}

async function supplierOfPo(tx: Tx, companyId: number, supplierId: string | null) {
  if (!supplierId) return;
  const [supplier] = await tx.select().from(suppliers).where(and(eq(suppliers.companyId, companyId), eq(suppliers.id, supplierId)));
  if (supplier) assertSupplierApproved(supplier);
}

async function draftFields(tx: Tx, companyId: number, input: PoDraftInput) {
  const [supplier] = await tx.select().from(suppliers)
    .where(and(eq(suppliers.companyId, companyId), eq(suppliers.id, input.supplierId)));
  if (!supplier) throw new PoError(`Supplier ${input.supplierId} not found`, 404);
  assertSupplierApproved(supplier);
  if (input.jobId) {
    const [job] = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.companyId, companyId), eq(jobs.id, input.jobId)));
    if (!job) throw new PoError(`Job ${input.jobId} not found`, 404);
  }
  const lines = await validateLines(tx, companyId, input.lines);
  return {
    supplier,
    lines,
    fields: {
      supplierId: supplier.id,
      vendor: supplier.name,
      currency: input.currency ?? supplier.currency ?? HOME_CURRENCY,
      jobId: input.jobId ?? null,
      expectedDate: input.expectedDate ?? null,
      notes: input.notes ?? null,
      total: poTotal(lines).toFixed(2),
      items: lines.length,
    },
  };
}

async function writeLines(tx: Tx, companyId: number, poId: string, lines: Awaited<ReturnType<typeof validateLines>>) {
  await tx.delete(purchaseOrderLines).where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, poId)));
  await tx.insert(purchaseOrderLines).values(lines.map((l) => ({
    companyId, poId, lineNo: l.lineNo, partId: l.partId, description: l.description, quantity: l.quantity,
    unitPrice: l.unitPrice.toFixed(4), binId: l.binId, storeRoomId: l.storeRoomId,
  })));
}

async function createInTx(tx: Tx, companyId: number, input: PoDraftInput, actor: PoActor, note?: string) {
  const { fields, lines } = await draftFields(tx, companyId, input);
  const id = await nextPoNumber(tx, companyId);
  await tx.insert(purchaseOrders).values({
    companyId, id, ...fields, status: "Draft", requestedBy: actor.name, createdById: actor.id, date: ukToday(),
  });
  await writeLines(tx, companyId, id, lines);
  await logEvent(tx, companyId, id, actor, "Created", note ?? `${lines.length} line(s), ${formatMoney(fields.total, fields.currency)}`);
  return id;
}

export function createPo(companyId: number, input: PoDraftInput, actor: PoActor) {
  return db.transaction(async (tx) => getPoIn(tx, companyId, await createInTx(tx, companyId, input, actor)));
}

export function updateDraft(companyId: number, id: string, input: PoDraftInput, actor: PoActor) {
  return db.transaction(async (tx) => {
    const po = await lockPo(tx, companyId, id);
    allow(po, "edit");
    mustManage(po, actor);
    const { fields, lines } = await draftFields(tx, companyId, input);
    const where = and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id));
    if (po.status === "Pending Approval") {
      // Still awaiting approval: the approver sees the new version, valued again at today's rate.
      const q = await resolveRate(tx, fields.currency, actor, null);
      await tx.update(purchaseOrders).set({
        ...fields, exchangeRate: q.rate.toFixed(8), rateDate: q.rateDate, rateSource: q.source, totalHome: round2(Number(fields.total) * q.rate).toFixed(2),
      }).where(where);
    } else {
      await tx.update(purchaseOrders).set({ ...fields, exchangeRate: null, rateDate: null, rateSource: null, totalHome: null }).where(where);
    }
    await writeLines(tx, companyId, id, lines);
    await logEvent(tx, companyId, id, actor, po.status === "Pending Approval" ? "Edited while awaiting approval" : "Edited",
      `${lines.length} line(s), ${formatMoney(fields.total, fields.currency)}`);
    return getPoIn(tx, companyId, id);
  });
}

/**
 * Adds stock lines to a PO that isn't approved yet (Draft, Rejected or awaiting approval).
 * A part already on the PO for the same store room has its quantity increased. Prices come
 * from the part's unit cost in the PO's currency. Only the person who raised the PO can add to
 * it; an approved PO must be amended first (and then approved again).
 */
export function addLines(companyId: number, id: string, items: { partId: string; quantity: number; storeRoomId?: string | null }[], actor: PoActor) {
  return db.transaction(async (tx) => {
    const po = await lockPo(tx, companyId, id);
    allow(po, "edit");
    // Only whoever raised the PO adds to it.
    if (po.createdById === null || po.createdById !== actor.id) throw new PoError("Only the person who raised this PO can add to it.", 403);
    const existing = await tx.select().from(purchaseOrderLines)
      .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)))
      .orderBy(asc(purchaseOrderLines.lineNo));
    const lines: PoDraftInput["lines"] = existing.map((l) => ({
      partId: l.partId, description: l.description, quantity: l.quantity, unitPrice: Number(l.unitPrice), binId: l.binId, storeRoomId: l.storeRoomId,
    }));
    const partRows = await tx.select().from(inventory).where(and(eq(inventory.companyId, companyId), inArray(inventory.id, items.map((i) => i.partId))));
    const q = await quoteRate(tx, po.currency, ukToday());
    const added: string[] = [];
    for (const item of items) {
      const part = partRows.find((p) => p.id === item.partId);
      if (!part) throw new PoError(`Part ${item.partId} not found`, 404);
      const same = lines.find((l) => l.partId === item.partId && (l.storeRoomId ?? null) === (item.storeRoomId ?? null));
      if (same) {
        same.quantity += item.quantity;
      } else {
        const cost = part.unitCost === null || !q ? 0 : Math.round((Number(part.unitCost) / q.rate) * 10000) / 10000;
        lines.push({ partId: part.id, description: null, quantity: item.quantity, unitPrice: cost, storeRoomId: item.storeRoomId ?? null });
      }
      added.push(`${item.quantity} × ${part.id}`);
    }
    const input: PoDraftInput = {
      supplierId: po.supplierId!, currency: po.currency as PoDraftInput["currency"], jobId: po.jobId ?? null,
      expectedDate: po.expectedDate ?? null, notes: po.notes ?? null, lines,
    };
    const { fields, lines: valid } = await draftFields(tx, companyId, input);
    const where = and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id));
    if (po.status === "Pending Approval") {
      const rate = await resolveRate(tx, fields.currency, actor, null);
      await tx.update(purchaseOrders).set({
        ...fields, exchangeRate: rate.rate.toFixed(8), rateDate: rate.rateDate, rateSource: rate.source, totalHome: round2(Number(fields.total) * rate.rate).toFixed(2),
      }).where(where);
    } else {
      await tx.update(purchaseOrders).set({ ...fields, exchangeRate: null, rateDate: null, rateSource: null, totalHome: null }).where(where);
    }
    await writeLines(tx, companyId, id, valid);
    await logEvent(tx, companyId, id, actor, po.status === "Pending Approval" ? "Lines added while awaiting approval" : "Lines added", added.join(", "));
    return getPoIn(tx, companyId, id);
  });
}

// ------------------------------------------------------------------ approval flow

export interface ActionInput { note?: string | null; exchangeRate?: number | null }

export function runAction(companyId: number, id: string, action: Exclude<PoAction, "edit" | "receive" | "invoice">, input: ActionInput, actor: PoActor) {
  return db.transaction(async (tx) => {
    const po = await lockPo(tx, companyId, id);
    allow(po, action);
    const where = and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id));
    const note = input.note?.trim() || null;

    switch (action) {
      case "submit": {
        mustManage(po, actor);
        await supplierOfPo(tx, companyId, po.supplierId);
        const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(purchaseOrderLines)
          .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)));
        if (Number(n) === 0) throw new PoError("Add at least one line before submitting.");
        const q = await resolveRate(tx, po.currency, actor, input.exchangeRate);
        const totalHome = round2(Number(po.total) * q.rate);
        await tx.update(purchaseOrders).set({
          status: "Pending Approval", submittedAt: new Date(), exchangeRate: q.rate.toFixed(8), rateDate: q.rateDate,
          rateSource: q.source, totalHome: totalHome.toFixed(2), rejectionReason: null, approvedById: null, approvedAt: null,
        }).where(where);
        const conversion = po.currency === HOME_CURRENCY ? "" : ` ≈ ${formatMoney(totalHome, HOME_CURRENCY)} at ${rateText(po.currency, q)}`;
        await logEvent(tx, companyId, id, actor, "Submitted for approval", `${formatMoney(po.total, po.currency)}${conversion}${note ? ` · ${note}` : ""}`);
        break;
      }
      case "withdraw":
        mustManage(po, actor);
        await tx.update(purchaseOrders).set({ status: "Draft", submittedAt: null }).where(where);
        await logEvent(tx, companyId, id, actor, "Withdrawn", note);
        break;
      case "approve":
      case "reject": {
        const [approver] = await tx.select({ limit: users.poApprovalLimit }).from(users)
          .where(and(eq(users.companyId, companyId), eq(users.id, actor.id)));
        const problem = checkApprover({ approverId: actor.id, approverRole: actor.role, approverLimit: approver?.limit ?? null, createdById: po.createdById, totalHome: po.totalHome });
        if (problem) throw new PoError(problem, 403);
        if (action === "approve") {
          await supplierOfPo(tx, companyId, po.supplierId);
          await tx.update(purchaseOrders).set({ status: "Approved", approvedById: actor.id, approvedAt: new Date() }).where(where);
          await logEvent(tx, companyId, id, actor, "Approved", note ?? formatMoney(po.totalHome, HOME_CURRENCY));
        } else {
          if (!note) throw new PoError("Give a reason for rejecting the PO.");
          await tx.update(purchaseOrders).set({ status: "Rejected", rejectionReason: note }).where(where);
          await logEvent(tx, companyId, id, actor, "Rejected", note);
        }
        break;
      }
      case "recall":
        if (!canManage(actor, po.createdById) && po.approvedById !== actor.id) {
          throw new PoError("Only the person who raised or approved this PO, or a Manager/Admin, can recall it.", 403);
        }
        await tx.update(purchaseOrders).set({
          status: "Draft", approvedById: null, approvedAt: null, submittedAt: null,
          exchangeRate: null, rateDate: null, rateSource: null, totalHome: null,
        }).where(where);
        await logEvent(tx, companyId, id, actor, "Recalled (approval cleared)", note);
        break;
      case "amend": {
        // Only whoever raised the PO can change it once approved, and it must be approved again.
        if (po.createdById === null || po.createdById !== actor.id) {
          throw new PoError("Only the person who raised this PO can amend it after approval.", 403);
        }
        const [{ received }] = await tx.select({ received: sql<number>`coalesce(sum(${purchaseOrderLines.quantityReceived}), 0)::int` })
          .from(purchaseOrderLines).where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)));
        if (Number(received) > 0) throw new PoError("Goods have already been delivered against this PO, so it can't be amended. Raise a new PO for anything extra.", 409);
        const wasSent = po.status === "Awaiting Delivery";
        await tx.update(purchaseOrders).set({
          status: "Draft", approvedById: null, approvedAt: null, submittedAt: null, sentById: null, sentAt: null,
          exchangeRate: null, rateDate: null, rateSource: null, totalHome: null,
        }).where(where);
        await logEvent(tx, companyId, id, actor, "Amending: back to Draft, approval cleared",
          [wasSent ? "It had already been sent to the supplier: send the amended PO again once it's approved" : null, note].filter(Boolean).join(" · ") || null);
        break;
      }
      case "send":
        mustManage(po, actor);
        await tx.update(purchaseOrders).set({ status: "Awaiting Delivery", sentById: actor.id, sentAt: new Date() }).where(where);
        await logEvent(tx, companyId, id, actor, "Sent to supplier", note);
        break;
      case "close": {
        if (!isPrivilegedRole(actor.role)) throw new PoError("Only a Manager or Admin can close a PO short.", 403);
        await tx.update(purchaseOrderLines).set({
          quantityCancelled: sql`${purchaseOrderLines.quantity} - ${purchaseOrderLines.quantityReceived}`,
        }).where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)));
        await tx.update(purchaseOrders).set({ status: "Closed" }).where(where);
        await logEvent(tx, companyId, id, actor, "Closed short (outstanding quantities cancelled)", note);
        break;
      }
      case "invoiced": {
        mustManage(po, actor);
        const lines = await lineInvoicing(tx, companyId, id);
        if (!lines.some((l) => l.quantityReceived > 0)) throw new PoError("Nothing was delivered on this PO, so there is nothing to invoice.");
        const problem = invoiceProblem(lines);
        if (problem) throw new PoError(problem, 409);
        await tx.update(purchaseOrders).set({ status: "Fully Invoiced", fullyInvoicedAt: new Date(), fullyInvoicedBy: actor.name }).where(where);
        const [{ total }] = await tx.select({ total: sql<string>`coalesce(sum(${supplierInvoices.total}), 0)` }).from(supplierInvoices)
          .where(and(eq(supplierInvoices.companyId, companyId), eq(supplierInvoices.poId, id)));
        await logEvent(tx, companyId, id, actor, "Marked fully invoiced", `${formatMoney(total, po.currency)} invoiced (inc. VAT)${note ? ` · ${note}` : ""}`);
        break;
      }
      case "reopenInvoicing": {
        if (!isPrivilegedRole(actor.role)) throw new PoError("Only a Manager or Admin can reopen invoicing.", 403);
        const lines = await tx.select().from(purchaseOrderLines)
          .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)));
        const status = lines.some((l) => l.quantityCancelled > 0) ? "Closed" : "Fully Delivered";
        await tx.update(purchaseOrders).set({ status, fullyInvoicedAt: null, fullyInvoicedBy: null }).where(where);
        await logEvent(tx, companyId, id, actor, "Reopened for invoicing", note);
        break;
      }
      case "cancel": {
        mustManage(po, actor);
        if (!note) throw new PoError("Give a reason for cancelling the PO.");
        await tx.update(purchaseOrderLines).set({ quantityCancelled: sql`${purchaseOrderLines.quantity}` })
          .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)));
        await tx.update(purchaseOrders).set({ status: "Cancelled" }).where(where);
        await logEvent(tx, companyId, id, actor, "Cancelled", note);
        break;
      }
    }
    return getPoIn(tx, companyId, id);
  });
}

// ------------------------------------------------------------------ goods receipt

export function receiveGoods(companyId: number, id: string, input: GoodsReceiptInput, actor: PoActor) {
  return db.transaction(async (tx) => {
    const po = await lockPo(tx, companyId, id);
    allow(po, "receive");
    const lines = await tx.select().from(purchaseOrderLines)
      .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)))
      .orderBy(asc(purchaseOrderLines.lineNo))
      .for("update");
    const byId = new Map(lines.map((l) => [l.id, l]));
    const seen = new Set<number>();
    for (const r of input.lines) {
      const line = byId.get(r.lineId);
      if (!line) throw new PoError(`Line ${r.lineId} isn't on ${id}`);
      if (seen.has(r.lineId)) throw new PoError(`Line ${line.lineNo} is listed twice`);
      seen.add(r.lineId);
      const left = outstanding(line);
      if (r.quantity > left) {
        throw new PoError(`Line ${line.lineNo} (${line.description}): only ${left} outstanding. Receiving more than ordered isn't allowed; amend the PO instead.`);
      }
    }

    // Valued at the rate on the day the goods arrive (stock is held in the home currency).
    const binIds = await knownBins(tx, companyId, input.lines.map((l) => l.binId));
    for (const r of input.lines) {
      if (r.binId && !binIds.has(r.binId)) throw new PoError(`Bin ${r.binId} not found`);
    }

    const q = await resolveRate(tx, po.currency, actor, input.exchangeRate);
    const deliveryNote = input.deliveryNote?.trim() || null;
    const [receipt] = await tx.insert(goodsReceipts).values({
      companyId, poId: id, receivedBy: actor.name, deliveryNote,
      exchangeRate: q.rate.toFixed(8), rateDate: q.rateDate, rateSource: q.source,
    }).returning();

    const summary: string[] = [];
    for (const r of input.lines) {
      const line = byId.get(r.lineId)!;
      let transactionId: string | null = null;
      let binId: string | null = null;
      if (line.partId) {
        binId = r.binId || line.binId || null;
        // Goods go into the line's store room; a bin chosen at delivery must be in it.
        const binRoom = binId ? await roomOfBin(tx, companyId, binId).catch(() => null) : null;
        if (binId && !binRoom) throw new PoError(`Bin ${binId} not found`);
        if (binId && line.storeRoomId && binRoom !== line.storeRoomId) {
          throw new PoError(`Line ${line.lineNo}: bin ${binId} isn't in the store room this line replenishes (${line.storeRoomId})`);
        }
        const storeRoomId = line.storeRoomId ?? binRoom ?? null;
        // A part with no store room yet takes the bin's; one already in the room records the bin.
        await adoptBin(tx, companyId, line.partId, binId);
        const unitPrice = Number(line.unitPrice);
        const txn = await recordMovement(tx, companyId, {
          partId: line.partId, type: "Purchase Order", quantity: r.quantity, unitCost: toHome(unitPrice, q.rate),
          poId: id, jobId: po.jobId ?? undefined, storeRoomId,
          reference: [id, deliveryNote, binId ? `bin ${binId}` : null].filter(Boolean).join(" / "),
        }, actor, po.currency === HOME_CURRENCY ? undefined : { currency: po.currency, originalUnitCost: unitPrice, exchangeRate: q.rate });
        transactionId = txn.id;
      }
      await tx.insert(goodsReceiptLines).values({ companyId, receiptId: receipt.id, poLineId: line.id, quantity: r.quantity, transactionId, binId });
      line.quantityReceived += r.quantity;
      await tx.update(purchaseOrderLines).set({ quantityReceived: line.quantityReceived }).where(eq(purchaseOrderLines.id, line.id));
      summary.push(`line ${line.lineNo}: ${r.quantity}${binId ? ` into ${binId}` : ""}`);
    }

    const status = statusAfterReceipt(lines);
    await tx.update(purchaseOrders).set({ status })
      .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)));
    const rate = po.currency === HOME_CURRENCY ? "" : ` · valued at ${rateText(po.currency, q)}`;
    await logEvent(tx, companyId, id, actor, status === "Fully Delivered" ? "Delivery booked in: fully delivered" : "Delivery booked in: partial delivery",
      `${summary.join(", ")}${deliveryNote ? ` · delivery note ${deliveryNote}` : ""}${rate}`);
    return getPoIn(tx, companyId, id);
  });
}

// ------------------------------------------------------------------ invoices

async function lineInvoicing(tx: Tx, companyId: number, poId: string) {
  const lines = await tx.select().from(purchaseOrderLines)
    .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, poId)))
    .orderBy(asc(purchaseOrderLines.lineNo));
  const invoiced = lines.length === 0 ? [] : await tx.select({
    poLineId: supplierInvoiceLines.poLineId, qty: sql<number>`sum(${supplierInvoiceLines.quantity})::int`,
  }).from(supplierInvoiceLines)
    .where(and(eq(supplierInvoiceLines.companyId, companyId), inArray(supplierInvoiceLines.poLineId, lines.map((l) => l.id))))
    .groupBy(supplierInvoiceLines.poLineId);
  const byLine = new Map(invoiced.map((r) => [r.poLineId, Number(r.qty)]));
  return lines.map((l) => ({ ...l, quantityInvoiced: byLine.get(l.id) ?? 0 }));
}

/** Enters a supplier invoice. Only delivered quantities can be invoiced. */
export function addInvoice(companyId: number, id: string, input: SupplierInvoiceInput, actor: PoActor) {
  return db.transaction(async (tx) => {
    const po = await lockPo(tx, companyId, id);
    allow(po, "invoice");
    mustManage(po, actor);
    const invoiceNumber = input.invoiceNumber.trim();
    const [dupe] = await tx.select({ id: supplierInvoices.id }).from(supplierInvoices)
      .where(and(eq(supplierInvoices.companyId, companyId), eq(supplierInvoices.poId, id), sql`lower(${supplierInvoices.invoiceNumber}) = ${invoiceNumber.toLowerCase()}`));
    if (dupe) throw new PoError(`Invoice ${invoiceNumber} is already entered on ${id}.`, 409);

    let deliveryNote = input.deliveryNote?.trim() || null;
    if (input.receiptId) {
      const [receipt] = await tx.select().from(goodsReceipts)
        .where(and(eq(goodsReceipts.companyId, companyId), eq(goodsReceipts.poId, id), eq(goodsReceipts.id, input.receiptId)));
      if (!receipt) throw new PoError("That delivery isn't on this PO.");
      deliveryNote = deliveryNote ?? receipt.deliveryNote;
    }

    const lines = await lineInvoicing(tx, companyId, id);
    const byId = new Map(lines.map((l) => [l.id, l]));
    const seen = new Set<number>();
    let net = 0;
    for (const r of input.lines) {
      const line = byId.get(r.lineId);
      if (!line) throw new PoError(`Line ${r.lineId} isn't on ${id}`);
      if (seen.has(r.lineId)) throw new PoError(`Line ${line.lineNo} is listed twice`);
      seen.add(r.lineId);
      const left = line.quantityReceived - line.quantityInvoiced;
      if (r.quantity > left) {
        throw new PoError(`Line ${line.lineNo} (${line.description}): only ${left} delivered and not yet invoiced. Book the delivery in first.`);
      }
      net += r.quantity * Number(r.unitPrice);
    }
    net = round2(net);
    const vat = round2(Number(input.vat ?? 0));
    const [invoice] = await tx.insert(supplierInvoices).values({
      companyId, poId: id, invoiceNumber, invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null,
      deliveryNote, receiptId: input.receiptId ?? null, currency: po.currency,
      net: net.toFixed(2), vat: vat.toFixed(2), total: round2(net + vat).toFixed(2),
      notes: input.notes?.trim() || null, enteredBy: actor.name,
    }).returning();
    await tx.insert(supplierInvoiceLines).values(input.lines.map((r) => ({
      companyId, invoiceId: invoice.id, poLineId: r.lineId, quantity: r.quantity, unitPrice: Number(r.unitPrice).toFixed(4),
    })));
    const poValue = round2(input.lines.reduce((sum, r) => sum + r.quantity * Number(byId.get(r.lineId)!.unitPrice), 0));
    const variance = round2(net - poValue);
    await logEvent(tx, companyId, id, actor, `Invoice ${invoiceNumber} entered`,
      `${formatMoney(net, po.currency)} + VAT ${formatMoney(vat, po.currency)}${deliveryNote ? ` · delivery note ${deliveryNote}` : ""}`
      + (variance !== 0 ? ` · ${variance > 0 ? "over" : "under"} PO price by ${formatMoney(Math.abs(variance), po.currency)}` : ""));
    return getPoIn(tx, companyId, id);
  });
}

/** Removes an invoice entered in error (not once the PO is marked fully invoiced). */
export function deleteInvoice(companyId: number, id: string, invoiceId: number, actor: PoActor) {
  return db.transaction(async (tx) => {
    const po = await lockPo(tx, companyId, id);
    if (po.status === "Fully Invoiced") throw new PoError("Reopen invoicing on this PO before removing an invoice.", 409);
    mustManage(po, actor);
    const [deleted] = await tx.delete(supplierInvoices)
      .where(and(eq(supplierInvoices.companyId, companyId), eq(supplierInvoices.poId, id), eq(supplierInvoices.id, invoiceId)))
      .returning();
    if (!deleted) throw new PoError("Invoice not found", 404);
    await logEvent(tx, companyId, id, actor, `Invoice ${deleted.invoiceNumber} removed`, formatMoney(deleted.total, deleted.currency));
    return getPoIn(tx, companyId, id);
  });
}

/** Every supplier invoice, newest first, with its PO's supplier and status. */
export async function listInvoices(companyId: number) {
  const rows = await db.select({
    id: supplierInvoices.id, poId: supplierInvoices.poId, invoiceNumber: supplierInvoices.invoiceNumber,
    invoiceDate: supplierInvoices.invoiceDate, dueDate: supplierInvoices.dueDate, deliveryNote: supplierInvoices.deliveryNote,
    currency: supplierInvoices.currency, net: supplierInvoices.net, vat: supplierInvoices.vat, total: supplierInvoices.total,
    enteredBy: supplierInvoices.enteredBy, enteredAt: supplierInvoices.enteredAt,
    vendor: purchaseOrders.vendor, supplierId: purchaseOrders.supplierId, poStatus: purchaseOrders.status,
  }).from(supplierInvoices)
    .innerJoin(purchaseOrders, and(eq(purchaseOrders.companyId, supplierInvoices.companyId), eq(purchaseOrders.id, supplierInvoices.poId)))
    .where(eq(supplierInvoices.companyId, companyId));
  return rows.sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.id - a.id);
}

// ------------------------------------------------------------------ reading

async function getPoIn(q: typeof db | Tx, companyId: number, id: string) {
  const [po] = await q.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)));
  if (!po) throw new PoError(`PO ${id} not found`, 404);
  const lines = await q.select().from(purchaseOrderLines)
    .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.poId, id)))
    .orderBy(asc(purchaseOrderLines.lineNo));
  const receipts = await q.select().from(goodsReceipts)
    .where(and(eq(goodsReceipts.companyId, companyId), eq(goodsReceipts.poId, id)))
    .orderBy(asc(goodsReceipts.receivedAt));
  const receiptLines = receipts.length === 0 ? [] : await q.select().from(goodsReceiptLines)
    .where(inArray(goodsReceiptLines.receiptId, receipts.map((r) => r.id)));
  const invoices = await q.select().from(supplierInvoices)
    .where(and(eq(supplierInvoices.companyId, companyId), eq(supplierInvoices.poId, id)))
    .orderBy(asc(supplierInvoices.invoiceDate), asc(supplierInvoices.id));
  const invoiceLines = invoices.length === 0 ? [] : await q.select().from(supplierInvoiceLines)
    .where(inArray(supplierInvoiceLines.invoiceId, invoices.map((i) => i.id)));
  const invoicedByLine = new Map<number, number>();
  for (const il of invoiceLines) invoicedByLine.set(il.poLineId, (invoicedByLine.get(il.poLineId) ?? 0) + il.quantity);
  const events = await q.select().from(poEvents)
    .where(and(eq(poEvents.companyId, companyId), eq(poEvents.poId, id)))
    .orderBy(asc(poEvents.at), asc(poEvents.id));
  const people = await q.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, companyId));
  const nameOf = (uid: number | null) => (uid === null ? null : people.find((p) => p.id === uid)?.name ?? null);
  return {
    ...po,
    homeCurrency: HOME_CURRENCY,
    createdByName: nameOf(po.createdById),
    approvedByName: nameOf(po.approvedById),
    sentByName: nameOf(po.sentById),
    lines: lines.map((l) => {
      const quantityInvoiced = invoicedByLine.get(l.id) ?? 0;
      return { ...l, outstanding: outstanding(l), deliveryStatus: lineDeliveryStatus(l), quantityInvoiced, toInvoice: Math.max(0, l.quantityReceived - quantityInvoiced) };
    }),
    receipts: receipts.map((r) => ({ ...r, lines: receiptLines.filter((rl) => rl.receiptId === r.id) })),
    invoices: invoices.map((i) => ({ ...i, lines: invoiceLines.filter((il) => il.invoiceId === i.id) })),
    invoicedNet: round2(invoices.reduce((sum, i) => sum + Number(i.net), 0)),
    invoicedTotal: round2(invoices.reduce((sum, i) => sum + Number(i.total), 0)),
    receivedValue: round2(lines.reduce((sum, l) => sum + l.quantityReceived * Number(l.unitPrice), 0)),
    events,
  };
}

export function getPo(companyId: number, id: string) {
  return getPoIn(db, companyId, id);
}

/** All POs with delivery progress, newest first. */
export async function listPos(companyId: number) {
  const pos = await db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, companyId));
  const progress = await db.select({
    poId: purchaseOrderLines.poId,
    ordered: sql<number>`sum(${purchaseOrderLines.quantity})::int`,
    received: sql<number>`sum(${purchaseOrderLines.quantityReceived})::int`,
    cancelled: sql<number>`sum(${purchaseOrderLines.quantityCancelled})::int`,
  }).from(purchaseOrderLines).where(eq(purchaseOrderLines.companyId, companyId)).groupBy(purchaseOrderLines.poId);
  const byPo = new Map(progress.map((p) => [p.poId, p]));
  const invoiced = await db.select({
    poId: supplierInvoices.poId, total: sql<string>`sum(${supplierInvoices.total})`, count: sql<number>`count(*)::int`,
  }).from(supplierInvoices).where(eq(supplierInvoices.companyId, companyId)).groupBy(supplierInvoices.poId);
  const invByPo = new Map(invoiced.map((i) => [i.poId, i]));
  return pos
    .map((po) => ({
      ...po, homeCurrency: HOME_CURRENCY, ordered: byPo.get(po.id)?.ordered ?? 0, received: byPo.get(po.id)?.received ?? 0, cancelled: byPo.get(po.id)?.cancelled ?? 0,
      invoiceCount: Number(invByPo.get(po.id)?.count ?? 0), invoicedTotal: Number(invByPo.get(po.id)?.total ?? 0),
    }))
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) || b.id.localeCompare(a.id));
}

/** Quantity on order per part and store room (`partId@storeRoomId`): outstanding on open POs. */
export async function onOrderByPartRoom(companyId: number): Promise<Map<string, number>> {
  const rows = await db.select({
    partId: purchaseOrderLines.partId, storeRoomId: purchaseOrderLines.storeRoomId,
    qty: sql<number>`sum(${purchaseOrderLines.quantity} - ${purchaseOrderLines.quantityReceived} - ${purchaseOrderLines.quantityCancelled})::int`,
  }).from(purchaseOrderLines)
    .innerJoin(purchaseOrders, and(eq(purchaseOrders.companyId, purchaseOrderLines.companyId), eq(purchaseOrders.id, purchaseOrderLines.poId)))
    .where(and(eq(purchaseOrderLines.companyId, companyId), inArray(purchaseOrders.status, [...PO_OPEN_STATUSES]), sql`${purchaseOrderLines.partId} is not null and ${purchaseOrderLines.storeRoomId} is not null`))
    .groupBy(purchaseOrderLines.partId, purchaseOrderLines.storeRoomId);
  return new Map(rows.map((r) => [`${r.partId}@${r.storeRoomId}`, Number(r.qty)]));
}

/** Quantity on order per part: outstanding on POs that are still open. */
export async function onOrderByPart(companyId: number): Promise<Map<string, number>> {
  const rows = await db.select({
    partId: purchaseOrderLines.partId,
    qty: sql<number>`sum(${purchaseOrderLines.quantity} - ${purchaseOrderLines.quantityReceived} - ${purchaseOrderLines.quantityCancelled})::int`,
  }).from(purchaseOrderLines)
    .innerJoin(purchaseOrders, and(eq(purchaseOrders.companyId, purchaseOrderLines.companyId), eq(purchaseOrders.id, purchaseOrderLines.poId)))
    .where(and(eq(purchaseOrderLines.companyId, companyId), inArray(purchaseOrders.status, [...PO_OPEN_STATUSES]), sql`${purchaseOrderLines.partId} is not null`))
    .groupBy(purchaseOrderLines.partId);
  return new Map(rows.filter((r) => r.partId).map((r) => [r.partId!, Number(r.qty)]));
}

// ------------------------------------------------------------------ reorder

export async function reorderSuggestions(companyId: number) {
  const onOrder = await onOrderByPart(companyId);
  const parts = await db.select().from(inventory).where(eq(inventory.companyId, companyId));
  const supplierRows = await db.select().from(suppliers).where(eq(suppliers.companyId, companyId));
  const supplierById = new Map(supplierRows.map((s) => [s.id, s]));
  const today = ukToday();
  const rateCache = new Map<string, RateQuote | null>();
  const out = [];
  // Parts held in store rooms are judged per store room (that room's stock, minimum and orders).
  const rooms = await listPartStock(companyId);
  const roomsOfPart = new Map<string, typeof rooms>();
  for (const r of rooms) roomsOfPart.set(r.partId, [...(roomsOfPart.get(r.partId) ?? []), r]);
  const onOrderRoom = await onOrderByPartRoom(companyId);
  type Need = { stock: number; minStock: number; reorderQty: number | null; ordered: number; storeRoomId: string | null; storeRoomName: string | null };
  for (const p of parts) {
    const held = roomsOfPart.get(p.id) ?? [];
    const needs: Need[] = held.length
      ? held.map((r) => ({ stock: r.stock, minStock: r.minStock, reorderQty: r.reorderQty ?? p.reorderQty, ordered: onOrderRoom.get(`${p.id}@${r.storeRoomId}`) ?? 0, storeRoomId: r.storeRoomId, storeRoomName: r.storeRoomName }))
      : [{ stock: p.stock, minStock: p.minStock, reorderQty: p.reorderQty, ordered: onOrder.get(p.id) ?? 0, storeRoomId: null, storeRoomName: null }];
    for (const need of needs) {
    const ordered = need.ordered;
    if (need.minStock <= 0 || need.stock + ordered > need.minStock) continue;
    const supplier = p.primarySupplierId ? supplierById.get(p.primarySupplierId) : undefined;
    const currency = supplier?.currency ?? HOME_CURRENCY;
    if (!rateCache.has(currency)) rateCache.set(currency, await quoteRate(db, currency, today));
    const q = rateCache.get(currency);
    const homeCost = p.unitCost === null ? null : Number(p.unitCost);
    out.push({
      partId: p.id, name: p.name, category: p.category, unit: p.unit,
      storeRoomId: need.storeRoomId, storeRoomName: need.storeRoomName,
      stock: need.stock, onOrder: ordered, minStock: need.minStock, reorderQty: need.reorderQty,
      suggestedQty: suggestedQuantity({ stock: need.stock, onOrder: ordered, minStock: need.minStock, reorderQty: need.reorderQty }),
      supplierId: supplier?.id ?? null, supplierName: supplier?.name ?? null, supplierStatus: supplier?.status ?? null, currency,
      unitCostHome: homeCost,
      /** Price in the supplier's currency (home cost converted at today's rate), if known. */
      unitPrice: homeCost === null ? null : q ? Math.round((homeCost / q.rate) * 10000) / 10000 : null,
      leadTime: supplier?.leadTimeDays ?? p.leadTime ?? null,
    });
    }
  }
  return out.sort((a, b) => (a.supplierName ?? "~").localeCompare(b.supplierName ?? "~") || a.partId.localeCompare(b.partId));
}

/** Creates one Draft PO per primary supplier from the selected reorder lines. */
export function createFromReorder(companyId: number, items: { partId: string; quantity: number; storeRoomId?: string | null }[], actor: PoActor) {
  return db.transaction(async (tx) => {
    const ids = Array.from(new Set(items.map((i) => i.partId)));
    const parts = await tx.select().from(inventory).where(and(eq(inventory.companyId, companyId), inArray(inventory.id, ids)));
    const byId = new Map(parts.map((p) => [p.id, p]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw new PoError(`Part(s) not found: ${missing.join(", ")}`);
    const noSupplier = parts.filter((p) => !p.primarySupplierId).map((p) => p.id);
    if (noSupplier.length) throw new PoError(`Set a primary supplier first for: ${noSupplier.join(", ")}`);
    const supplierIds = Array.from(new Set(parts.map((p) => p.primarySupplierId!)));
    const notApproved = await tx.select({ name: suppliers.name, status: suppliers.status }).from(suppliers)
      .where(and(eq(suppliers.companyId, companyId), inArray(suppliers.id, supplierIds), sql`${suppliers.status} <> 'Approved'`));
    if (notApproved.length) {
      throw new PoError(`These suppliers aren't approved yet, so no PO can be raised to them: ${notApproved.map((s) => `${s.name} (${s.status})`).join(", ")}`, 409);
    }

    const groups = new Map<string, { partId: string; quantity: number; storeRoomId?: string | null }[]>();
    for (const item of items) {
      const supplierId = byId.get(item.partId)!.primarySupplierId!;
      if (!groups.has(supplierId)) groups.set(supplierId, []);
      groups.get(supplierId)!.push(item);
    }
    const created: string[] = [];
    const today = ukToday();
    for (const [supplierId, group] of Array.from(groups)) {
      const [supplier] = await tx.select().from(suppliers).where(and(eq(suppliers.companyId, companyId), eq(suppliers.id, supplierId)));
      const currency = supplier?.currency ?? HOME_CURRENCY;
      const q = await quoteRate(tx, currency, today);
      const lines = group.map((i) => {
        const cost = byId.get(i.partId)!.unitCost;
        const price = cost === null || !q ? 0 : Math.round((Number(cost) / q.rate) * 10000) / 10000;
        return { partId: i.partId, quantity: i.quantity, unitPrice: price, storeRoomId: i.storeRoomId ?? null };
      });
      created.push(await createInTx(tx, companyId, { supplierId, currency, lines } as PoDraftInput, actor, `Created from reorder suggestions (${lines.length} line(s))`));
    }
    return { created };
  });
}

export type PoDetail = Awaited<ReturnType<typeof getPo>>;
export type PoLineView = PurchaseOrderLine & { outstanding: number; deliveryStatus: string };
