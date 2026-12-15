import Layout from "@/components/Layout";
import { matchesSearch } from "@/lib/search";
import { useState } from "react";
import { useInventory, useLocations, useBins, useStoreRooms, usePartStock } from "@/hooks/use-data";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { 
  CheckCircle2, 
  ClipboardList, 
  CalendarClock, 
  Search,
  ArrowRight,
  Save,
  AlertTriangle,
  History,
  Loader2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from "@/components/ui/select";
import { Link } from "wouter";

export default function StockTake() {
  const { toast } = useToast();
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [countedItems, setCountedItems] = useState<Record<string, number>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Cycle check: count chosen bins (each is stamped with today's date when the count is saved).
  const [mode, setMode] = useState<"rooms" | "bins">("rooms");
  const [selectedBins, setSelectedBins] = useState<string[]>([]);
  const [showAllBins, setShowAllBins] = useState(false);
  const { data: cycle = [] } = useQuery<CycleBin[]>({ queryKey: ["/api/cycle-counts"] });
  
  const { data: inventoryData = [], isLoading: inventoryLoading } = useInventory();
  const { data: locationsData = [], isLoading: locationsLoading } = useLocations();

  const inventory = inventoryData as any[];

  const { data: binsData = [] } = useBins();
  const { data: storeRoomsData = [] } = useStoreRooms();
  const bins = binsData as any[];
  const storeRooms = storeRoomsData as any[];

  /**
   * Stock is counted by store room. A part kept in several store rooms is counted once per room
   * (each with that room's stock and bin); a part not in a store room yet goes by its bin.
   */
  const { data: stockRows = [] } = usePartStock();
  const lines = inventory.flatMap((item: any) => {
    const held = stockRows.filter((r) => r.partId === item.id);
    return held.length
      ? held.map((r) => ({ ...item, key: `${item.id}@${r.storeRoomId}`, stock: r.stock, binId: r.binId, storeRoomId: r.storeRoomId, area: r.storeRoomName }))
      : [{ ...item, key: item.id, storeRoomId: null, area: null }];
  });
  const NO_BIN = "No bin assigned";
  const areaOf = (item: any): string => {
    if (item.area) return item.area;
    const bin = bins.find((b) => b.id === item.binId);
    const room = bin && storeRooms.find((r) => r.id === bin.storeRoomId);
    return room ? room.name : NO_BIN;
  };

  const inventoryLocations = Array.from(new Set(lines.map(areaOf))).sort((a, b) =>
    a === NO_BIN ? 1 : b === NO_BIN ? -1 : a.localeCompare(b));

  const handleLocationToggle = (loc: string) => {
    setSelectedLocations(prev => 
      prev.includes(loc) 
        ? prev.filter(l => l !== loc)
        : [...prev, loc]
    );
  };

  const filteredInventory = lines.filter((item: any) => 
    (mode === "bins" ? selectedBins.includes(item.binId) : selectedLocations.includes(areaOf(item))) &&
    matchesSearch(searchQuery, item.id, item.name, item.category, item.manufacturerPartNo, item.binId)
  );

  const startStockTake = () => {
    if (selectedLocations.length === 0) {
      toast({
        title: "No store rooms selected",
        description: "Please select at least one store room or bin to count.",
        variant: "destructive"
      });
      return;
    }
    
    setMode("rooms");
    const initialCounts: Record<string, number> = {};
    const initialReasons: Record<string, string> = {};
    filteredInventory.forEach((item: any) => {
      initialCounts[item.key] = item.stock;
    });
    setCountedItems(initialCounts);
    setReasons(initialReasons);
    setStep(2);
  };

  const handleCountChange = (id: string, value: string, currentStock: number) => {
    const num = parseInt(value, 10);
    if (!isNaN(num) && num >= 0) {
      setCountedItems(prev => ({ ...prev, [id]: num }));
      
      const variance = num - currentStock;
      if (variance > 0) {
        setReasons(prev => ({ ...prev, [id]: "Stock In" }));
      } else if (variance < 0) {
        setReasons(prev => ({ ...prev, [id]: "Stock Out - Missing" }));
      } else {
        setReasons(prev => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    } else if (value === "") {
      setCountedItems(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setReasons(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const handleReasonChange = (id: string, reason: string) => {
    setReasons(prev => ({ ...prev, [id]: reason }));
  };

  // One request: the server records every count and adjusts any difference through the ledger.
  const submitStockTake = async () => {
    const counts = filteredInventory
      .filter((item: any) => countedItems[item.key] !== undefined)
      .map((item: any) => ({ partId: item.id, storeRoomId: item.storeRoomId ?? undefined, counted: countedItems[item.key], reason: reasons[item.key] || undefined }));
    const binIds = mode === "bins" ? selectedBins : [];
    if (counts.length === 0 && binIds.length === 0) {
      toast({ title: "Nothing counted", description: "Enter at least one count first.", variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiRequest("POST", "/api/stock/stock-take", { counts, binIds, reference: mode === "bins" ? "Cycle check" : "Stock take" });
      const result: { counted: number; adjusted: number; valueChange: number; binsCounted: number } = await res.json();
      for (const key of ["/api/transactions", "/api/inventory", "/api/part-stock", "/api/dashboard/summary", "/api/cycle-counts", "/api/bins"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      const value = result.valueChange === 0 ? "" : ` (${result.valueChange > 0 ? "+" : "−"}£${Math.abs(result.valueChange).toFixed(2)})`;
      toast({
        title: "Stock take saved",
        description: `${result.counted} part${result.counted === 1 ? "" : "s"} counted, ${result.adjusted} adjusted${value}. ${result.binsCounted} bin${result.binsCounted === 1 ? "" : "s"} date-stamped as counted today.`,
      });
      setTimeout(() => {
        setStep(1);
        setSelectedLocations([]);
        setSelectedBins([]);
        setMode("rooms");
        setCountedItems({});
        setReasons({});
      }, 1500);
    } catch (error: any) {
      toast({ title: "Stock take not saved", description: error?.message ?? "Please try again.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (inventoryLoading) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Cycle Check</h1>
          <p className="text-muted-foreground mt-1">Audit and update inventory levels with discrepancy reasons.</p>
        </div>
        <div className="flex gap-2">
          {step === 1 && (
            <Button asChild variant="outline" className="gap-2">
              <Link href="/transactions">
                <History className="size-4" /> View Activity Logs
              </Link>
            </Button>
          )}
          {step === 2 && (
            <>
              <Button variant="outline" onClick={() => setStep(1)}>
                Back to Selection
              </Button>
              <Button onClick={submitStockTake} className="gap-2" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                {isSubmitting ? "Submitting..." : "Complete Cycle Check"}
              </Button>
            </>
          )}
        </div>
      </div>

      {step === 1 ? (
        <div className="grid md:grid-cols-2 gap-6">
          <Card className="shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center">
                <ClipboardList className="mr-2 size-5 text-primary" />
                Select Store Rooms
              </CardTitle>
              <CardDescription>
                Choose the store rooms or bins you want to cycle check.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex items-center space-x-2 pb-4 border-b">
                  <Checkbox 
                    id="select-all" 
                    checked={selectedLocations.length === inventoryLocations.length && inventoryLocations.length > 0}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setSelectedLocations([...inventoryLocations]);
                      } else {
                        setSelectedLocations([]);
                      }
                    }}
                  />
                  <label htmlFor="select-all" className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">
                    Select All Store Rooms
                  </label>
                </div>
                
                <div className="space-y-3 max-h-[400px] overflow-y-auto pr-4">
                  {inventoryLocations.map((loc) => (
                    <div key={loc} className="flex items-center space-x-3 bg-muted/30 p-3 rounded-md hover:bg-muted/50 transition-colors">
                      <Checkbox 
                        id={`loc-${loc}`} 
                        checked={selectedLocations.includes(loc)}
                        onCheckedChange={() => handleLocationToggle(loc)}
                      />
                      <div className="flex-1">
                        <label htmlFor={`loc-${loc}`} className="text-sm font-medium leading-none cursor-pointer flex justify-between w-full">
                          <span>{loc}</span>
                          <Badge variant="secondary" className="text-xs">
                            {lines.filter((i: any) => areaOf(i) === loc).length} items
                          </Badge>
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
                
                <div className="pt-4 flex justify-end">
                  <Button onClick={startStockTake} disabled={selectedLocations.length === 0} className="gap-2 w-full md:w-auto">
                    Start Counting <ArrowRight className="size-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
          
          <CycleCountPanel cycle={cycle} selected={selectedBins} onSelect={setSelectedBins} showAll={showAllBins} onShowAll={setShowAllBins}
            onStart={() => {
              const initialCounts: Record<string, number> = {};
              lines.filter((item: any) => selectedBins.includes(item.binId)).forEach((item: any) => { initialCounts[item.key] = item.stock; });
              setMode("bins");
              setCountedItems(initialCounts);
              setReasons({});
              setStep(2);
            }} />
        </div>
      ) : (
        <Card className="shadow-sm">
          <CardHeader className="pb-3 border-b">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <CardTitle>Count Items</CardTitle>
                <CardDescription className="flex items-center mt-1">
                  {mode === "bins"
                    ? `Cycle check: ${filteredInventory.length} items in ${selectedBins.length} bin(s). Every bin is date-stamped as counted when you save, including empty ones.`
                    : `Counting ${filteredInventory.length} items across ${selectedLocations.length} store room(s).`}
                </CardDescription>
              </div>
              <div className="relative w-full md:w-64">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input 
                  placeholder="Filter items..." 
                  className="pl-9 bg-background" 
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mt-4">
              {selectedLocations.map(loc => (
                <Badge key={loc} variant="secondary" className="bg-primary/10 text-primary hover:bg-primary/20">{loc}</Badge>
              ))}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <TableHead className="w-[100px] px-4">Part #</TableHead>
                  <TableHead>Item Name</TableHead>
                  <TableHead>Bin</TableHead>
                  <TableHead className="text-right">System Stock</TableHead>
                  <TableHead className="w-[150px] text-right px-4">Actual Count</TableHead>
                  <TableHead className="w-[100px] text-center">Variance</TableHead>
                  <TableHead className="w-[200px]">Reason for Variance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredInventory.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-32 text-center text-muted-foreground">
                      No items found for the selected store rooms.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredInventory.map((item: any) => {
                    const count = countedItems[item.key] !== undefined ? countedItems[item.key] : '';
                    const numCount = typeof count === 'number' ? count : 0;
                    const variance = numCount - item.stock;
                    const hasVariance = variance !== 0 && typeof count === 'number';
                    
                    return (
                      <TableRow key={item.key} className={cn(hasVariance && "bg-orange-50/50 dark:bg-orange-950/20")}>
                        <TableCell className="font-mono text-xs px-4">{item.id}</TableCell>
                        <TableCell className="font-medium">{item.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">{item.binId ?? areaOf(item)}</Badge>
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {item.stock} {item.unit}
                        </TableCell>
                        <TableCell className="px-4">
                          <div className="flex items-center justify-end gap-2">
                            <Input 
                              type="number" 
                              min="0"
                              className={cn(
                                "w-24 text-right font-medium text-base h-10",
                                hasVariance && "border-orange-300 focus-visible:ring-orange-500"
                              )}
                              value={count}
                              onChange={(e) => handleCountChange(item.key, e.target.value, item.stock)}
                              onBlur={(e) => {
                                if (e.target.value === "") {
                                  handleCountChange(item.key, "0", item.stock);
                                }
                              }}
                            />
                            <span className="text-xs text-muted-foreground w-8">{item.unit}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          {hasVariance ? (
                            <div className="flex items-center justify-center text-xs font-bold">
                              <span className={variance > 0 ? "text-green-600" : "text-red-600"}>
                                {variance > 0 ? "+" : ""}{variance}
                              </span>
                              <AlertTriangle className="size-3 ml-1 text-orange-500" />
                            </div>
                          ) : (
                            <CheckCircle2 className="size-4 text-green-500 mx-auto opacity-50" />
                          )}
                        </TableCell>
                        <TableCell>
                          {hasVariance ? (
                            <Select 
                              value={reasons[item.key] || ""} 
                              onValueChange={(val) => handleReasonChange(item.key, val)}
                            >
                              <SelectTrigger className="h-9">
                                <SelectValue placeholder="Select Reason" />
                              </SelectTrigger>
                              <SelectContent>
                                {variance > 0 ? (
                                  <>
                                    <SelectItem value="Stock In">Stock In (Found)</SelectItem>
                                    <SelectItem value="Data Entry Error">Data Entry Error Correction</SelectItem>
                                  </>
                                ) : (
                                  <>
                                    <SelectItem value="Stock Out - Missing">Stock Out - Missing</SelectItem>
                                    <SelectItem value="Stock Out - Damaged">Stock Out - Damaged</SelectItem>
                                    <SelectItem value="Expired/Obsolete">Expired / Obsolete</SelectItem>
                                  </>
                                )}
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="text-xs text-muted-foreground italic pl-3">No variance</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </Layout>
  );
}

type CycleBin = {
  binId: string; description: string | null; storeRoomId: string; storeRoomName: string; siteId: string;
  lastCountedAt: string | null; everyMonths: number; ownCycle: boolean; dueDate: string | null;
  status: "Never counted" | "Overdue" | "Due soon" | "Counted"; parts: number;
};

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

/** Bins due their inventory cycle check, to tick and count. */
function CycleCountPanel({ cycle, selected, onSelect, showAll, onShowAll, onStart }: {
  cycle: CycleBin[]; selected: string[]; onSelect: (ids: string[]) => void; showAll: boolean; onShowAll: (v: boolean) => void; onStart: () => void;
}) {
  const due = cycle.filter((b) => b.status === "Never counted" || b.status === "Overdue");
  const shown = showAll ? cycle : cycle.filter((b) => b.status !== "Counted");
  const toggle = (id: string, on: boolean) => onSelect(on ? Array.from(new Set([...selected, id])) : selected.filter((x) => x !== id));
  const tone: Record<CycleBin["status"], string> = {
    "Never counted": "border-red-300 bg-red-50 text-red-700", Overdue: "border-red-300 bg-red-50 text-red-700",
    "Due soon": "border-amber-300 bg-amber-50 text-amber-800", Counted: "border-green-200 bg-green-50 text-green-700",
  };
  return (
    <Card className="shadow-sm" id="cycle">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-3">
          <span className="flex items-center"><CalendarClock className="mr-2 size-5 text-primary" />Cycle count</span>
          {due.length > 0 && <Badge variant="destructive">{due.length} due</Badge>}
        </CardTitle>
        <CardDescription>
          Each bin is counted at least every few months (its store room's cycle, or its own). Tick bins to count; saving date-stamps them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={due.length === 0} onClick={() => onSelect(Array.from(new Set([...selected, ...due.map((b) => b.binId)])))} data-testid="button-tick-due-bins">
            Tick all due ({due.length})
          </Button>
          {selected.length > 0 && <Button size="sm" variant="ghost" onClick={() => onSelect([])}>Clear</Button>}
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <Checkbox checked={showAll} onCheckedChange={(v) => onShowAll(v === true)} /> Show all bins
          </label>
        </div>
        <div className="max-h-[360px] overflow-y-auto rounded-md border">
          {shown.length === 0 ? (
            <p className="p-6 text-sm text-center text-muted-foreground">{cycle.length === 0 ? "No bins set up yet (Store rooms page)." : "Every bin is up to date."}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 p-2"><span className="sr-only">Tick</span></th>
                  <th className="p-2 text-left">Bin</th>
                  <th className="p-2 text-left">Last counted</th>
                  <th className="p-2 text-left">Due</th>
                  <th className="p-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((b) => (
                  <tr key={b.binId} className="border-t">
                    <td className="p-2 text-center">
                      <Checkbox checked={selected.includes(b.binId)} onCheckedChange={(v) => toggle(b.binId, v === true)} aria-label={`Count bin ${b.binId}`} data-testid={`checkbox-cycle-bin-${b.binId}`} />
                    </td>
                    <td className="p-2">
                      <div className="font-mono font-semibold">{b.binId}</div>
                      <div className="text-xs text-muted-foreground">{b.storeRoomName} · {b.parts} part{b.parts === 1 ? "" : "s"}</div>
                    </td>
                    <td className="p-2 whitespace-nowrap">{fmtDate(b.lastCountedAt)}</td>
                    <td className="p-2 whitespace-nowrap">
                      {b.dueDate ? fmtDate(b.dueDate) : "Now"}
                      <div className="text-[11px] text-muted-foreground">every {b.everyMonths} month{b.everyMonths === 1 ? "" : "s"}{b.ownCycle ? " (bin)" : ""}</div>
                    </td>
                    <td className="p-2"><Badge variant="outline" className={cn("whitespace-nowrap", tone[b.status])}>{b.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex justify-end">
          <Button onClick={onStart} disabled={selected.length === 0} className="gap-2" data-testid="button-start-cycle-count">
            Count {selected.length || ""} bin{selected.length === 1 ? "" : "s"} <ArrowRight className="size-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
