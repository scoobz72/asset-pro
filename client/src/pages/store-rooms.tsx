/**
 * Store rooms: where spares are kept. Each store room belongs to a site, holds bins, and keeps
 * its own stock of the parts held there (a stock code can be in several store rooms).
 */
import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, ChevronDown, ChevronRight, ListChecks, Loader2, Pencil, Plus, Search, ShoppingCart, Trash2, Warehouse, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { ReplenishDialog, type ReplenishLine } from "@/components/ReplenishDialog";
import { StoreRoomFilter } from "@/components/StoreRoomFilter";
import Layout from "@/components/Layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  useBins, useCreateMutation, useDeleteMutation, useInventory, usePartStock, useSites, useStoreRooms, useUpdateMutation,
} from "@/hooks/use-data";
import { useCurrentUser, PRIVILEGED_ROLES } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { matchesSearch } from "@/lib/search";
import { cn } from "@/lib/utils";
import type { Bin, InventoryItem, Site, StoreRoom } from "@shared/schema";

const KEYS = ["/api/store-rooms", "/api/bins", "/api/part-stock", "/api/inventory"];
const ALL = "__all__";

type RoomForm = { mode: "new" | "edit"; id: string; name: string; siteId: string; countEveryMonths: string };
type BinForm = { mode?: "new" | "edit"; storeRoomId: string; id: string; description: string; countEveryMonths: string };
type CycleBin = { binId: string; lastCountedAt: string | null; everyMonths: number; ownCycle: boolean; dueDate: string | null; status: "Never counted" | "Overdue" | "Due soon" | "Counted" };
const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" }) : "never");

export default function StoreRooms() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const canDelete = PRIVILEGED_ROLES.includes(me?.role ?? "");
  const { data: roomsData = [], isLoading } = useStoreRooms();
  const { data: sitesData = [] } = useSites();
  const { data: binsData = [] } = useBins();
  const { data: partsData = [] } = useInventory();
  const { data: stockRows = [] } = usePartStock();
  const rooms = roomsData as StoreRoom[];
  const sites = sitesData as Site[];
  const bins = binsData as Bin[];
  const parts = partsData as InventoryItem[];
  const partById = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);

  const [siteId, setSiteId] = useState(ALL);
  const [roomFilter, setRoomFilter] = useState<string[] | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [roomForm, setRoomForm] = useState<RoomForm | null>(null);
  const [binForm, setBinForm] = useState<BinForm | null>(null);
  // Ticked items to replenish, keyed "partId@storeRoomId" (can span store rooms).
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [replenishing, setReplenishing] = useState(false);
  const keyOf = (r: { partId: string; storeRoomId: string }) => `${r.partId}@${r.storeRoomId}`;
  const isLowRow = (r: { stock: number; minStock: number }) => r.stock <= 0 || (r.minStock > 0 && r.stock < r.minStock);
  const tick = (rows: { partId: string; storeRoomId: string }[], on: boolean) =>
    setPicked((x) => { const next = { ...x }; for (const r of rows) { if (on) next[keyOf(r)] = true; else delete next[keyOf(r)]; } return next; });

  const createRoom = useCreateMutation("/api/store-rooms", KEYS);
  const updateRoom = useUpdateMutation("/api/store-rooms", KEYS);
  const deleteRoom = useDeleteMutation("/api/store-rooms", KEYS);
  const createBin = useCreateMutation("/api/bins", [...KEYS, "/api/cycle-counts"]);
  const updateBin = useUpdateMutation("/api/bins", [...KEYS, "/api/cycle-counts"]);
  const { data: cycle = [] } = useQuery<CycleBin[]>({ queryKey: ["/api/cycle-counts"] });
  const cycleOf = useMemo(() => new Map(cycle.map((c) => [c.binId, c])), [cycle]);
  const deleteBin = useDeleteMutation("/api/bins", KEYS);

  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? id;
  const summary = useMemo(() => rooms.map((room) => {
    const held = stockRows.filter((r) => r.storeRoomId === room.id);
    const low = held.filter((r) => r.minStock > 0 && r.stock < r.minStock);
    const out = held.filter((r) => r.stock <= 0);
    const value = held.reduce((n, r) => n + r.stock * Number(partById.get(r.partId)?.unitCost ?? 0), 0);
    return { room, held, low, out, value, bins: bins.filter((b) => b.storeRoomId === room.id) };
  }), [rooms, stockRows, bins, partById]);

  const shown = summary.filter(({ room, held, bins: roomBins }) =>
    (siteId === ALL || room.siteId === siteId) &&
    (!roomFilter || roomFilter.includes(room.id)) &&
    (!q.trim() || matchesSearch(q, room.id, room.name, siteName(room.siteId), ...roomBins.map((b) => b.id),
      ...held.map((r) => `${r.partId} ${partById.get(r.partId)?.name ?? ""}`))));

  const totals = {
    rooms: shown.length,
    parts: new Set(shown.flatMap((s) => s.held.map((r) => r.partId))).size,
    low: shown.reduce((n, s) => n + s.low.length, 0),
    value: shown.reduce((n, s) => n + s.value, 0),
  };
  const pickedLines: ReplenishLine[] = stockRows.filter((r) => picked[keyOf(r)]).map((row) => ({ row, part: partById.get(row.partId) }));
  const allLowShown = shown.flatMap((x) => x.held.filter(isLowRow));
  const fail = (title: string) => (err: unknown) => toast({ title, description: err instanceof Error ? err.message : String(err), variant: "destructive" });

  const saveRoom = async () => {
    if (!roomForm) return;
    const every = Math.floor(Number(roomForm.countEveryMonths));
    if (!(every >= 1 && every <= 60)) return toast({ title: "Count every 1 to 60 months", variant: "destructive" });
    const body = { name: roomForm.name.trim(), siteId: roomForm.siteId, countEveryMonths: every };
    if (!body.name || !body.siteId || (roomForm.mode === "new" && !roomForm.id.trim())) return toast({ title: "Fill in the ID, name and site", variant: "destructive" });
    try {
      if (roomForm.mode === "new") await createRoom.mutateAsync({ id: roomForm.id.trim(), ...body });
      else await updateRoom.mutateAsync({ id: roomForm.id, data: body });
      toast({ title: roomForm.mode === "new" ? "Store room added" : "Store room saved" });
      setRoomForm(null);
    } catch (err) { fail("Couldn't save the store room")(err); }
  };
  const saveBin = async () => {
    if (!binForm?.id.trim()) return toast({ title: "Enter a bin ID", variant: "destructive" });
    const every = binForm.countEveryMonths.trim() ? Math.floor(Number(binForm.countEveryMonths)) : null;
    if (every !== null && !(every >= 1 && every <= 60)) return toast({ title: "Count every 1 to 60 months, or leave blank", variant: "destructive" });
    try {
      if (binForm.mode === "edit") {
        await updateBin.mutateAsync({ id: binForm.id, data: { description: binForm.description.trim() || null, countEveryMonths: every } });
        toast({ title: `Bin ${binForm.id} saved` });
      } else {
        await createBin.mutateAsync({ id: binForm.id.trim(), storeRoomId: binForm.storeRoomId, description: binForm.description.trim() || null, countEveryMonths: every });
        toast({ title: `Bin ${binForm.id.trim()} added` });
      }
      setBinForm(null);
    } catch (err) { fail("Couldn't add the bin")(err); }
  };
  const removeRoom = async (room: StoreRoom) => {
    if (!window.confirm(`Delete store room ${room.name}? Its bins must be empty of stock.`)) return;
    try { await deleteRoom.mutateAsync(room.id); toast({ title: "Store room deleted" }); } catch (err) { fail("Couldn't delete the store room")(err); }
  };
  const removeBin = async (bin: Bin) => {
    if (!window.confirm(`Delete bin ${bin.id}?`)) return;
    try { await deleteBin.mutateAsync(bin.id); toast({ title: "Bin deleted" }); } catch (err) { fail("Couldn't delete the bin")(err); }
  };

  return (
    <Layout>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Store rooms</h1>
          <p className="text-muted-foreground mt-1">Where spares are kept. Each store room has its own bins and its own stock, minimum and reorder quantity for every part held there.</p>
        </div>
        <Button onClick={() => setRoomForm({ mode: "new", id: "", name: "", siteId: siteId !== ALL ? siteId : sites[0]?.id ?? "", countEveryMonths: "6" })} data-testid="button-new-store-room">
          <Plus /> New store room
        </Button>
      </div>

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {[["Store rooms", totals.rooms], ["Parts kept", totals.parts], ["Below minimum", totals.low], ["Stock value", `£${Math.round(totals.value).toLocaleString("en-GB")}`]].map(([label, value]) => (
          <Card key={label as string}><CardContent className="p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className={cn("text-2xl font-bold", label === "Below minimum" && Number(value) > 0 && "text-red-600")}>{value}</p>
          </CardContent></Card>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search store rooms, bins or parts…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-store-rooms" />
        </div>
        <StoreRoomFilter value={roomFilter} onChange={setRoomFilter} />
        <Button variant="outline" disabled={allLowShown.length === 0} onClick={() => tick(allLowShown, true)} data-testid="button-tick-all-low">
          <ListChecks /> Tick all low stock ({allLowShown.length})
        </Button>
        {sites.length > 1 && (
          <Select value={siteId} onValueChange={setSiteId}>
            <SelectTrigger className="w-48" aria-label="Site"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All sites</SelectItem>
              {sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
      ) : shown.length === 0 ? (
        <Card><CardContent className="py-14 text-center text-muted-foreground">
          {rooms.length === 0 ? "No store rooms yet. Add one to start keeping stock by store room." : "No store rooms match."}
        </CardContent></Card>
      ) : (
        <div className="space-y-4">
          {shown.map(({ room, held, low, out, value, bins: roomBins }) => {
            const expanded = open[room.id] ?? (q.trim() !== "");
            const sorted = [...held].sort((a, b) => Number(b.minStock > 0 && b.stock < b.minStock) - Number(a.minStock > 0 && a.stock < a.minStock) || a.partId.localeCompare(b.partId));
            return (
              <Card key={room.id} data-testid={`card-store-room-${room.id}`}>
                <CardContent className="p-0">
                  <div className="flex flex-wrap items-center gap-4 p-4">
                    <button type="button" className="flex items-center gap-3 min-w-0 flex-1 text-left" aria-expanded={expanded}
                      onClick={() => setOpen((x) => ({ ...x, [room.id]: !expanded }))}>
                      {expanded ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                      <span className="flex size-10 items-center justify-center rounded-lg bg-accent text-accent-foreground shrink-0"><Warehouse className="size-5" /></span>
                      <span className="min-w-0">
                        <span className="block font-semibold truncate">{room.name}</span>
                        <span className="block text-xs text-muted-foreground"><span className="font-mono">{room.id}</span> · {siteName(room.siteId)}</span>
                      </span>
                    </button>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <Badge variant="outline">{roomBins.length} bin{roomBins.length === 1 ? "" : "s"} · count every {room.countEveryMonths ?? 6} mo</Badge>
                      {(() => {
                        const dueBins = roomBins.filter((b) => ["Never counted", "Overdue"].includes(cycleOf.get(b.id)?.status ?? ""));
                        return dueBins.length > 0 ? (
                          <Link href="/stock-take?mode=cycle"><a><Badge variant="outline" className="border-red-300 bg-red-50 text-red-700">{dueBins.length} bin{dueBins.length === 1 ? "" : "s"} due a count</Badge></a></Link>
                        ) : null;
                      })()}
                      <Badge variant="outline">{held.length} part{held.length === 1 ? "" : "s"}</Badge>
                      {low.length > 0 && <Badge variant="destructive" className="gap-1"><AlertTriangle className="size-3" />{low.length} below min</Badge>}
                      {out.length > 0 && <Badge variant="outline" className="border-red-300 text-red-700">{out.length} out</Badge>}
                      <Badge variant="outline">£{Math.round(value).toLocaleString("en-GB")}</Badge>
                    </div>
                    <div className="flex gap-1">
                      {(low.length > 0 || out.length > 0) && (
                        <Button size="sm" variant="outline" onClick={() => { tick(held.filter(isLowRow), true); setOpen((x) => ({ ...x, [room.id]: true })); }}
                          data-testid={`button-tick-low-${room.id}`}>
                          <ListChecks /> Tick low stock
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setBinForm({ mode: "new", storeRoomId: room.id, id: "", description: "", countEveryMonths: "" })}><Plus /> Bin</Button>
                      <Button size="icon" variant="ghost" aria-label={`Edit ${room.name}`} onClick={() => setRoomForm({ mode: "edit", id: room.id, name: room.name, siteId: room.siteId, countEveryMonths: String(room.countEveryMonths ?? 6) })}><Pencil /></Button>
                      {canDelete && <Button size="icon" variant="ghost" aria-label={`Delete ${room.name}`} onClick={() => removeRoom(room)}><Trash2 /></Button>}
                    </div>
                  </div>
                  {expanded && (
                    <div className="border-t">
                      {roomBins.length > 0 && (
                        <div className="flex flex-wrap gap-2 px-4 py-3 border-b bg-muted/30">
                          <span className="text-xs font-semibold text-muted-foreground mr-1 self-center">Bins</span>
                          {roomBins.map((b) => {
                            const inBin = held.filter((r) => r.binId === b.id).length;
                            const c = cycleOf.get(b.id);
                            const late = c && (c.status === "Overdue" || c.status === "Never counted");
                            return (
                              <span key={b.id} className={cn("inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs", late && "border-red-300", c?.status === "Due soon" && "border-amber-300")}
                                title={c ? `Last counted ${fmtDate(c.lastCountedAt)} · every ${c.everyMonths} months${c.dueDate ? ` · due ${fmtDate(c.dueDate)}` : ""}` : undefined}>
                                <span className="font-mono font-semibold">{b.id}</span>
                                {b.description && <span className="text-muted-foreground">{b.description}</span>}
                                <span className="text-muted-foreground">· {inBin}</span>
                                {c && <span className={cn("text-muted-foreground", late && "text-red-700 font-semibold", c.status === "Due soon" && "text-amber-800")}>· counted {fmtDate(c.lastCountedAt)}</span>}
                                <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={`Edit bin ${b.id}`}
                                  onClick={() => setBinForm({ mode: "edit", storeRoomId: b.storeRoomId, id: b.id, description: b.description ?? "", countEveryMonths: c?.ownCycle ? String(c.everyMonths) : "" })}>
                                  <Pencil className="size-3" />
                                </button>
                                {canDelete && (
                                  <button type="button" className="text-muted-foreground hover:text-destructive" aria-label={`Delete bin ${b.id}`} onClick={() => removeBin(b)}>
                                    <Trash2 className="size-3" />
                                  </button>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {sorted.length === 0 ? (
                        <p className="p-6 text-sm text-center text-muted-foreground">
                          No parts kept here yet. On <Link href="/inventory" className="text-primary underline">Inventory</Link>, open a part's menu → Store rooms… to add it, or book in a delivery to this store room.
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="w-10">
                                  <Checkbox aria-label={`Tick every part in ${room.name}`}
                                    checked={sorted.length > 0 && sorted.every((r) => picked[keyOf(r)]) ? true : sorted.some((r) => picked[keyOf(r)]) ? "indeterminate" : false}
                                    onCheckedChange={(v) => tick(sorted, v === true)} />
                                </TableHead>
                                <TableHead>Part</TableHead>
                                <TableHead>Name</TableHead>
                                <TableHead>Bin</TableHead>
                                <TableHead className="text-right">In stock</TableHead>
                                <TableHead className="text-right">Minimum</TableHead>
                                <TableHead className="text-right">Reorder qty</TableHead>
                                <TableHead>Status</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {sorted.map((r) => {
                                const part = partById.get(r.partId);
                                const isLow = r.minStock > 0 && r.stock < r.minStock;
                                const others = stockRows.filter((x) => x.partId === r.partId && x.storeRoomId !== room.id);
                                return (
                                  <Fragment key={r.partId}>
                                    <TableRow data-state={picked[keyOf(r)] ? "selected" : undefined} className="data-[state=selected]:bg-accent/60">
                                      <TableCell>
                                        <Checkbox checked={!!picked[keyOf(r)]} aria-label={`Replenish ${part?.name ?? r.partId} in ${room.name}`}
                                          onCheckedChange={(v) => tick([r], v === true)} data-testid={`checkbox-replenish-${r.partId}-${room.id}`} />
                                      </TableCell>
                                      <TableCell className="font-mono text-xs">{r.partId}</TableCell>
                                      <TableCell className="font-medium">
                                        {part?.name ?? r.partId}
                                        {others.length > 0 && (
                                          <div className="text-[11px] text-muted-foreground">Also in {others.map((o) => `${o.storeRoomName} (${o.stock})`).join(", ")}</div>
                                        )}
                                      </TableCell>
                                      <TableCell className="font-mono text-xs">{r.binId ?? "—"}</TableCell>
                                      <TableCell className={cn("text-right font-semibold", isLow && "text-red-600")}>{r.stock} {part?.unit}</TableCell>
                                      <TableCell className="text-right">{r.minStock || "—"}</TableCell>
                                      <TableCell className="text-right">{r.reorderQty ?? part?.reorderQty ?? "—"}</TableCell>
                                      <TableCell>
                                        {r.stock <= 0 ? <Badge variant="destructive">Out of stock</Badge>
                                          : isLow ? <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">Below minimum</Badge>
                                          : <Badge variant="outline" className="border-green-200 bg-green-50 text-green-700">OK</Badge>}
                                      </TableCell>
                                    </TableRow>
                                  </Fragment>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {pickedLines.length > 0 && (
        <div className="sticky bottom-4 z-20 flex justify-center pointer-events-none">
          <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 shadow-[0_8px_24px_rgba(16,24,40,0.18)]" role="region" aria-label="Replenish selection">
            <span className="text-sm font-semibold">
              {pickedLines.length} item{pickedLines.length === 1 ? "" : "s"} ticked
              <span className="font-normal text-muted-foreground"> · {new Set(pickedLines.map((l) => l.row.storeRoomId)).size} store room{new Set(pickedLines.map((l) => l.row.storeRoomId)).size === 1 ? "" : "s"}</span>
            </span>
            <Button variant="brand" onClick={() => setReplenishing(true)} data-testid="button-replenish-selected"><ShoppingCart /> Replenish…</Button>
            <Button variant="ghost" size="sm" onClick={() => setPicked({})}><X /> Clear</Button>
          </div>
        </div>
      )}
      <ReplenishDialog open={replenishing} onOpenChange={setReplenishing} lines={pickedLines} onCreated={() => setPicked({})} />

      <Dialog open={!!roomForm} onOpenChange={(o) => { if (!o) setRoomForm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{roomForm?.mode === "new" ? "New store room" : `Edit ${roomForm?.name}`}</DialogTitle>
            <DialogDescription>A store room belongs to a site and holds bins.</DialogDescription>
          </DialogHeader>
          {roomForm && (
            <div className="grid gap-4 py-2">
              <div className="grid gap-1.5">
                <Label htmlFor="room-id">Store room ID</Label>
                <Input id="room-id" value={roomForm.id} disabled={roomForm.mode === "edit"} placeholder="e.g. STORE-A" onChange={(e) => setRoomForm({ ...roomForm, id: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="room-name">Name</Label>
                <Input id="room-name" value={roomForm.name} placeholder="e.g. Main stores" onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label>Site</Label>
                <Select value={roomForm.siteId} onValueChange={(v) => setRoomForm({ ...roomForm, siteId: v })}>
                  <SelectTrigger><SelectValue placeholder="Choose a site" /></SelectTrigger>
                  <SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
                {sites.length === 0 && <p className="text-xs text-muted-foreground">Add a site first, on <Link href="/locations" className="underline">Locations</Link>.</p>}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="room-cycle">Cycle count every (months)</Label>
                <Input id="room-cycle" type="number" min={1} max={60} className="w-32" value={roomForm.countEveryMonths} onChange={(e) => setRoomForm({ ...roomForm, countEveryMonths: e.target.value })} />
                <p className="text-xs text-muted-foreground">Each bin here should be counted at least this often. A bin can have its own cycle.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRoomForm(null)}>Cancel</Button>
            <Button onClick={saveRoom} disabled={createRoom.isPending || updateRoom.isPending}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!binForm} onOpenChange={(o) => { if (!o) setBinForm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{binForm?.mode === "edit" ? `Edit bin ${binForm.id}` : `Add a bin to ${rooms.find((r) => r.id === binForm?.storeRoomId)?.name}`}</DialogTitle>
            <DialogDescription>Bins belong to one store room.</DialogDescription>
          </DialogHeader>
          {binForm && (
            <div className="grid gap-4 py-2">
              <div className="grid gap-1.5">
                <Label htmlFor="bin-id">Bin ID</Label>
                <Input id="bin-id" value={binForm.id} disabled={binForm.mode === "edit"} placeholder="e.g. A-01-03" onChange={(e) => setBinForm({ ...binForm, id: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="bin-desc">Description (optional)</Label>
                <Input id="bin-desc" value={binForm.description} placeholder="e.g. Aisle A, shelf 3" onChange={(e) => setBinForm({ ...binForm, description: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="bin-cycle">Own cycle count (months, optional)</Label>
                <Input id="bin-cycle" type="number" min={1} max={60} className="w-32" value={binForm.countEveryMonths}
                  placeholder={String(rooms.find((r) => r.id === binForm.storeRoomId)?.countEveryMonths ?? 6)}
                  onChange={(e) => setBinForm({ ...binForm, countEveryMonths: e.target.value })} />
                <p className="text-xs text-muted-foreground">Leave blank to use the store room's cycle. Fast-moving or high-value bins can be counted more often.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setBinForm(null)}>Cancel</Button>
            <Button onClick={saveBin} disabled={createBin.isPending || updateBin.isPending}>{binForm?.mode === "edit" ? "Save" : "Add bin"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
