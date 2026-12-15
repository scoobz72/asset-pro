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
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<string[] | null>(null);
  const keyOf = (r: PartStockRow) => `${r.partId}@${r.storeRoomId}`;

  useEffect(() => { if (open) { setQty({}); setCreated(null); } }, [open]);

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

  const orderable = groups.filter((g) => g.supplier).flatMap((g) => g.lines);
  const noSupplier = groups.find((g) => !g.supplier)?.lines ?? [];
  const qtyOf = (l: ReplenishLine) => {
    const raw = qty[keyOf(l.row)];
    return raw !== undefined ? Math.max(0, Math.floor(Number(raw) || 0)) : suggestQty(l.row, l.part, onOrder[keyOf(l.row)] ?? 0);
  };
  const toOrder = orderable.filter((l) => qtyOf(l) > 0);

  const create = async () => {
    setSaving(true);
    try {
      const items = toOrder.map((l) => ({ partId: l.row.partId, storeRoomId: l.row.storeRoomId, quantity: qtyOf(l) }));
      const res = await apiRequest("POST", "/api/purchasing/reorder", { items });
      const { created: ids } = await res.json() as { created: string[] };
      invalidatePurchasing();
      setCreated(ids);
      onCreated();
      toast({ title: `${ids.length} draft PO${ids.length === 1 ? "" : "s"} created`, description: ids.join(", ") });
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
          <DialogTitle className="flex items-center gap-2"><ShoppingCart className="size-5" /> {created ? "Draft POs created" : `Replenish ${lines.length} item${lines.length === 1 ? "" : "s"}`}</DialogTitle>
          <DialogDescription>
            One draft PO per supplier, whichever store rooms the items are for. Each line says which store room it restocks,
            so the delivery is booked into the right place. Check the quantities, then create the drafts to review and send.
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="py-6 text-center space-y-3">
            <p className="font-semibold">{created.length} draft PO{created.length === 1 ? "" : "s"} created</p>
            <div className="flex flex-wrap justify-center gap-2">
              {created.map((id) => (
                <Link key={id} href={`/purchase-orders/${encodeURIComponent(id)}`}>
                  <a className="rounded-md border px-3 py-1.5 font-mono text-sm hover:bg-accent">{id}</a>
                </Link>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">Open each to check prices and send it for approval.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map(({ supplier, lines: gl }) => (
              <div key={supplier?.id ?? "none"} className="rounded-lg border overflow-hidden">
                <div className={`px-3 py-2 text-sm font-semibold flex justify-between gap-3 ${supplier ? "bg-muted/50" : "bg-amber-50 text-amber-900"}`}>
                  <span>{supplier ? `${supplier.name}${supplier.currency ? ` · ${supplier.currency}` : ""}` : "No primary supplier – can't be ordered here"}</span>
                  {supplier && <span className="font-normal text-muted-foreground">PO {groups.filter((g) => g.supplier).indexOf(groups.find((g) => g.supplier?.id === supplier.id)!) + 1} of {groups.filter((g) => g.supplier).length}</span>}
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
                            <Input className="h-8 text-right" type="number" min={0} disabled={!supplier} aria-label={`Order quantity for ${l.row.partId} in ${l.row.storeRoomName}`}
                              value={qty[k] ?? String(suggestQty(l.row, l.part, ordered))} onChange={(e) => setQty((x) => ({ ...x, [k]: e.target.value }))} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ))}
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
              Create {groups.filter((g) => g.supplier && g.lines.some((l) => qtyOf(l) > 0)).length} draft PO{groups.filter((g) => g.supplier && g.lines.some((l) => qtyOf(l) > 0)).length === 1 ? "" : "s"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
