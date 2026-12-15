/**
 * Replenish ticked store-room stock: one draft PO per supplier (each part's primary supplier),
 * whatever store rooms the lines are for. Every line keeps the store room it replenishes, so a
 * PO can restock several store rooms and deliveries go where they're needed.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useSuppliers, type PartStockRow } from "@/hooks/use-data";
import { useCurrentUser } from "@/hooks/use-auth";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errorMessage, invalidatePurchasing } from "@/components/po";
import type { InventoryItem, Supplier } from "@shared/schema";

export type ReplenishLine = { row: PartStockRow; part: InventoryItem | undefined };

/** Same rule as the server's reorder suggestions: the reorder quantity, else enough to go above minimum. */
export function suggestQty(row: PartStockRow, part: InventoryItem | undefined, onOrder: number) {
  const reorder = row.reorderQty ?? part?.reorderQty ?? null;
  if (reorder && reorder > 0) return reorder;
  return Math.max(1, row.minStock - (row.stock + onOrder) + 1);
}

export function ReplenishDialog({ open, onOpenChange, lines, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; lines: ReplenishLine[]; onCreated: () => void;
}) {
  const { toast } = useToast();
  const { data: suppliersData = [] } = useSuppliers();
  const suppliers = suppliersData as Supplier[];
  const { data: onOrder = {} } = useQuery<Record<string, number>>({ queryKey: ["/api/purchasing/on-order-rooms"], enabled: open, staleTime: 0 });
  const [qty, setQty] = useState<Record<string, string>>({});
  // Where each supplier's lines go: "new" (a new draft PO) or an existing PO id.
  const [dest, setDest] = useState<Record<string, string>>({});
  const { data: me } = useCurrentUser();
  const { data: posData = [] } = useQuery<{ id: string; supplierId: string | null; status: string; createdById: number | null; total: string | null; currency: string; items: number | null }[]>({
    queryKey: ["/api/purchase-orders"], enabled: open,
  });
  /** That supplier's POs: you can add to your own that aren't approved; the rest are listed greyed out. */
  const posFor = (supplierId: string) => posData
    .filter((p) => p.supplierId === supplierId && ["Draft", "Rejected", "Pending Approval", "Approved"].includes(p.status))
    .map((p) => ({ ...p, open: p.status !== "Approved" && p.createdById === me?.id }));
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<string[] | null>(null);
  const keyOf = (r: PartStockRow) => `${r.partId}@${r.storeRoomId}`;

  useEffect(() => { if (open) { setQty({}); setCreated(null); setDest({}); } }, [open]);

  const groups = useMemo(() => {
    const m = new Map<string, { supplier: Supplier | null; lines: ReplenishLine[] }>();
    for (const l of lines) {
      const supplier = suppliers.find((s) => s.id === l.part?.primarySupplierId) ?? null;
      const k = supplier?.id ?? "";
      if (!m.has(k)) m.set(k, { supplier, lines: [] });
      m.get(k)!.lines.push(l);
    }
    // Suppliers first (alphabetical), parts with no supplier last.
    return Array.from(m.values()).sort((a, b) => (a.supplier?.name ?? "~").localeCompare(b.supplier?.name ?? "~"));
  }, [lines, suppliers]);

  // Suppliers still awaiting Procurement approval (or rejected) can't be ordered from yet.
  const usable = (s: Supplier | null) => !!s && s.status === "Approved";
  const orderable = groups.filter((g) => usable(g.supplier)).flatMap((g) => g.lines);
  const unapproved = groups.filter((g) => g.supplier && !usable(g.supplier));
  const noSupplier = groups.find((g) => !g.supplier)?.lines ?? [];
  const qtyOf = (l: ReplenishLine) => {
    const raw = qty[keyOf(l.row)];
    return raw !== undefined ? Math.max(0, Math.floor(Number(raw) || 0)) : suggestQty(l.row, l.part, onOrder[keyOf(l.row)] ?? 0);
  };
  const toOrder = orderable.filter((l) => qtyOf(l) > 0);

  const create = async () => {
    setSaving(true);
    try {
      const item = (l: ReplenishLine) => ({ partId: l.row.partId, storeRoomId: l.row.storeRoomId, quantity: qtyOf(l) });
      const ids: string[] = [];
      // Lines for suppliers going onto an existing PO are added to it; the rest become new drafts (one per supplier).
      const fresh: ReplenishLine[] = [];
      for (const g of groups) {
        if (!g.supplier || !usable(g.supplier)) continue;
        const gl = g.lines.filter((l) => qtyOf(l) > 0);
        if (!gl.length) continue;
        const target = dest[g.supplier.id] ?? "new";
        if (target === "new") fresh.push(...gl);
        else {
          await apiRequest("POST", `/api/purchase-orders/${encodeURIComponent(target)}/add-lines`, { items: gl.map(item) });
          ids.push(target);
        }
      }
      if (fresh.length) {
        const res = await apiRequest("POST", "/api/purchasing/reorder", { items: fresh.map(item) });
        ids.push(...((await res.json()) as { created: string[] }).created);
      }
      invalidatePurchasing();
      setCreated(ids);
      onCreated();
      toast({ title: `${ids.length} PO${ids.length === 1 ? "" : "s"} updated or created`, description: ids.join(", ") });
    } catch (err) {
      toast({ title: "Couldn't create the POs", description: errorMessage(err), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[900px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShoppingCart className="size-5" /> {created ? "POs ready" : `Replenish ${lines.length} item${lines.length === 1 ? "" : "s"}`}</DialogTitle>
          <DialogDescription>
            One PO per supplier, whichever store rooms the items are for: a new draft, or added to one of that supplier's POs
            that isn't approved yet. Each line says which store room it restocks, so the delivery is booked into the right place.
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="py-6 text-center space-y-3">
            <p className="font-semibold">{created.length} PO{created.length === 1 ? "" : "s"} ready</p>
            <div className="flex flex-wrap justify-center gap-2">
              {created.map((id) => (
                <Link key={id} href={`/purchase-orders/${encodeURIComponent(id)}`}>
                  <a className="rounded-md border px-3 py-1.5 font-mono text-sm hover:bg-accent">{id}</a>
                </Link>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">Open each to check prices, then submit it for approval. A PO already awaiting approval stays with the approver, showing the added lines.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map(({ supplier, lines: gl }) => (
              <div key={supplier?.id ?? "none"} className="rounded-lg border overflow-hidden">
                <div className={`px-3 py-2 text-sm font-semibold flex justify-between gap-3 ${usable(supplier) ? "bg-muted/50" : "bg-amber-50 text-amber-900"}`}>
                  <span>
                    {supplier ? `${supplier.name}${supplier.currency ? ` · ${supplier.currency}` : ""}` : "No primary supplier – can't be ordered here"}
                    {supplier && !usable(supplier) && <span className="font-normal"> – {supplier.status === "Rejected" ? "supplier rejected" : "awaiting Procurement approval"}, can't be ordered yet</span>}
                  </span>
                  {supplier && usable(supplier) && (
                    <Select value={dest[supplier.id] ?? "new"} onValueChange={(v) => setDest((x) => ({ ...x, [supplier.id]: v }))}>
                      <SelectTrigger className="h-8 w-64 bg-card font-normal" aria-label={`Where ${supplier.name} lines go`} data-testid={`select-dest-${supplier.id}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new">New draft PO</SelectItem>
                        {posFor(supplier.id).map((p) => (
                          <SelectItem key={p.id} value={p.id} disabled={!p.open}>
                            Add to {p.id} · {p.status}{p.status === "Approved" ? " (amend first)" : !p.open ? " (not yours)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Part</TableHead>
                      <TableHead>Store room</TableHead>
                      <TableHead className="text-right">In stock</TableHead>
                      <TableHead className="text-right">Min</TableHead>
                      <TableHead className="text-right">On order</TableHead>
                      <TableHead className="w-24 text-right">Order qty</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {gl.map((l) => {
                      const k = keyOf(l.row);
                      const ordered = onOrder[k] ?? 0;
                      const covered = l.row.minStock > 0 && l.row.stock + ordered > l.row.minStock;
                      return (
                        <TableRow key={k}>
                          <TableCell>
                            <div className="font-medium text-sm">{l.part?.name ?? l.row.partId}</div>
                            <div className="text-xs text-muted-foreground font-mono">{l.row.partId}</div>
                          </TableCell>
                          <TableCell className="text-sm">{l.row.storeRoomName}{l.row.binId ? <span className="text-muted-foreground font-mono text-xs"> · {l.row.binId}</span> : null}</TableCell>
                          <TableCell className="text-right">{l.row.stock} {l.part?.unit}</TableCell>
                          <TableCell className="text-right">{l.row.minStock || "—"}</TableCell>
                          <TableCell className="text-right">
                            {ordered || "—"}
                            {covered && <div className="text-[11px] text-amber-700">already covered</div>}
                          </TableCell>
                          <TableCell>
                            <Input className="h-8 text-right" type="number" min={0} disabled={!usable(supplier)} aria-label={`Order quantity for ${l.row.partId} in ${l.row.storeRoomName}`}
                              value={qty[k] ?? String(suggestQty(l.row, l.part, ordered))} onChange={(e) => setQty((x) => ({ ...x, [k]: e.target.value }))} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ))}
            {unapproved.length > 0 && (
              <p className="flex items-start gap-2 text-sm text-amber-800">
                <AlertTriangle className="size-4 mt-0.5 shrink-0" />
                {unapproved.map((g) => g.supplier!.name).join(", ")} {unapproved.length === 1 ? "isn't" : "aren't"} approved yet, so {unapproved.length === 1 ? "its" : "their"} items will be left out. Ask Procurement to approve on the Suppliers page.
              </p>
            )}
            {noSupplier.length > 0 && (
              <p className="flex items-start gap-2 text-sm text-amber-800">
                <AlertTriangle className="size-4 mt-0.5 shrink-0" />
                {noSupplier.length} item{noSupplier.length === 1 ? " has" : "s have"} no primary supplier and will be left out. Set one on the part (Inventory → Edit Item) to order it here.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{created ? "Close" : "Cancel"}</Button>
          {!created && (
            <Button onClick={create} disabled={saving || toOrder.length === 0} data-testid="button-create-replenish-pos">
              {saving ? <Loader2 className="animate-spin" /> : <ShoppingCart />}
              {(() => {
                const n = groups.filter((g) => g.supplier && g.lines.some((l) => qtyOf(l) > 0)).length;
                const adding = groups.filter((g) => g.supplier && (dest[g.supplier.id] ?? "new") !== "new" && g.lines.some((l) => qtyOf(l) > 0)).length;
                return adding === 0 ? `Create ${n} draft PO${n === 1 ? "" : "s"}` : adding === n ? `Add to ${n} PO${n === 1 ? "" : "s"}` : `Create / add to ${n} POs`;
              })()}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
