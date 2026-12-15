import { useMemo, useState } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useBins, useInventory, usePartStock, type PartStockRow } from "@/hooks/use-data";
import { RoomFilterSheet } from "./Stores";
import { matchesSearch } from "@/lib/search";
import { HOME_CURRENCY, formatMoney } from "@shared/constants";
import { cn } from "@/lib/utils";
import { Btn, Card, Chip, Empty, Field, Icon, Screen, Sheet, Spinner, TopBar, enc, inputCls, post, refreshMobile, useRun } from "./ui";
import type { MyDay } from "./Today";

type Part = { id: string; name: string; category: string | null; stock: number; minStock: number; unit: string; unitCost: string | null; binId: string | null; manufacturerPartNo: string | null; primarySupplierId: string | null };
type Common = { id: string; name: string; stock: number; unit: string; timesUsed: number }[];

const money = (v: number) => formatMoney(v, HOME_CURRENCY).replace(` ${HOME_CURRENCY}`, "");

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="flex gap-2">
      <label className="relative flex-1">
        <span className="sr-only">Search</span>
        <Icon name="search" className="absolute left-3 top-3.5 text-[#4B5E73]" />
        <input className={cn(inputCls, "pl-10")} type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      </label>
      <Link href="/m/scan" aria-label="Scan a label" className="size-12 rounded-xl bg-[#1E2B5F] text-[#F28C28] flex items-center justify-center"><Icon name="scan" strokeWidth={2.2} /></Link>
    </div>
  );
}

function PartRow({ p, href, right }: { p: Part | Common[number]; href: string; right?: React.ReactNode }) {
  const low = "minStock" in p && p.stock <= p.minStock;
  return (
    <Link href={href} className="bg-white rounded-2xl px-4 py-3 flex items-center gap-3 min-h-16 active:bg-[#F9FAFB]">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold truncate">{p.name}</span>
        <span className="block text-xs text-[#4B5E73] truncate"><span className="font-mono">{p.id}</span>{"binId" in p && p.binId ? ` · ${p.binId}` : ""}{"timesUsed" in p ? ` · used ${p.timesUsed}× on this asset` : ""}</span>
      </span>
      {right ?? <span className={cn("text-sm font-semibold whitespace-nowrap", p.stock <= 0 ? "text-red-700" : low ? "text-[#B45309]" : "")}>{p.stock} {p.unit}</span>}
    </Link>
  );
}

/* --------------------------------------------------------------- stock list */

export function StockList() {
  const params = new URLSearchParams(useSearch());
  const assetId = params.get("asset");
  const { data: parts = [], isLoading } = useInventory();
  const { data: common = [] } = useQuery<Common>({ queryKey: ["/api/assets", enc(assetId ?? ""), "common-parts"], enabled: !!assetId });
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(params.get("low") === "1");
  // Store room filter (null = all): parts kept in the ticked rooms, with their stock there.
  const [roomFilter, setRoomFilter] = useState<string[] | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const { data: stockRows = [] } = usePartStock();
  const { data: binsData = [] } = useBins();
  const scopedParts = useMemo(() => {
    if (!roomFilter) return parts as Part[];
    const binRoom = new Map((binsData as { id: string; storeRoomId: string }[]).map((b) => [b.id, b.storeRoomId]));
    return (parts as Part[]).flatMap((p) => {
      const held = stockRows.filter((r) => r.partId === p.id);
      if (!held.length) return p.binId && roomFilter.includes(binRoom.get(p.binId) ?? "") ? [p] : [];
      const inRooms = held.filter((r) => roomFilter.includes(r.storeRoomId));
      if (!inRooms.length) return [];
      return [{ ...p, stock: inRooms.reduce((n, r) => n + r.stock, 0), minStock: inRooms.reduce((n, r) => n + r.minStock, 0), binId: inRooms.length === 1 ? inRooms[0].binId : p.binId }];
    });
  }, [parts, stockRows, binsData, roomFilter]);
  const list = useMemo(() => scopedParts
    .filter((p) => (!lowOnly || p.stock <= p.minStock) && matchesSearch(q, p.id, p.name, p.category, p.manufacturerPartNo, p.binId))
    .slice(0, 100), [scopedParts, q, lowOnly]);
  const lowCount = scopedParts.filter((p) => p.stock <= p.minStock).length;

  return (
    <Screen header={<TopBar title="Stock" sub={assetId ? `Parts for ${assetId}` : `${(parts as Part[]).length} parts`} />}>
      <div className="p-4 flex flex-col gap-2.5">
        <SearchBox value={q} onChange={setQ} placeholder="Part name, number or bin" />
        <div className="flex gap-2 flex-wrap">
          <button type="button" aria-pressed={lowOnly} onClick={() => setLowOnly(!lowOnly)} className={cn("min-h-9 px-3 rounded-full text-sm font-semibold", lowOnly ? "bg-[#1E2B5F] text-white" : "bg-white")}>Low stock {lowCount}</button>
          <button type="button" onClick={() => setFilterOpen(true)} className={cn("min-h-9 px-3 rounded-full text-sm font-semibold", roomFilter ? "bg-[#1E2B5F] text-white" : "bg-white")}>
            {roomFilter ? `${roomFilter.length} store room${roomFilter.length === 1 ? "" : "s"}` : "All store rooms"}
          </button>
          <Link href="/m/stores" className="min-h-9 px-3 rounded-full text-sm font-semibold bg-white inline-flex items-center gap-1"><Icon name="box" className="size-4" /> Store rooms</Link>
        </div>
        <RoomFilterSheet open={filterOpen} onClose={() => setFilterOpen(false)} value={roomFilter} onChange={setRoomFilter} />
        {assetId && common.length > 0 && !q && (
          <>
            <h2 className="text-[13px] font-semibold text-[#4B5E73] mt-1">Often used on {assetId}</h2>
            {common.map((p) => <PartRow key={`c-${p.id}`} p={p} href={`/m/part/${enc(p.id)}`} />)}
            <h2 className="text-[13px] font-semibold text-[#4B5E73] mt-2">All parts</h2>
          </>
        )}
        {isLoading ? <Spinner /> : list.length === 0 ? <Empty icon="box" title="No parts match" /> : list.map((p) => <PartRow key={p.id} p={p} href={`/m/part/${enc(p.id)}`} />)}
        {list.length === 100 && <p className="text-center text-xs text-[#4B5E73]">Showing the first 100. Search to narrow it down.</p>}
      </div>
    </Screen>
  );
}

/* --------------------------------------------------------------- part page */

export function PartPage() {
  const { id: raw } = useParams<{ id: string }>();
  const id = decodeURIComponent(raw ?? "");
  const { data: parts = [], isLoading } = useInventory();
  const { data: day } = useQuery<MyDay>({ queryKey: ["/api/me/today"] });
  const part = (parts as Part[]).find((p) => p.id.toLowerCase() === id.toLowerCase());
  const [mode, setMode] = useState<null | "issue" | "return">(null);
  const [qty, setQty] = useState(1);
  const [jobId, setJobId] = useState("");
  const [roomId, setRoomId] = useState<string | null>(null);
  const { busy, run } = useRun();
  const { data: stockRows = [] } = usePartStock();

  if (isLoading) return <Screen header={<TopBar title="Part" back="/m/stock" />}><Spinner /></Screen>;
  if (!part) return <Screen header={<TopBar title="Part" back="/m/stock" />}><Empty icon="search" title={`No part ${id}`} /></Screen>;
  const myJobs = day?.jobs ?? [];
  const held = stockRows.filter((r) => r.partId === part.id);
  const room = held.length === 1 ? held[0] : held.find((r) => r.storeRoomId === roomId);
  const available = room ? room.stock : part.stock;
  const needRoom = mode === "issue" && held.length > 1 && !room;
  const move = async () => {
    const type = mode === "issue" ? "Job Issue" : "Return to Stores";
    const ok = await run(() => post("/api/stock/movements", { partId: part.id, type, quantity: qty, jobId: jobId || null, storeRoomId: room?.storeRoomId ?? null }),
      mode === "issue" ? `${qty} issued${jobId ? ` to ${jobId}` : ""}` : `${qty} returned to stores`);
    if (ok !== undefined) { setMode(null); setQty(1); refreshMobile(); }
  };

  return (
    <Screen header={<TopBar title={part.name} sub={part.id} back="/m/stock" />}
      footer={<div className="grid grid-cols-2 gap-2.5"><Btn variant="outline" className="h-[52px]" onClick={() => { setMode("return"); setQty(1); setJobId(""); setRoomId(null); }}><Icon name="undo" /> Return</Btn><Btn className="h-[52px]" disabled={part.stock <= 0} onClick={() => { setMode("issue"); setQty(1); setRoomId(null); setJobId(myJobs.find((j) => j.status === "In Progress")?.id ?? ""); }}><Icon name="plus" /> Issue</Btn></div>}>
      <div className="p-4 flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-2 text-center">
          {[["In stock", `${part.stock}`], ["Minimum", `${part.minStock}`], ["Unit cost", part.unitCost ? money(Number(part.unitCost)) : "—"]].map(([k, v]) => (
            <div key={k} className="bg-white rounded-2xl py-3"><p className="text-[11px] text-[#4B5E73]">{k}</p><p className={cn("text-xl font-bold", k === "In stock" && part.stock <= part.minStock && "text-[#B45309]")}>{v}</p></div>
          ))}
        </div>
        {part.stock <= part.minStock && <p className="rounded-xl bg-[#FEF3C7] text-[#78350F] text-sm p-3">At or below minimum. It shows in purchasing's restock suggestions.</p>}
        {held.length > 1 && (
          <Card>
            <p className="text-[13px] font-semibold text-[#4B5E73] mb-1.5">Store rooms</p>
            <ul className="flex flex-col gap-1.5 text-sm">
              {held.map((r) => (
                <li key={r.storeRoomId} className="flex justify-between gap-3">
                  <span>{r.storeRoomName}{r.binId ? <span className="text-[#4B5E73]"> · {r.binId}</span> : null}</span>
                  <span className={cn("font-semibold", r.minStock > 0 && r.stock < r.minStock && "text-[#B45309]")}>{r.stock} {part.unit}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            {[["Bin", part.binId], ["Category", part.category], ["Maker's part no.", part.manufacturerPartNo], ["Unit", part.unit]].filter(([, v]) => v).map(([k, v]) => (
              <div key={k as string} className="contents"><dt className="text-[#4B5E73]">{k}</dt><dd className="font-medium break-words">{k === "Bin" ? <Link href={`/m/bin/${enc(v as string)}`} className="underline">{v}</Link> : v}</dd></div>
            ))}
          </dl>
        </Card>
      </div>

      <Sheet open={!!mode} onClose={() => setMode(null)} title={mode === "issue" ? `Issue ${part.name}` : `Return ${part.name}`}>
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Quantity</span>
            <div className="flex items-center gap-1">
              <Btn variant="soft" className="size-12 p-0 text-2xl" aria-label="One fewer" onClick={() => setQty(Math.max(1, qty - 1))}>−</Btn>
              <span className="w-14 text-center text-2xl font-bold" aria-live="polite">{qty}</span>
              <Btn variant="soft" className="size-12 p-0 text-2xl" aria-label="One more" onClick={() => setQty(mode === "issue" ? Math.min(available, qty + 1) : qty + 1)}>+</Btn>
            </div>
          </div>
          <RoomChips rooms={held} value={roomId} onChange={setRoomId} unit={part.unit}
            label={mode === "issue" ? "From store room" : "Back to store room"} optionalLabel={mode === "return" ? "Where it came from" : undefined} />
          <Field label={mode === "issue" ? "To job" : "From job (optional)"}>
            <select className={inputCls} value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">{mode === "issue" ? "No job (general use)" : "Not from a job"}</option>
              {myJobs.map((j) => <option key={j.id} value={j.id}>{j.id} · {j.title}</option>)}
            </select>
          </Field>
          {mode === "issue" && !needRoom && (room ? room.minStock > 0 && room.stock - qty < room.minStock : part.stock - qty < part.minStock) && <p className="rounded-xl bg-[#FEF3C7] text-[#78350F] text-sm p-3">Stock{room && held.length > 1 ? ` in ${room.storeRoomName}` : ""} will be {available - qty}, below the minimum of {room ? room.minStock : part.minStock}.</p>}
          <Btn className="h-12" disabled={busy || needRoom || (mode === "issue" && qty > available)} onClick={move}>{mode === "issue" ? `Issue ${qty}` : `Return ${qty}`}</Btn>
        </div>
      </Sheet>
    </Screen>
  );
}

/* --------------------------------------------------------------- bin page */

export function BinPage() {
  const { id: raw } = useParams<{ id: string }>();
  const id = decodeURIComponent(raw ?? "");
  const { data: parts = [], isLoading } = useInventory();
  const { data: bins = [] } = useBins();
  const bin = (bins as any[]).find((b) => b.id.toLowerCase() === id.toLowerCase());
  const { data: stockRows = [] } = usePartStock();
  const inRoomBin = new Set(stockRows.filter((r) => (r.binId ?? "").toLowerCase() === id.toLowerCase()).map((r) => r.partId));
  const inBin = (parts as Part[]).filter((p) => inRoomBin.has(p.id) || (p.binId ?? "").toLowerCase() === id.toLowerCase());
  return (
    <Screen header={<TopBar title={`Bin ${bin?.id ?? id}`} back="/m/stock"
      sub={[bin?.description, bin ? (bin.lastCountedAt ? `Counted ${new Date(`${String(bin.lastCountedAt).slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : "Never counted") : null].filter(Boolean).join(" · ") || undefined} />}>
      <div className="p-4 flex flex-col gap-2.5">
        {isLoading ? <Spinner /> : inBin.length === 0 ? <Empty icon="box" title="Nothing recorded in this bin" /> : inBin.map((p) => <PartRow key={p.id} p={p} href={`/m/part/${enc(p.id)}`} />)}
      </div>
    </Screen>
  );
}

/* --------------------------------------------------------------- issue to a job */

export function IssueToJob() {
  const { jobId: raw } = useParams<{ jobId: string }>();
  const jobId = decodeURIComponent(raw ?? "");
  const [, navigate] = useLocation();
  const { data: parts = [] } = useInventory();
  const { data: job } = useQuery<{ id: string; title: string; assetId: string | null; assetName: string | null }>({ queryKey: ["/api/jobs", enc(jobId), "record"] });
  const { data: common = [] } = useQuery<Common>({ queryKey: ["/api/assets", enc(job?.assetId ?? ""), "common-parts"], enabled: !!job?.assetId });
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Part | null>(null);
  const [qty, setQty] = useState(1);
  const [roomId, setRoomId] = useState<string | null>(null);
  const { busy, run } = useRun();
  const { data: stockRows = [] } = usePartStock();
  const held = picked ? stockRows.filter((r) => r.partId === picked.id) : [];
  const room = held.length === 1 ? held[0] : held.find((r) => r.storeRoomId === roomId);
  const available = picked ? (room ? room.stock : picked.stock) : 0;
  const needRoom = held.length > 1 && !room;
  const list = useMemo(() => (q.trim() ? (parts as Part[]).filter((p) => matchesSearch(q, p.id, p.name, p.category, p.manufacturerPartNo, p.binId)).slice(0, 40) : []), [parts, q]);
  const pick = (id: string) => { const p = (parts as Part[]).find((x) => x.id === id); if (p) { setPicked(p); setQty(1); setRoomId(null); } };
  const issue = async () => {
    if (!picked) return;
    const ok = await run(() => post("/api/stock/movements", { partId: picked.id, type: "Job Issue", quantity: qty, jobId, storeRoomId: room?.storeRoomId ?? null }), `${qty} × ${picked.name} issued`);
    if (ok !== undefined) { refreshMobile(); navigate(`/m/job/${enc(jobId)}`); }
  };

  return (
    <Screen tabs={false} header={<TopBar title="Issue part" sub={<>to <span className="font-mono">{jobId}</span>{job?.assetName ? ` · ${job.assetName}` : ""}</>} back={`/m/job/${enc(jobId)}`} />}
      footer={picked ? <Btn className="w-full h-[52px] text-base" disabled={busy || needRoom || qty > available} onClick={issue}>Issue {qty} to job · {money(qty * Number(picked.unitCost ?? 0))}</Btn> : undefined}>
      <div className="p-4 flex flex-col gap-3">
        <SearchBox value={q} onChange={setQ} placeholder="Search parts" />
        {picked && (
          <Card className="border-2 border-[#F28C28] flex flex-col gap-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><p className="text-[17px] font-bold">{picked.name}</p><p className="text-[13px] text-[#4B5E73]"><span className="font-mono">{picked.id}</span>{picked.binId ? ` · Bin ${picked.binId}` : ""}</p></div>
              <button type="button" aria-label="Choose another part" onClick={() => setPicked(null)} className="size-9 flex items-center justify-center text-[#4B5E73]"><Icon name="close" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[["In stock", picked.stock], ["Minimum", picked.minStock], ["Unit cost", picked.unitCost ? money(Number(picked.unitCost)) : "—"]].map(([k, v]) => (
                <div key={k as string} className="bg-[#F4F6F9] rounded-xl py-2"><p className="text-[11px] text-[#4B5E73]">{k}</p><p className="text-lg font-bold">{v}</p></div>
              ))}
            </div>
            <RoomChips rooms={held} value={roomId} onChange={setRoomId} unit={picked.unit} />
            <div className="flex items-center justify-between">
              <span className="font-semibold">Quantity</span>
              <div className="flex items-center gap-1">
                <Btn variant="soft" className="size-12 p-0 text-2xl" aria-label="One fewer" onClick={() => setQty(Math.max(1, qty - 1))}>−</Btn>
                <span className="w-14 text-center text-2xl font-bold" aria-live="polite">{qty}</span>
                <Btn variant="soft" className="size-12 p-0 text-2xl" aria-label="One more" onClick={() => setQty(Math.min(Math.max(available, 1), qty + 1))}>+</Btn>
              </div>
            </div>
            {needRoom ? <p className="text-sm text-[#4B5E73]">This part is kept in {held.length} store rooms: choose which one you're taking it from.</p>
              : available <= 0 ? <p className="rounded-xl bg-red-50 text-red-800 text-sm p-3">None in stock{room && held.length > 1 ? ` in ${room.storeRoomName}` : ""}. Ask purchasing, or raise a PO for this job on the full site.</p>
              : available - qty < (room ? room.minStock : picked.minStock)
                ? <p className="rounded-xl bg-[#FEF3C7] text-[#78350F] text-sm p-3">Stock will be <strong>{available - qty}</strong>, below the minimum of {room ? room.minStock : picked.minStock}. It will show in restock suggestions.</p>
                : <p className="text-sm text-[#4B5E73]">Stock after issue: <strong className="text-[#1E2B5F]">{available - qty}</strong></p>}
          </Card>
        )}
        {!q.trim() && !picked && common.length > 0 && (
          <>
            <h2 className="text-[13px] font-semibold text-[#4B5E73]">Often used on this asset</h2>
            {common.map((p) => (
              <button key={p.id} type="button" onClick={() => pick(p.id)} className="bg-white rounded-2xl px-4 py-3 flex items-center justify-between gap-3 min-h-14 text-left">
                <span className="min-w-0"><span className="block font-semibold truncate">{p.name}</span><span className="text-xs text-[#4B5E73]">Used {p.timesUsed}× · {p.stock} {p.unit} in stock</span></span>
                <Icon name="plus" className="text-[#4B5E73]" />
              </button>
            ))}
          </>
        )}
        {!picked && list.map((p) => (
          <button key={p.id} type="button" onClick={() => pick(p.id)} className="bg-white rounded-2xl px-4 py-3 flex items-center justify-between gap-3 min-h-14 text-left">
            <span className="min-w-0"><span className="block font-semibold truncate">{p.name}</span><span className="text-xs text-[#4B5E73]"><span className="font-mono">{p.id}</span>{p.binId ? ` · ${p.binId}` : ""}</span></span>
            <Chip tone={p.stock <= 0 ? "red" : p.stock <= p.minStock ? "amber" : "grey"}>{p.stock} {p.unit}</Chip>
          </button>
        ))}
        {!picked && q.trim() && list.length === 0 && <Empty icon="search" title="No parts match" />}
        {!picked && !q.trim() && common.length === 0 && <p className="text-sm text-[#4B5E73] text-center py-6">Search for a part, or scan its label.</p>}
      </div>
    </Screen>
  );
}

/* --------------------------------------------------------------- store room choice */

/** Big tap targets for choosing which store room, shown when a part is kept in more than one. */
function RoomChips({ rooms, value, onChange, unit, label = "From store room", optionalLabel }: {
  rooms: PartStockRow[]; value: string | null; onChange: (id: string | null) => void; unit: string; label?: string;
  /** Offer a "let the system decide" choice (e.g. a return goes back where it was issued from). */
  optionalLabel?: string;
}) {
  if (rooms.length <= 1) return null;
  const opt = "min-h-12 rounded-xl px-3 py-2 text-left border-2 text-sm";
  return (
    <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={label}>
      <span className="font-semibold">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        {optionalLabel && (
          <button type="button" role="radio" aria-checked={value === null} onClick={() => onChange(null)}
            className={cn(opt, value === null ? "border-[#F28C28] bg-[#FFF3E6]" : "border-transparent bg-[#F4F6F9]")}>
            <span className="block font-semibold">{optionalLabel}</span>
          </button>
        )}
        {rooms.map((r) => (
          <button key={r.storeRoomId} type="button" role="radio" aria-checked={value === r.storeRoomId} onClick={() => onChange(r.storeRoomId)}
            className={cn(opt, value === r.storeRoomId ? "border-[#F28C28] bg-[#FFF3E6]" : "border-transparent bg-[#F4F6F9]")}>
            <span className="block font-semibold truncate">{r.storeRoomName}</span>
            <span className={cn("text-xs", r.stock <= 0 ? "text-red-700" : "text-[#4B5E73]")}>{r.stock} {unit}{r.binId ? ` · ${r.binId}` : ""}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
