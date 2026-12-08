import Layout from "@/components/Layout";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileText, Loader2, Search } from "lucide-react";
import { matchesSearch } from "@/lib/search";
import { formatMoney } from "@shared/constants";
import { PoStatusBadge, formatDate, type PoSummary } from "@/components/po";

type InvoiceRow = {
  id: number; poId: string; invoiceNumber: string; invoiceDate: string; dueDate: string | null; deliveryNote: string | null;
  currency: string; net: string; vat: string; total: string; enteredBy: string | null; enteredAt: string;
  vendor: string; supplierId: string | null; poStatus: string;
};

const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

export default function Invoices() {
  const [, navigate] = useLocation();
  const [view, setView] = useState<"invoices" | "awaiting">("invoices");
  const [search, setSearch] = useState("");
  const { data: invoices = [], isLoading } = useQuery<InvoiceRow[]>({ queryKey: ["/api/supplier-invoices"] });
  const { data: pos = [] } = useQuery<PoSummary[]>({ queryKey: ["/api/purchase-orders"] });
  const today = ukToday();

  const q = search.trim().toLowerCase();
  const rows = useMemo(() => invoices.filter((i) => matchesSearch(q, i.invoiceNumber, i.poId, i.vendor, i.deliveryNote, i.currency)), [invoices, q]);
  // Delivered (fully or closed short) but not yet marked fully invoiced.
  const awaiting = useMemo(() => pos.filter((p) => ["Partial Delivery", "Fully Delivered", "Closed"].includes(p.status) && (p.received ?? 0) > 0)
    .filter((p) => matchesSearch(q, p.id, p.vendor, p.currency)), [pos, q]);

  // Totals by currency: different currencies are never added together.
  const byCurrency = useMemo(() => {
    const m = new Map<string, { total: number; due: number }>();
    for (const i of invoices.filter((x) => x.poStatus !== "Cancelled")) {
      const e = m.get(i.currency) ?? { total: 0, due: 0 };
      e.total += Number(i.total);
      if (i.dueDate && i.dueDate < today) e.due += Number(i.total);
      m.set(i.currency, e);
    }
    return Array.from(m);
  }, [invoices, today]);

  return (
    <Layout>
      <div className="mb-4">
        <h1 className="text-3xl font-bold tracking-tight">Invoices</h1>
        <p className="text-muted-foreground mt-1">Supplier invoices matched to purchase orders and delivery notes. Enter invoices from the PO.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3 mb-4">
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Invoices entered</p>
          <p className="text-2xl font-bold">{invoices.length}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Delivered POs awaiting invoice</p>
          <p className="text-2xl font-bold">{pos.filter((p) => ["Fully Delivered", "Closed"].includes(p.status) && (p.received ?? 0) > 0).length}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Invoiced (inc. VAT) · past due date</p>
          {byCurrency.length === 0 ? <p className="text-2xl font-bold">—</p> : byCurrency.map(([cur, v]) => (
            <p key={cur} className="text-lg font-bold leading-tight">{formatMoney(v.total, cur)}{v.due > 0 && <span className="text-sm font-normal text-amber-700"> · {formatMoney(v.due, cur)} past due</span>}</p>
          ))}
        </CardContent></Card>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
        <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
          <TabsList>
            <TabsTrigger value="invoices" data-testid="tab-invoices">Invoices ({invoices.length})</TabsTrigger>
            <TabsTrigger value="awaiting" data-testid="tab-awaiting-invoice">Delivered, not fully invoiced ({awaiting.length})</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full lg:w-72">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search invoice, PO, supplier, delivery note…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="rounded-md border bg-card overflow-x-auto">
        {view === "invoices" ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invoice</TableHead><TableHead>Supplier</TableHead><TableHead>PO</TableHead><TableHead>Delivery note</TableHead>
                <TableHead>Date</TableHead><TableHead>Due</TableHead>
                <TableHead className="text-right">Net</TableHead><TableHead className="text-right">VAT</TableHead><TableHead className="text-right">Total</TableHead>
                <TableHead>PO status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={10} className="h-24 text-center"><Loader2 className="inline size-5 animate-spin text-muted-foreground" /></TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={10} className="h-24 text-center text-muted-foreground"><FileText className="inline mr-2 size-4" />No invoices yet. Open a delivered PO and choose Enter invoice.</TableCell></TableRow>
              ) : rows.map((i) => (
                <TableRow key={i.id} className="cursor-pointer" onClick={() => navigate(`/purchase-orders/${encodeURIComponent(i.poId)}`)}>
                  <TableCell className="font-medium">{i.invoiceNumber}</TableCell>
                  <TableCell className="text-sm">{i.vendor}</TableCell>
                  <TableCell className="font-mono text-sm">{i.poId}</TableCell>
                  <TableCell className="text-sm">{i.deliveryNote ?? "—"}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{formatDate(i.invoiceDate)}</TableCell>
                  <TableCell className={`text-sm whitespace-nowrap ${i.dueDate && i.dueDate < today && i.poStatus !== "Fully Invoiced" ? "text-amber-700" : ""}`}>{formatDate(i.dueDate)}</TableCell>
                  <TableCell className="text-right text-sm whitespace-nowrap">{formatMoney(i.net, i.currency)}</TableCell>
                  <TableCell className="text-right text-sm whitespace-nowrap">{formatMoney(i.vat, i.currency)}</TableCell>
                  <TableCell className="text-right text-sm whitespace-nowrap font-medium">{formatMoney(i.total, i.currency)}</TableCell>
                  <TableCell><PoStatusBadge status={i.poStatus} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>PO</TableHead><TableHead>Supplier</TableHead><TableHead>Status</TableHead><TableHead>Delivered</TableHead>
                <TableHead className="text-right">PO total (ex-VAT)</TableHead><TableHead className="text-right">Invoiced so far (inc. VAT)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {awaiting.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">Nothing delivered is waiting for an invoice.</TableCell></TableRow>
              ) : awaiting.map((p) => (
                <TableRow key={p.id} className="cursor-pointer" onClick={() => navigate(`/purchase-orders/${encodeURIComponent(p.id)}`)}>
                  <TableCell className="font-mono text-sm font-medium">{p.id}</TableCell>
                  <TableCell className="text-sm">{p.vendor}</TableCell>
                  <TableCell><PoStatusBadge status={p.status} /></TableCell>
                  <TableCell className="text-sm">{p.received ?? 0} of {p.ordered ?? 0}</TableCell>
                  <TableCell className="text-right text-sm whitespace-nowrap">{formatMoney(p.total, p.currency)}</TableCell>
                  <TableCell className="text-right text-sm whitespace-nowrap">{p.invoiceCount ? `${formatMoney(p.invoicedTotal ?? 0, p.currency)} (${p.invoiceCount})` : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </Layout>
  );
}
