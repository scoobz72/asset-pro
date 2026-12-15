/** Where a part is kept: its store rooms, with each room's bin, minimum and reorder quantity. */
import { useMemo, useState } from "react";
import { Loader2, Plus, Trash2, Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useBins, useStoreRooms, usePartStock, type PartStockRow } from "@/hooks/use-data";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Bin, InventoryItem, StoreRoom } from "@shared/schema";

const NO_BIN = "__none__";

export function refreshStock() {
  for (const key of ["/api/inventory", "/api/part-stock", "/api/transactions", "/api/purchasing/reorder", "/api/dashboard/summary"]) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export function PartRoomsDialog({ part, open, onOpenChange }: { part: InventoryItem | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { toast } = useToast();
  const { data: rows = [] } = usePartStock();
  const { data: roomsData = [] } = useStoreRooms();
  const { data: binsData = [] } = useBins();
  const allRooms = roomsData as StoreRoom[];
  const allBins = binsData as Bin[];
  const held = useMemo(() => rows.filter((r) => r.partId === part?.id), [rows, part]);
  const unassigned = part ? part.stock - held.reduce((n, r) => n + r.stock, 0) : 0;
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ storeRoomId: string; binId: string; minStock: string; reorderQty: string } | null>(null);

  const save = async (storeRoomId: string, v: { binId: string | null; minStock: number; reorderQty: number | null }) => {
    if (!part) return;
    setBusy(storeRoomId);
    try {
      await apiRequest("PUT", `/api/inventory/${encodeURIComponent(part.id)}/rooms/${encodeURIComponent(storeRoomId)}`, v);
      refreshStock();
      return true;
    } catch (err) {
      toast({ title: "Couldn't save", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const remove = async (r: PartStockRow) => {
    if (!part || !window.confirm(`Stop keeping ${part.name} in ${r.storeRoomName}?`)) return;
    setBusy(r.storeRoomId);
    try {
      await apiRequest("DELETE", `/api/inventory/${encodeURIComponent(part.id)}/rooms/${encodeURIComponent(r.storeRoomId)}`);
      refreshStock();
    } catch (err) {
      toast({ title: "Couldn't remove", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const freeRooms = allRooms.filter((r) => !held.some((h) => h.storeRoomId === r.id));

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setAdding(null); }}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Warehouse className="size-5" /> Store rooms: {part?.name}</DialogTitle>
          <DialogDescription>
            Each store room keeps its own stock, minimum and reorder quantity for this part. Total: {part?.stock ?? 0} {part?.unit}.
            {unassigned > 0 && held.length > 0 && ` ${unassigned} not in a store room yet.`}
            {held.length === 0 && " It isn't in a store room yet: add one and its current stock moves there."}
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store room</TableHead>
                <TableHead>Bin</TableHead>
                <TableHead className="text-right">In stock</TableHead>
                <TableHead className="w-24">Minimum</TableHead>
                <TableHead className="w-24">Reorder qty</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {held.map((r) => (
                <RoomRow key={r.storeRoomId} row={r} bins={allBins.filter((b) => b.storeRoomId === r.storeRoomId)} busy={busy === r.storeRoomId}
                  onSave={(v) => save(r.storeRoomId, v)} onRemove={() => remove(r)} unit={part?.unit ?? ""} />
              ))}
              {held.length === 0 && !adding && (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6">Not kept in any store room yet.</TableCell></TableRow>
              )}
              {adding && (
                <TableRow>
                  <TableCell>
                    <Select value={adding.storeRoomId} onValueChange={(v) => setAdding({ ...adding, storeRoomId: v, binId: NO_BIN })}>
                      <SelectTrigger className="h-8 w-44" data-testid="select-add-room"><SelectValue placeholder="Store room" /></SelectTrigger>
                      <SelectContent>{freeRooms.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select value={adding.binId} onValueChange={(v) => setAdding({ ...adding, binId: v })} disabled={!adding.storeRoomId}>
                      <SelectTrigger className="h-8 w-32"><SelectValue placeholder="Bin" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_BIN}>No bin</SelectItem>
                        {allBins.filter((b) => b.storeRoomId === adding.storeRoomId).map((b) => <SelectItem key={b.id} value={b.id}>{b.id}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">{held.length === 0 ? `${part?.stock ?? 0} (moves here)` : "0"}</TableCell>
                  <TableCell><Input className="h-8" type="number" min={0} value={adding.minStock} onChange={(e) => setAdding({ ...adding, minStock: e.target.value })} aria-label="Minimum" /></TableCell>
                  <TableCell><Input className="h-8" type="number" min={1} value={adding.reorderQty} onChange={(e) => setAdding({ ...adding, reorderQty: e.target.value })} aria-label="Reorder quantity" /></TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="sm" disabled={!adding.storeRoomId || !!busy} data-testid="button-save-add-room" onClick={async () => {
                      const ok = await save(adding.storeRoomId, {
                        binId: adding.binId === NO_BIN ? null : adding.binId,
                        minStock: Math.max(0, Math.floor(Number(adding.minStock) || 0)),
                        reorderQty: adding.reorderQty ? Math.max(1, Math.floor(Number(adding.reorderQty))) : null,
                      });
                      if (ok) setAdding(null);
                    }}>{busy === adding.storeRoomId ? <Loader2 className="animate-spin" /> : null}Add</Button>
                    <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        {!adding && (
          <div className="flex justify-between items-center gap-3">
            <p className="text-xs text-muted-foreground">Stock moves in and out through deliveries, issues and stock takes, which ask which store room when the part is in more than one.</p>
            <Button variant="outline" size="sm" disabled={freeRooms.length === 0} data-testid="button-add-room"
              onClick={() => setAdding({ storeRoomId: freeRooms[0]?.id ?? "", binId: NO_BIN, minStock: String(held.length ? 0 : part?.minStock ?? 0), reorderQty: held.length ? "" : String(part?.reorderQty ?? "") })}>
              <Plus /> Add to a store room
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoomRow({ row, bins, busy, onSave, onRemove, unit }: {
  row: PartStockRow; bins: Bin[]; busy: boolean; unit: string;
  onSave: (v: { binId: string | null; minStock: number; reorderQty: number | null }) => Promise<boolean | undefined>;
  onRemove: () => void;
}) {
  const [binId, setBinId] = useState(row.binId ?? NO_BIN);
  const [minStock, setMinStock] = useState(String(row.minStock));
  const [reorderQty, setReorderQty] = useState(row.reorderQty === null ? "" : String(row.reorderQty));
  const dirty = binId !== (row.binId ?? NO_BIN) || Number(minStock) !== row.minStock || (reorderQty === "" ? null : Number(reorderQty)) !== row.reorderQty;
  const low = row.minStock > 0 && row.stock < row.minStock;
  return (
    <TableRow data-testid={`row-room-${row.storeRoomId}`}>
      <TableCell className="font-medium">{row.storeRoomName}</TableCell>
      <TableCell>
        <Select value={binId} onValueChange={setBinId}>
          <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_BIN}>No bin</SelectItem>
            {bins.map((b) => <SelectItem key={b.id} value={b.id}>{b.id}</SelectItem>)}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className={`text-right font-semibold ${low ? "text-red-600" : ""}`}>{row.stock} {unit}</TableCell>
      <TableCell><Input className="h-8" type="number" min={0} value={minStock} onChange={(e) => setMinStock(e.target.value)} aria-label="Minimum" /></TableCell>
      <TableCell><Input className="h-8" type="number" min={1} value={reorderQty} onChange={(e) => setReorderQty(e.target.value)} aria-label="Reorder quantity" /></TableCell>
      <TableCell className="text-right whitespace-nowrap">
        {dirty && (
          <Button size="sm" disabled={busy} onClick={() => onSave({
            binId: binId === NO_BIN ? null : binId,
            minStock: Math.max(0, Math.floor(Number(minStock) || 0)),
            reorderQty: reorderQty ? Math.max(1, Math.floor(Number(reorderQty))) : null,
          })}>{busy ? <Loader2 className="animate-spin" /> : null}Save</Button>
        )}
        <Button size="icon" variant="ghost" aria-label={`Remove from ${row.storeRoomName}`} title={row.stock ? "Only when none is left here" : "Stop keeping it here"}
          disabled={busy || row.stock !== 0} onClick={onRemove}><Trash2 /></Button>
      </TableCell>
    </TableRow>
  );
}
