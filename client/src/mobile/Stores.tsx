/**
 * Mobile store rooms: each store room's parts and stock, ticking items to replenish (one PO per
 * supplier, new or added to your own PO that isn't approved yet), and the store room filter
 * used when looking up stock.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useInventory, usePartStock, useStoreRooms, useSuppliers, type PartStockRow } from "@/hooks/use-data";
import { useCurrentUser } from "@/hooks/use-auth";
import { suggestQty } from "@/components/ReplenishDialog";
import { invalidatePurchasing } from "@/components/po";
import { cn } from "@/lib/utils";
import { Btn, Card, Chip, Empty, Icon, Screen, Sheet, Spinner, TopBar, enc, inputCls, post, refreshMobile, useRun } from "./ui";
import type { InventoryItem, StoreRoom, Supplier } from "@shared/schema";

const isLowRow = (r: PartStockRow) => r.stock <= 0 || (r.minStock > 0 && r.stock < r.minStock);

/* --------------------------------------------------------------- filter (used by the stock list) */

/** Tick boxes per store room plus Select all. `null` = every store room. */
export function RoomFilterSheet({ open, onClose, value, onChange }: {
  open: boolean; onClose: () => void; value: string[] | null; onChange: (ids: string[] | null) => void;
}) {
  const { data: roomsData = [] } = useStoreRooms();
  const rooms = roomsData as StoreRoom[];
  const chosen = value ?? rooms.map((r) => r.id);
  const all = chosen.length === rooms.length;
  const set = (ids: string[]) => onChange(ids.length === rooms.length ? null : ids);
  const row = "flex items-center gap-3 min-h-12 px-1 text-left w-full";
  const box = (on: boolean) => cn("size-6 rounded-md border-2 flex items-center justify-center shrink-0", on ? "bg-[#1E2B5F] border-[#1E2B5F] text-white" : "border-[#C7D3E0]");
  return (
    <Sheet open={open} onClose={onClose} title="Store rooms">
      <div className="flex flex-col">
        <button type="button" role="checkbox" aria-checked={all} className={cn(row, "font-semibold border-b border-[#E5EAF0] pb-2 mb-1")} onClick={() => set(all ? [] : rooms.map((r) => r.id))}>
          <span className={box(all)}>{all && <Icon name="check" className="size-4" strokeWidth={3} />}</span> Select all
        </button>
        {rooms.map((r) => {
          const on = chosen.includes(r.id);
          return (
            <button key={r.id} type="button" role="checkbox" aria-checked={on} className={row}
              onClick={() => set(on ? chosen.filter((x) => x !== r.id) : [...chosen, r.id])}>
              <span className={box(on)}>{on && <Icon name="check" className="size-4" strokeWidth={3} />}</span>
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="font-mono text-xs text-[#4B5E73]">{r.id}</span>
            </button>
          );
        })}
        {chosen.length === 0 && <p className="text-sm text-red-700 mt-2">Tick at least one store room.</p>}
        <Btn className="h-12 mt-3" onClick={onClose} disabled={chosen.length === 0}>Show stock</Btn>
      </div>
    </Sheet>
  );
}

/* --------------------------------------------------------------- list */

export function StoresList() {
  const { data: roomsData = [], isLoading } = useStoreRooms();
  const { data: rows = [] } = usePartStock();
  const rooms = roomsData as StoreRoom[];
  return (
    <Screen header={<TopBar title="Store rooms" sub={`${rooms.length} store room${rooms.length === 1 ? "" : "s"}`} back="/m/stock" />}>
      <div className="p-4 flex flex-col gap-2.5">
        {isLoading ? <Spinner /> : rooms.length === 0 ? <Empty icon="box" title="No store rooms yet" /> : rooms.map((room) => {
          const held = rows.filter((r) => r.storeRoomId === room.id);
          const low = held.filter(isLowRow).length;
          return (
            <Link key={room.id} href={`/m/stores/${enc(room.id)}`} className="bg-white rounded-2xl px-4 py-3 flex items-center gap-3 min-h-16 active:bg-[#F9FAFB]">
              <span className="size-10 rounded-xl bg-[#EEF1F8] flex items-center justify-center"><Icon name="box" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold truncate">{room.name}</span>
                <span className="block text-xs text-[#4B5E73]">{held.length} part{held.length === 1 ? "" : "s"}</span>
              </span>
              {low > 0 ? <Chip tone="amber">{low} low</Chip> : <Chip tone="green">OK</Chip>}
            </Link>
          );
        })}
      </div>
    </Screen>
  );
}

/* --------------------------------------------------------------- one store room */

export function StoreRoomPage() {
  const { id: raw } = useParams<{ id: string }>();
  const id = decodeURIComponent(raw ?? "");
  const { data: roomsData = [] } = useStoreRooms();
  const { data: rows = [], isLoading } = usePartStock();
  const { data: partsData = [] } = useInventory();
  const room = (roomsData as StoreRoom[]).find((r) => r.id === id);
  const parts = partsData as InventoryItem[];
  const partById = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const held = rows.filter((r) => r.storeRoomId === id)
    .sort((a, b) => Number(isLowRow(b)) - Number(isLowRow(a)) || a.partId.localeCompare(b.partId));
  const [lowOnly, setLowOnly] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [replenishing, setReplenishing] = useState(false);
  const shown = held.filter((r) => !lowOnly || isLowRow(r));
  const pickedRows = held.filter((r) => picked[r.partId]);
  const lowRows = held.filter(isLowRow);

  return (
    <Screen header={<TopBar title={room?.name ?? "Store room"} sub={room ? `${held.length} parts · ${lowRows.length} low` : undefined} back="/m/stores" />}
      footer={pickedRows.length > 0 ? (
        <div className="grid grid-cols-[auto_1fr] gap-2.5">
          <Btn variant="outline" className="h-[52px]" onClick={() => setPicked({})}>Clear</Btn>
          <Btn className="h-[52px]" onClick={() => setReplenishing(true)}><Icon name="cart" /> Replenish {pickedRows.length}</Btn>
        </div>
      ) : undefined}>
      <div className="p-4 flex flex-col gap-2.5">
        <div className="flex gap-2 flex-wrap">
          <button type="button" aria-pressed={lowOnly} onClick={() => setLowOnly(!lowOnly)} className={cn("min-h-9 px-3 rounded-full text-sm font-semibold", lowOnly ? "bg-[#1E2B5F] text-white" : "bg-white")}>Low stock {lowRows.length}</button>
          <button type="button" disabled={lowRows.length === 0} onClick={() => setPicked((x) => ({ ...x, ...Object.fromEntries(lowRows.map((r) => [r.partId, true])) }))}
            className="min-h-9 px-3 rounded-full text-sm font-semibold bg-white disabled:opacity-50">Tick low stock</button>
          <button type="button" disabled={shown.length === 0} onClick={() => {
            const all = shown.every((r) => picked[r.partId]);
            setPicked((x) => ({ ...x, ...Object.fromEntries(shown.map((r) => [r.partId, !all])) }));
          }} className="min-h-9 px-3 rounded-full text-sm font-semibold bg-white disabled:opacity-50">
            {shown.length > 0 && shown.every((r) => picked[r.partId]) ? "Untick all" : "Tick all"}
          </button>
        </div>
        {isLoading ? <Spinner /> : shown.length === 0 ? <Empty icon="box" title={lowOnly ? "Nothing low here" : "No parts kept here yet"} /> : shown.map((r) => {
          const part = partById.get(r.partId);
          const on = !!picked[r.partId];
          return (
            <div key={r.partId} className={cn("bg-white rounded-2xl flex items-center gap-1 min-h-16 border-2", on ? "border-[#F28C28]" : "border-transparent")}>
              <button type="button" role="checkbox" aria-checked={on} aria-label={`Replenish ${part?.name ?? r.partId}`}
                onClick={() => setPicked((x) => ({ ...x, [r.partId]: !on }))} className="size-14 flex items-center justify-center shrink-0">
                <span className={cn("size-6 rounded-md border-2 flex items-center justify-center", on ? "bg-[#1E2B5F] border-[#1E2B5F] text-white" : "border-[#C7D3E0]")}>
                  {on && <Icon name="check" className="size-4" strokeWidth={3} />}
                </span>
              </button>
              <Link href={`/m/part/${enc(r.partId)}`} className="min-w-0 flex-1 flex items-center gap-3 pr-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold truncate">{part?.name ?? r.partId}</span>
                  <span className="block text-xs text-[#4B5E73] truncate"><span className="font-mono">{r.partId}</span>{r.binId ? ` · ${r.binId}` : ""}{r.minStock ? ` · min ${r.minStock}` : ""}</span>
                </span>
                <span className={cn("text-sm font-semibold whitespace-nowrap", r.stock <= 0 ? "text-red-700" : isLowRow(r) ? "text-[#B45309]" : "")}>{r.stock} {part?.unit}</span>
              </Link>
            </div>
          );
        })}
      </div>
      <ReplenishSheet open={replenishing} onClose={() => setReplenishing(false)} rows={pickedRows} partById={partById} onDone={() => setPicked({})} />
    </Screen>
  );
}

/* --------------------------------------------------------------- replenish */

type PoListItem = { id: string; supplierId: string | null; status: string; createdById: number | null };

function ReplenishSheet({ open, onClose, rows, partById, onDone }: {
  open: boolean; onClose: () => void; rows: PartStockRow[]; partById: Map<string, InventoryItem>; onDone: () => void;
}) {
  const [, navigate] = useLocation();
  const { data: me } = useCurrentUser();
  const { data: suppliersData = [] } = useSuppliers();
  const suppliers = suppliersData as Supplier[];
  const { data: onOrder = {} } = useQuery<Record<string, number>>({ queryKey: ["/api/purchasing/on-order-rooms"], enabled: open });
  const { data: pos = [] } = useQuery<PoListItem[]>({ queryKey: ["/api/purchase-orders"], enabled: open });
  const [qty, setQty] = useState<Record<string, number>>({});
  const [dest, setDest] = useState<Record<string, string>>({});
  const { busy, run } = useRun();
  useEffect(() => { if (open) { setQty({}); setDest({}); } }, [open]);

  const key = (r: PartStockRow) => `${r.partId}@${r.storeRoomId}`;
  const qtyOf = (r: PartStockRow) => qty[key(r)] ?? suggestQty(r, partById.get(r.partId), onOrder[key(r)] ?? 0);
  const groups = useMemo(() => {
    const m = new Map<string, { supplier: Supplier | null; rows: PartStockRow[] }>();
    for (const r of rows) {
      const s = suppliers.find((x) => x.id === partById.get(r.partId)?.primarySupplierId) ?? null;
      const k = s?.id ?? "";
      if (!m.has(k)) m.set(k, { supplier: s, rows: [] });
      m.get(k)!.rows.push(r);
    }
    return Array.from(m.values()).sort((a, b) => (a.supplier?.name ?? "~").localeCompare(b.supplier?.name ?? "~"));
  }, [rows, suppliers, partById]);

  // Suppliers still awaiting Procurement approval (or rejected) can't be ordered from yet.
  const usable = (x: Supplier | null) => !!x && x.status === "Approved";
  const go = async () => {
    const item = (r: PartStockRow) => ({ partId: r.partId, storeRoomId: r.storeRoomId, quantity: qtyOf(r) });
    const ids = await run(async () => {
      const out: string[] = [];
      const fresh: PartStockRow[] = [];
      for (const g of groups) {
        if (!g.supplier || !usable(g.supplier)) continue;
        const gr = g.rows.filter((r) => qtyOf(r) > 0);
        if (!gr.length) continue;
        const target = dest[g.supplier.id] ?? "new";
        if (target === "new") fresh.push(...gr);
        else { await post(`/api/purchase-orders/${enc(target)}/add-lines`, { items: gr.map(item) }); out.push(target); }
      }
      if (fresh.length) {
        const res = await post("/api/purchasing/reorder", { items: fresh.map(item) }) as { created: string[] } | null;
        out.push(...(res?.created ?? []));
      }
      return out;
    });
    if (ids) {
      invalidatePurchasing();
      refreshMobile();
      onDone();
      onClose();
      // POs are finished (prices, submitting) on the full site.
      if (ids.length === 1) navigate(`/purchase-orders/${enc(ids[0])}`);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Replenish">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[#4B5E73]">One PO per supplier: a new draft, or added to one of your own that isn't approved yet. Approved POs need amending (and approving again) first.</p>
        {groups.map(({ supplier, rows: gr }) => (
          <Card key={supplier?.id ?? "none"} className="flex flex-col gap-3 bg-[#F4F6F9]">
            <p className="font-bold">{supplier?.name ?? "No primary supplier"}</p>
            {supplier && !usable(supplier) ? (
              <p className="text-sm text-[#B45309]">{supplier.status === "Rejected" ? "This supplier was rejected" : "This supplier is awaiting Procurement approval"}, so these can't be ordered yet. They'll be left out.</p>
            ) : supplier ? (
              <select className={inputCls} aria-label={`Where ${supplier.name} lines go`} value={dest[supplier.id] ?? "new"} onChange={(e) => setDest((x) => ({ ...x, [supplier.id]: e.target.value }))}>
                <option value="new">New draft PO</option>
                {pos.filter((p) => p.supplierId === supplier.id && ["Draft", "Rejected", "Pending Approval", "Approved"].includes(p.status)).map((p) => {
                  const mine = p.createdById === me?.id;
                  const ok = mine && p.status !== "Approved";
                  return <option key={p.id} value={p.id} disabled={!ok}>Add to {p.id} · {p.status}{p.status === "Approved" ? " (amend first)" : !mine ? " (not yours)" : ""}</option>;
                })}
              </select>
            ) : <p className="text-sm text-[#B45309]">Set a primary supplier on these parts (full site) to order them here. They'll be left out.</p>}
            {gr.map((r) => {
              const part = partById.get(r.partId);
              const n = qtyOf(r);
              return (
                <div key={key(r)} className="flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block font-semibold truncate">{part?.name ?? r.partId}</span>
                    <span className="block text-xs text-[#4B5E73]">{r.storeRoomName} · {r.stock} in stock{onOrder[key(r)] ? ` · ${onOrder[key(r)]} on order` : ""}</span>
                  </span>
                  {supplier && usable(supplier) && (
                    <span className="flex items-center gap-1 shrink-0">
                      <Btn variant="soft" className="size-10 p-0 text-xl" aria-label="One fewer" onClick={() => setQty((x) => ({ ...x, [key(r)]: Math.max(0, n - 1) }))}>−</Btn>
                      <span className="w-10 text-center text-lg font-bold" aria-live="polite">{n}</span>
                      <Btn variant="soft" className="size-10 p-0 text-xl" aria-label="One more" onClick={() => setQty((x) => ({ ...x, [key(r)]: n + 1 }))}>+</Btn>
                    </span>
                  )}
                </div>
              );
            })}
          </Card>
        ))}
        <Btn className="h-12" disabled={busy || !groups.some((g) => usable(g.supplier) && g.rows.some((r) => qtyOf(r) > 0))} onClick={go}>
          <Icon name="cart" /> Create / add to PO
        </Btn>
      </div>
    </Sheet>
  );
}
