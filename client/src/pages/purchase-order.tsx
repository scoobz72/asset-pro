import Layout from "@/components/Layout";
import { useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeft, Loader2, Printer, Send, CheckCircle2, XCircle, Undo2, PackageCheck, Pencil, Ban, Lock, Inbox, FileText, Trash2, BadgeCheck } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBins, useStoreRooms } from "@/hooks/use-data";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, PRIVILEGED_ROLES, ADMIN_ROLES } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { HOME_CURRENCY, formatMoney } from "@shared/constants";
import {
  PoStatusBadge, CurrencyTag, MoneyPair, PoEditorDialog, BinSelect, formatDate, formatDateTime, errorMessage,
  invalidatePurchasing, useLatestRate, type PoDetail, type PoInvoice,
} from "@/components/po";

type Action = "submit" | "withdraw" | "approve" | "reject" | "recall" | "amend" | "send" | "close" | "cancel" | "invoiced" | "reopenInvoicing";

const ACTIONS: Record<Action, { title: string; button: string; description: string; noteLabel?: string; noteRequired?: boolean; danger?: boolean }> = {
  submit: { title: "Submit for approval", button: "Submit", description: "The lines are locked and the exchange rate is fixed now.", noteLabel: "Note for the approver (optional)" },
  withdraw: { title: "Withdraw from approval", button: "Withdraw", description: "The PO goes back to Draft so you can change it." },
  approve: { title: "Approve purchase order", button: "Approve", description: "Approves the PO for sending to the supplier.", noteLabel: "Note (optional)" },
  reject: { title: "Reject purchase order", button: "Reject", description: "The PO goes back to the requester to change.", noteLabel: "Reason", noteRequired: true, danger: true },
  recall: { title: "Recall approved PO", button: "Recall", description: "The approval is cleared and the PO goes back to Draft. It will need approving again. This is only possible until it's sent to the supplier.", noteLabel: "Reason (optional)" },
  amend: { title: "Amend approved PO", button: "Amend", description: "The approval is cleared and the PO goes back to Draft so you can change or add to it. You'll then need to submit it for approval again. If it was already sent to the supplier, send the amended PO again once it's approved.", noteLabel: "What's changing (optional)" },
  send: { title: "Mark as sent to supplier", button: "Mark as sent", description: "The PO becomes Awaiting Delivery and can't be recalled after this. Print or save the PDF to send it.", noteLabel: "How it was sent (optional), e.g. emailed to orders@…" },
  close: { title: "Close short", button: "Close PO", description: "Cancels every quantity still outstanding and closes the PO. What was delivered can still be invoiced.", noteLabel: "Reason (optional)", danger: true },
  invoiced: { title: "Mark fully invoiced", button: "Mark fully invoiced", description: "Confirms every delivered item has been invoiced. The PO is then complete.", noteLabel: "Note (optional), e.g. passed to accounts for payment" },
  reopenInvoicing: { title: "Reopen invoicing", button: "Reopen", description: "Takes the PO back to delivered so invoices can be added or removed.", noteLabel: "Reason (optional)" },
  cancel: { title: "Cancel purchase order", button: "Cancel PO", description: "Cancels the whole PO. This can't be undone.", noteLabel: "Reason", noteRequired: true, danger: true },
};

function ActionDialog({ po, action, onClose, privileged, onDone }: { po: PoDetail; action: Action | null; onClose: () => void; privileged: boolean; onDone?: (action: Action) => void }) {
  const { toast } = useToast();
  const [note, setNote] = useState("");
  const [rate, setRate] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: latest } = useLatestRate(po.currency);
  if (!action) return null;
  const spec = ACTIONS[action];
  const foreign = po.currency !== HOME_CURRENCY;

  const run = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { note: note.trim() || null };
      if (action === "submit" && rate.trim()) body.exchangeRate = Number(rate);
      await apiRequest("POST", `/api/purchase-orders/${encodeURIComponent(po.id)}/${action}`, body);
      invalidatePurchasing(po.id);
      toast({ title: `${po.id}: ${spec.button.toLowerCase()} done` });
      setNote(""); setRate("");
      onClose();
      onDone?.(action);
    } catch (err) {
      toast({ title: `Couldn't ${spec.button.toLowerCase()}`, description: errorMessage(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{spec.title}: {po.id}</DialogTitle>
          <DialogDescription>{spec.description}</DialogDescription>
        </DialogHeader>
        <div className="rounded-md border p-3 text-sm">
          <div className="flex items-center justify-between"><span>{po.vendor}</span><CurrencyTag currency={po.currency} /></div>
          <MoneyPair className="mt-1" amount={po.total} currency={po.currency}
            homeAmount={action === "submit" && foreign ? (latest?.rate ? Number(po.total) * latest.rate : null) : po.totalHome}
            rate={action === "submit" ? latest?.rate : po.exchangeRate} rateDate={action === "submit" ? latest?.rateDate : po.rateDate}
            rateSource={action === "submit" ? (latest ? "ECB today" : null) : po.rateSource} />
        </div>
        {action === "submit" && foreign && privileged && (
          <div className="space-y-2">
            <Label>Exchange rate override (optional, Manager/Admin)</Label>
            <Input inputMode="decimal" placeholder={latest?.rate ? `ECB: ${latest.rate.toFixed(6)}` : "e.g. 0.857300"} value={rate} onChange={(e) => setRate(e.target.value)} />
            <p className="text-xs text-muted-foreground">{HOME_CURRENCY} per 1 {po.currency}. Leave blank to use the latest ECB rate.</p>
          </div>
        )}
        {spec.noteLabel && (
          <div className="space-y-2">
            <Label>{spec.noteLabel}</Label>
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} data-testid="input-po-action-note" />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button variant={spec.danger ? "destructive" : "default"} onClick={run} disabled={busy || (spec.noteRequired && !note.trim())} data-testid="button-po-action-confirm">
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />}{spec.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Store room name for an id (falls back to the id). */
function useRoomName() {
  const { data = [] } = useStoreRooms();
  return (id: string) => (data as { id: string; name: string }[]).find((r) => r.id === id)?.name ?? id;
}

function ReceiveDialog({ po, open, onClose, privileged }: { po: PoDetail; open: boolean; onClose: () => void; privileged: boolean }) {
  const { toast } = useToast();
  const outstanding = po.lines.filter((l) => l.outstanding > 0);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [binFor, setBinFor] = useState<Record<number, string>>({});
  const { data: binsData = [] } = useBins();
  const binList = binsData as { id: string; storeRoomId: string; description: string | null }[];
  const roomName = useRoomName();
  const [deliveryNote, setDeliveryNote] = useState("");
  const [rate, setRate] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: latest } = useLatestRate(po.currency);
  const foreign = po.currency !== HOME_CURRENCY;

  const value = (lineId: number, fallback: number) => qty[lineId] ?? String(fallback);
  const allIn = outstanding.every((l) => (parseInt(value(l.id, l.outstanding), 10) || 0) >= l.outstanding);
  const anyIn = outstanding.some((l) => (parseInt(value(l.id, l.outstanding), 10) || 0) > 0);
  const willBe = allIn ? "Fully Delivered" : "Partial Delivery";
  const receive = async () => {
    const lines = outstanding
      .map((l) => ({ lineId: l.id, quantity: parseInt(value(l.id, l.outstanding), 10) || 0, binId: l.partId ? (binFor[l.id] ?? l.binId ?? "") || null : null }))
      .filter((l) => l.quantity > 0);
    if (lines.length === 0) {
      toast({ title: "Nothing to book in", description: "Enter the quantity delivered on at least one line.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const body: Record<string, unknown> = { deliveryNote: deliveryNote.trim() || null, lines };
      if (rate.trim()) body.exchangeRate = Number(rate);
      await apiRequest("POST", `/api/purchase-orders/${encodeURIComponent(po.id)}/receipts`, body);
      invalidatePurchasing(po.id);
      toast({ title: `Delivery booked in: ${willBe}`, description: "Stock parts have been added to stock in the bins shown." });
      setQty({}); setBinFor({}); setDeliveryNote(""); setRate("");
      onClose();
    } catch (err) {
      toast({ title: "Couldn't receive goods", description: errorMessage(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[760px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Book in delivery: {po.id}</DialogTitle>
          <DialogDescription>
            Enter what arrived; set a line to 0 if it didn't come. Stock parts are added to stock in the bin shown, at the PO price
            {foreign ? `, converted to ${HOME_CURRENCY} at today's rate` : ""}.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant={allIn ? "default" : "outline"} onClick={() => setQty({})} data-testid="button-receive-all">
            Fully delivered (everything outstanding)
          </Button>
          <Button type="button" size="sm" variant={!allIn ? "default" : "outline"}
            onClick={() => setQty(Object.fromEntries(outstanding.map((l) => [l.id, "0"])))} data-testid="button-receive-partial">
            Partial delivery (enter quantities)
          </Button>
          <span className="text-sm text-muted-foreground">PO will be: <strong>{anyIn ? willBe : po.status}</strong></span>
        </div>
        <div className="border rounded-md overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Line</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">Delivered so far</TableHead>
                <TableHead className="w-40">Put away in bin</TableHead>
                <TableHead className="text-right w-28">Delivered now</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {outstanding.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <div className="text-sm font-medium">{l.lineNo}. {l.description}</div>
                    <div className="text-xs text-muted-foreground">{l.partId ? `Stock part ${l.partId}` : "Non-stock item"}{l.storeRoomId ? ` · into ${roomName(l.storeRoomId)}` : ""} · {formatMoney(l.unitPrice, po.currency)} each</div>
                  </TableCell>
                  <TableCell className="text-right">{l.quantity}</TableCell>
                  <TableCell className="text-right">{l.quantityReceived}</TableCell>
                  <TableCell>
                    {l.partId ? (
                      <BinSelect bins={binList} storeRoomId={l.storeRoomId} className="h-8" value={binFor[l.id] ?? l.binId ?? ""} onChange={(v) => setBinFor((x) => ({ ...x, [l.id]: v }))} />
                    ) : <span className="text-xs text-muted-foreground">Non-stock</span>}
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 text-right" type="number" min={0} max={l.outstanding} value={value(l.id, l.outstanding)}
                      onChange={(e) => setQty((x) => ({ ...x, [l.id]: e.target.value }))} data-testid={`input-receive-${l.lineNo}`} />
                    <div className="text-[11px] text-muted-foreground text-right mt-0.5">max {l.outstanding}</div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Delivery note / reference</Label>
            <Input value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} maxLength={200} data-testid="input-delivery-note" />
          </div>
          {foreign && (
            <div className="space-y-2">
              <Label>Rate for this delivery</Label>
              {privileged ? (
                <Input inputMode="decimal" placeholder={latest?.rate ? `ECB: ${latest.rate.toFixed(6)}` : "Enter rate"} value={rate} onChange={(e) => setRate(e.target.value)} />
              ) : (
                <p className="text-sm">{latest?.rate ? `1 ${po.currency} = ${formatMoney(latest.rate, HOME_CURRENCY, 4)} (ECB ${formatDate(latest.rateDate)})` : "No ECB rate yet: ask a Manager to receive this delivery."}</p>
              )}
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">A part kept in one bin: putting it away in a different bin moves the part's bin location to the new one.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={receive} disabled={busy || !anyIn} data-testid="button-confirm-receive">
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />} Book in delivery
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const VAT_RATES = [
  { value: "20", label: "20% (standard)" },
  { value: "5", label: "5% (reduced)" },
  { value: "0", label: "0% / exempt" },
  { value: "custom", label: "Enter VAT amount" },
];
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

function InvoiceDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const { toast } = useToast();
  const lines = po.lines.filter((l) => l.toInvoice > 0);
  const latestReceipt = po.receipts[po.receipts.length - 1];
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [receiptId, setReceiptId] = useState<string>(latestReceipt ? String(latestReceipt.id) : "none");
  const [deliveryNote, setDeliveryNote] = useState(latestReceipt?.deliveryNote ?? "");
  const [qty, setQty] = useState<Record<number, string>>({});
  const [price, setPrice] = useState<Record<number, string>>({});
  const [vatRate, setVatRate] = useState("20");
  const [vatAmount, setVatAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = (id: number, d: number) => parseInt(qty[id] ?? String(d), 10) || 0;
  const p = (id: number, d: string) => Number((price[id] ?? Number(d).toFixed(2)).replace(/[,\s£€$]/g, "")) || 0;
  const net = Math.round(lines.reduce((sum, l) => sum + q(l.id, l.toInvoice) * p(l.id, l.unitPrice), 0) * 100) / 100;
  const poValue = Math.round(lines.reduce((sum, l) => sum + q(l.id, l.toInvoice) * Number(l.unitPrice), 0) * 100) / 100;
  const vat = vatRate === "custom" ? Number(vatAmount.replace(/[,\s£€$]/g, "")) || 0 : Math.round(net * Number(vatRate)) / 100;
  const variance = Math.round((net - poValue) * 100) / 100;

  const chooseReceipt = (v: string) => {
    setReceiptId(v);
    const r = po.receipts.find((x) => String(x.id) === v);
    if (r) {
      setDeliveryNote(r.deliveryNote ?? "");
      // Default the quantities to what came on that delivery (capped at what's left to invoice).
      setQty(Object.fromEntries(lines.map((l) => {
        const onIt = r.lines.filter((rl) => rl.poLineId === l.id).reduce((s, rl) => s + rl.quantity, 0);
        return [l.id, String(Math.min(onIt, l.toInvoice))];
      })));
    }
  };

  const save = async () => {
    setError(null);
    if (!invoiceNumber.trim()) return setError("Enter the supplier's invoice number.");
    const body = {
      invoiceNumber: invoiceNumber.trim(), invoiceDate, dueDate: dueDate || null,
      receiptId: receiptId !== "none" ? Number(receiptId) : null, deliveryNote: deliveryNote.trim() || null,
      vat, notes: notes.trim() || null,
      lines: lines.map((l) => ({ lineId: l.id, quantity: q(l.id, l.toInvoice), unitPrice: p(l.id, l.unitPrice) })).filter((l) => l.quantity > 0),
    };
    if (body.lines.length === 0) return setError("Enter the quantity invoiced on at least one line.");
    setBusy(true);
    try {
      await apiRequest("POST", `/api/purchase-orders/${encodeURIComponent(po.id)}/invoices`, body);
      invalidatePurchasing(po.id);
      toast({ title: `Invoice ${body.invoiceNumber} entered` });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[820px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Enter supplier invoice: {po.id}</DialogTitle>
          <DialogDescription>Only delivered items can be invoiced. Prices are ex-VAT in {po.currency}; change them if the invoice differs from the PO.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label>Invoice number *</Label>
            <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} maxLength={100} data-testid="input-invoice-number" />
          </div>
          <div className="space-y-2">
            <Label>Invoice date *</Label>
            <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Payment due</Label>
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Delivery</Label>
            <Select value={receiptId} onValueChange={chooseReceipt}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not linked to one delivery</SelectItem>
                {po.receipts.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>{formatDate(r.receivedAt)}{r.deliveryNote ? ` · DN ${r.deliveryNote}` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>Delivery note number(s)</Label>
            <Input value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} maxLength={200} placeholder="As shown on the invoice" data-testid="input-invoice-delivery-note" />
          </div>
        </div>
        <div className="border rounded-md overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Line</TableHead>
                <TableHead className="text-right">Delivered</TableHead>
                <TableHead className="text-right">Already invoiced</TableHead>
                <TableHead className="text-right w-24">Invoiced now</TableHead>
                <TableHead className="text-right w-32">Unit price</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <div className="text-sm font-medium">{l.lineNo}. {l.description}</div>
                    <div className="text-xs text-muted-foreground">PO price {formatMoney(l.unitPrice, po.currency)}</div>
                  </TableCell>
                  <TableCell className="text-right">{l.quantityReceived}</TableCell>
                  <TableCell className="text-right">{l.quantityInvoiced}</TableCell>
                  <TableCell>
                    <Input className="h-8 text-right" type="number" min={0} max={l.toInvoice} value={qty[l.id] ?? String(l.toInvoice)}
                      onChange={(e) => setQty((x) => ({ ...x, [l.id]: e.target.value }))} />
                    <div className="text-[11px] text-muted-foreground text-right mt-0.5">max {l.toInvoice}</div>
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 text-right" inputMode="decimal" value={price[l.id] ?? Number(l.unitPrice).toFixed(2)}
                      onChange={(e) => setPrice((x) => ({ ...x, [l.id]: e.target.value }))} />
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">{formatMoney(q(l.id, l.toInvoice) * p(l.id, l.unitPrice), po.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>VAT</Label>
            <div className="flex gap-2">
              <Select value={vatRate} onValueChange={setVatRate}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>{VAT_RATES.map((v) => <SelectItem key={v.value} value={v.value}>{v.label}</SelectItem>)}</SelectContent>
              </Select>
              {vatRate === "custom" && <Input inputMode="decimal" placeholder="0.00" value={vatAmount} onChange={(e) => setVatAmount(e.target.value)} />}
            </div>
            <Label className="pt-2 block">Notes</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </div>
          <div className="rounded-md border p-3 text-sm space-y-1 self-start">
            <div className="flex justify-between"><span>Net</span><span>{formatMoney(net, po.currency)}</span></div>
            <div className="flex justify-between"><span>VAT</span><span>{formatMoney(vat, po.currency)}</span></div>
            <div className="flex justify-between font-semibold border-t pt-1"><span>Invoice total</span><span>{formatMoney(net + vat, po.currency)}</span></div>
            <div className={cn("flex justify-between text-xs pt-1", variance !== 0 ? "text-amber-700" : "text-muted-foreground")}>
              <span>PO value of these items</span><span>{formatMoney(poValue, po.currency)}{variance !== 0 ? ` (${variance > 0 ? "+" : "−"}${formatMoney(Math.abs(variance), po.currency)})` : " (matches)"}</span>
            </div>
          </div>
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="button-save-invoice">
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />} Save invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InvoicesCard({ po, canManage }: { po: PoDetail; canManage: boolean }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const remove = async (inv: PoInvoice) => {
    if (!window.confirm(`Remove invoice ${inv.invoiceNumber}? Use this only for an invoice entered in error.`)) return;
    setBusy(inv.id);
    try {
      await apiRequest("DELETE", `/api/purchase-orders/${encodeURIComponent(po.id)}/invoices/${inv.id}`);
      invalidatePurchasing(po.id);
      toast({ title: `Invoice ${inv.invoiceNumber} removed` });
    } catch (err) {
      toast({ title: "Couldn't remove the invoice", description: errorMessage(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const variance = Math.round((po.invoicedNet - po.receivedValue) * 100) / 100;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><FileText className="size-4" /> Supplier invoices</CardTitle></CardHeader>
      <CardContent className="text-sm">
        {po.invoices.length === 0 ? <p className="text-muted-foreground">No invoices entered yet.</p> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead><TableHead>Date</TableHead><TableHead>Delivery note</TableHead>
                  <TableHead className="text-right">Net</TableHead><TableHead className="text-right">VAT</TableHead>
                  <TableHead className="text-right">Total</TableHead><TableHead>Due</TableHead><TableHead>Entered</TableHead><TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {po.invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell className="font-medium">{inv.invoiceNumber}{inv.notes && <div className="text-xs text-muted-foreground">{inv.notes}</div>}</TableCell>
                    <TableCell>{formatDate(inv.invoiceDate)}</TableCell>
                    <TableCell>{inv.deliveryNote ?? "—"}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">{formatMoney(inv.net, inv.currency)}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">{formatMoney(inv.vat, inv.currency)}</TableCell>
                    <TableCell className="text-right whitespace-nowrap font-medium">{formatMoney(inv.total, inv.currency)}</TableCell>
                    <TableCell>{formatDate(inv.dueDate)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{inv.enteredBy ?? ""}<div>{formatDate(inv.enteredAt)}</div></TableCell>
                    <TableCell>
                      {canManage && po.status !== "Fully Invoiced" && (
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove invoice ${inv.invoiceNumber}`} disabled={busy === inv.id} onClick={() => remove(inv)}>
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {po.receivedValue > 0 && (
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span>Delivered value (PO price): {formatMoney(po.receivedValue, po.currency)}</span>
            <span>Invoiced net: {formatMoney(po.invoicedNet, po.currency)}</span>
            {po.invoices.length > 0 && variance !== 0 && <span className="text-amber-700">Difference: {variance > 0 ? "+" : "−"}{formatMoney(Math.abs(variance), po.currency)}</span>}
            <span>Invoiced inc. VAT: {formatMoney(po.invoicedTotal, po.currency)}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function PurchaseOrderPage() {
  const roomName = useRoomName();
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(params.id ?? "");
  const [, navigate] = useLocation();
  const { data: me } = useCurrentUser();
  const { data: po, isLoading, error } = useQuery<PoDetail>({ queryKey: ["/api/purchase-orders", id] });
  const [action, setAction] = useState<Action | null>(null);
  const [editing, setEditing] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [invoicing, setInvoicing] = useState(false);

  if (isLoading) return <Layout><div className="flex justify-center py-20"><Loader2 className="size-8 animate-spin text-muted-foreground" /></div></Layout>;
  if (error || !po) return <Layout><p className="py-20 text-center text-muted-foreground">Purchase order {id} not found.</p></Layout>;

  const privileged = !!me && (PRIVILEGED_ROLES as string[]).includes(me.role);
  const isCreator = !!me && po.createdById === me.id;
  const canManage = privileged || isCreator;
  const limit = (me as any)?.poApprovalLimit as string | null | undefined;
  const isAdmin = !!me && (ADMIN_ROLES as string[]).includes(me.role);
  const approveBlock = !me ? "" : isCreator ? "You raised this PO, so someone else must approve it."
    : isAdmin ? ""
    : limit === null || limit === undefined ? "You don't have PO approval rights."
    : po.totalHome !== null && Number(po.totalHome) > Number(limit) ? `Above your approval limit of ${formatMoney(limit, HOME_CURRENCY)}.` : "";
  const nothingReceived = po.lines.every((l) => l.quantityReceived === 0);
  const toInvoice = po.lines.reduce((sum, l) => sum + l.toInvoice, 0);
  const foreign = po.currency !== HOME_CURRENCY;

  const buttons: { key: string; show: boolean; node: ReactElement }[] = [
    // Editable until approved (awaiting approval included). After that: greyed out, and only the person who raised it can amend it.
    { key: "edit", show: canManage && ["Draft", "Rejected", "Pending Approval"].includes(po.status), node: <Button variant="outline" onClick={() => setEditing(true)} data-testid="button-po-edit"><Pencil className="mr-2 size-4" />{po.status === "Pending Approval" ? "Edit / add lines" : "Edit"}</Button> },
    { key: "edit-locked", show: canManage && ["Approved", "Awaiting Delivery", "Partial Delivery", "Fully Delivered", "Closed", "Fully Invoiced"].includes(po.status),
      node: (
        <span title={po.status === "Approved" || (po.status === "Awaiting Delivery" && nothingReceived)
          ? (isCreator ? "Approved: use Amend to change it (it will need approving again)" : "Approved: only the person who raised it can amend it")
          : "Goods have been delivered: raise a new PO for anything extra"}>
          <Button variant="outline" disabled aria-disabled data-testid="button-po-edit-locked"><Lock className="mr-2 size-4" />Edit</Button>
        </span>
      ) },
    { key: "amend", show: isCreator && ["Approved", "Awaiting Delivery"].includes(po.status) && nothingReceived, node: <Button variant="outline" onClick={() => setAction("amend")} data-testid="button-po-amend"><Pencil className="mr-2 size-4" />Amend (needs re-approval)</Button> },
    { key: "submit", show: canManage && ["Draft", "Rejected"].includes(po.status), node: <Button onClick={() => setAction("submit")} data-testid="button-po-submit"><Send className="mr-2 size-4" />Submit for approval</Button> },
    { key: "withdraw", show: canManage && po.status === "Pending Approval", node: <Button variant="outline" onClick={() => setAction("withdraw")}><Undo2 className="mr-2 size-4" />Withdraw</Button> },
    { key: "approve", show: po.status === "Pending Approval" && !approveBlock, node: <Button onClick={() => setAction("approve")} data-testid="button-po-approve"><CheckCircle2 className="mr-2 size-4" />Approve</Button> },
    { key: "reject", show: po.status === "Pending Approval" && !approveBlock, node: <Button variant="outline" onClick={() => setAction("reject")}><XCircle className="mr-2 size-4" />Reject</Button> },
    { key: "send", show: canManage && po.status === "Approved", node: <Button onClick={() => setAction("send")} data-testid="button-po-send"><Send className="mr-2 size-4" />Mark as sent</Button> },
    { key: "recall", show: (canManage || po.approvedById === me?.id) && po.status === "Approved", node: <Button variant="outline" onClick={() => setAction("recall")}><Undo2 className="mr-2 size-4" />Recall</Button> },
    { key: "receive", show: ["Awaiting Delivery", "Partial Delivery"].includes(po.status), node: <Button onClick={() => setReceiving(true)} data-testid="button-po-receive"><PackageCheck className="mr-2 size-4" />Book in delivery</Button> },
    { key: "close", show: privileged && po.status === "Partial Delivery", node: <Button variant="outline" onClick={() => setAction("close")}><Lock className="mr-2 size-4" />Close short</Button> },
    { key: "invoice", show: canManage && ["Partial Delivery", "Fully Delivered", "Closed"].includes(po.status) && toInvoice > 0, node: <Button variant="outline" onClick={() => setInvoicing(true)} data-testid="button-po-invoice"><FileText className="mr-2 size-4" />Enter invoice</Button> },
    { key: "invoiced", show: canManage && ["Fully Delivered", "Closed"].includes(po.status) && po.invoices.length > 0 && toInvoice === 0, node: <Button onClick={() => setAction("invoiced")} data-testid="button-po-invoiced"><BadgeCheck className="mr-2 size-4" />Mark fully invoiced</Button> },
    { key: "reopenInvoicing", show: privileged && po.status === "Fully Invoiced", node: <Button variant="outline" onClick={() => setAction("reopenInvoicing")}><Undo2 className="mr-2 size-4" />Reopen invoicing</Button> },
    { key: "cancel", show: canManage && ["Draft", "Pending Approval", "Approved", "Rejected", "Awaiting Delivery"].includes(po.status) && nothingReceived, node: <Button variant="ghost" className="text-destructive" onClick={() => setAction("cancel")}><Ban className="mr-2 size-4" />Cancel PO</Button> },
  ];

  return (
    <Layout>
      <Link href="/purchase-orders" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground mb-4">
        <ArrowLeft className="mr-1 size-4" /> Purchase orders
      </Link>

      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight font-mono" data-testid="text-po-id">{po.id}</h1>
            <PoStatusBadge status={po.status} />
            <CurrencyTag currency={po.currency} className="text-sm" />
          </div>
          <p className="text-muted-foreground mt-1">{po.vendor}{po.jobId ? <> · for job <span className="font-mono">{po.jobId}</span></> : null}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {buttons.filter((b) => b.show).map((b) => <span key={b.key}>{b.node}</span>)}
          <Button variant="outline" onClick={() => window.open(`/purchase-orders/${encodeURIComponent(po.id)}/print`, "_blank", "noopener")}>
            <Printer className="mr-2 size-4" /> Print / PDF
          </Button>
        </div>
      </div>

      {po.status === "Pending Approval" && approveBlock && (
        <p className="mb-4 text-sm rounded-md border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">
          Awaiting approval by an Admin or someone with a limit of at least {formatMoney(po.totalHome, HOME_CURRENCY)}. {approveBlock}
        </p>
      )}
      {["Fully Delivered", "Closed"].includes(po.status) && (
        <p className="mb-4 text-sm rounded-md border border-blue-200 bg-blue-50 text-blue-900 px-3 py-2">
          {toInvoice > 0
            ? `Delivered and waiting for the supplier's invoice: ${toInvoice} item${toInvoice === 1 ? "" : "s"} not yet invoiced. Enter the invoice(s), then mark the PO fully invoiced.`
            : "Everything delivered has been invoiced. Mark the PO fully invoiced to complete it."}
        </p>
      )}
      {po.status === "Fully Invoiced" && (
        <p className="mb-4 text-sm rounded-md border border-emerald-200 bg-emerald-50 text-emerald-900 px-3 py-2">
          Fully invoiced{po.fullyInvoicedBy ? ` by ${po.fullyInvoicedBy}` : ""}{po.fullyInvoicedAt ? ` on ${formatDate(po.fullyInvoicedAt)}` : ""}: {formatMoney(po.invoicedTotal, po.currency)} inc. VAT.
        </p>
      )}
      {po.status === "Rejected" && po.rejectionReason && (
        <p className="mb-4 text-sm rounded-md border border-red-200 bg-red-50 text-red-900 px-3 py-2">Rejected: {po.rejectionReason}</p>
      )}

      <div className="grid gap-4 md:grid-cols-4 mb-6">
        <Card><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">Total (ex-VAT)</p>
          <MoneyPair className="text-lg" amount={po.total} currency={po.currency} homeAmount={po.totalHome} rate={po.exchangeRate} rateDate={po.rateDate} rateSource={po.rateSource} />
          {foreign && !po.totalHome && <p className="text-xs text-muted-foreground mt-1">GBP value fixed on submission.</p>}
        </CardContent></Card>
        <Card><CardContent className="p-4 text-sm space-y-1">
          <p className="text-xs text-muted-foreground">Raised</p>
          <p>{po.createdByName ?? po.requestedBy ?? "—"}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(po.createdAt)}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4 text-sm space-y-1">
          <p className="text-xs text-muted-foreground">Approved</p>
          <p>{po.approvedByName ?? "—"}</p>
          <p className="text-xs text-muted-foreground">{po.approvedAt ? formatDateTime(po.approvedAt) : ""}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4 text-sm space-y-1">
          <p className="text-xs text-muted-foreground">Sent / expected</p>
          <p>{po.sentAt ? `Sent ${formatDate(po.sentAt)}` : "Not sent"}</p>
          <p className="text-xs text-muted-foreground">Expected {formatDate(po.expectedDate)}</p>
        </CardContent></Card>
      </div>

      <Card className="mb-6">
        <CardHeader className="pb-2"><CardTitle className="text-base">Lines</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Unit price</TableHead>
                <TableHead className="text-right">Line total</TableHead>
                <TableHead>Store room · bin</TableHead>
                <TableHead>Delivery</TableHead>
                <TableHead>Invoiced</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {po.lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>{l.lineNo}</TableCell>
                  <TableCell>
                    <div className="font-medium text-sm">{l.description}</div>
                    <div className="text-xs text-muted-foreground">{l.partId ? <span className="font-mono">{l.partId}</span> : "Non-stock item"}</div>
                  </TableCell>
                  <TableCell className="text-right">{l.quantity}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">{formatMoney(l.unitPrice, po.currency)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">{formatMoney(l.quantity * Number(l.unitPrice), po.currency)}</TableCell>
                  <TableCell className="text-xs">{l.partId ? (<>{l.storeRoomId ? <div className="font-medium">{roomName(l.storeRoomId)}</div> : null}<div className="font-mono">{l.binId ?? "—"}</div></>) : ""}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={cn("whitespace-nowrap",
                      l.deliveryStatus === "Fully delivered" && "bg-green-50 text-green-700 border-green-200",
                      l.deliveryStatus === "Partial delivery" && "bg-teal-50 text-teal-700 border-teal-200",
                      (l.deliveryStatus === "Cancelled" || l.deliveryStatus === "Closed short") && "bg-zinc-100 text-zinc-600")}>
                      {l.deliveryStatus}
                    </Badge>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {l.quantityReceived} of {l.quantity} delivered{l.quantityCancelled ? ` · ${l.quantityCancelled} cancelled` : ""}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm whitespace-nowrap">
                    {l.quantityReceived === 0 ? <span className="text-muted-foreground">—</span> : (
                      <span className={l.toInvoice === 0 ? "text-green-700" : ""}>{l.quantityInvoiced} of {l.quantityReceived}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {po.lines.length === 0 && (
                <TableRow><TableCell colSpan={8} className="h-16 text-center text-muted-foreground">No lines (this PO was created before order lines existed).</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mb-6"><InvoicesCard po={po} canManage={canManage} /></div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Inbox className="size-4" /> Deliveries</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {po.receipts.length === 0 ? <p className="text-muted-foreground">Nothing delivered yet.</p> : po.receipts.map((r) => (
              <div key={r.id} className="border rounded-md p-3">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{formatDateTime(r.receivedAt)}</span>
                  <span className="text-muted-foreground">{r.receivedBy}</span>
                </div>
                {r.deliveryNote && <div className="text-xs">Delivery note: {r.deliveryNote}</div>}
                <div className="text-xs text-muted-foreground mt-1">
                  {r.lines.map((rl) => {
                    const line = po.lines.find((l) => l.id === rl.poLineId);
                    return `Line ${line?.lineNo ?? "?"}: ${rl.quantity}${rl.binId ? ` → bin ${rl.binId}` : ""}`;
                  }).join(" · ")}
                </div>
                {foreign && (
                  <div className="text-xs text-muted-foreground">Valued at 1 {po.currency} = {formatMoney(r.exchangeRate, HOME_CURRENCY, 4)} ({r.rateSource}{r.rateDate ? ` ${formatDate(r.rateDate)}` : ""})</div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">History</CardTitle></CardHeader>
          <CardContent>
            <ol className="relative border-l ml-2 space-y-3">
              {po.events.map((e) => (
                <li key={e.id} className="ml-4">
                  <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border bg-background" />
                  <div className="text-sm font-medium">{e.action}</div>
                  <div className="text-xs text-muted-foreground">{formatDateTime(e.at)} · {e.userName ?? "—"}</div>
                  {e.note && <div className="text-xs mt-0.5 break-words">{e.note}</div>}
                </li>
              ))}
              {po.events.length === 0 && <li className="ml-4 text-sm text-muted-foreground">No history recorded.</li>}
            </ol>
          </CardContent>
        </Card>
      </div>

      {po.notes && (
        <Card className="mt-6"><CardContent className="p-4 text-sm whitespace-pre-wrap"><span className="text-xs text-muted-foreground block mb-1">Notes for the supplier</span>{po.notes}</CardContent></Card>
      )}

      <ActionDialog po={po} action={action} onClose={() => setAction(null)} privileged={privileged} onDone={(a) => { if (a === "amend") setEditing(true); }} />
      <ReceiveDialog po={po} open={receiving} onClose={() => setReceiving(false)} privileged={privileged} />
      {invoicing && <InvoiceDialog po={po} onClose={() => setInvoicing(false)} />}
      <PoEditorDialog open={editing} onOpenChange={setEditing} po={po} onSaved={() => navigate(`/purchase-orders/${encodeURIComponent(po.id)}`)} />
    </Layout>
  );
}
