import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Mail, Send, Trash2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";

type Schedule = {
  id: number;
  recipients: string[];
  frequency: "daily" | "weekly" | "monthly";
  sections: string[];
  createdByName: string | null;
  lastSentAt: string | null;
  lastStatus: string | null;
  reportType?: string;
  params?: { label?: string; savedReportId?: number } | null;
};

type Section = { value: string; label: string };
export const DASHBOARD_SECTIONS: Section[] = [
  { value: "kpis", label: "Key performance indicators" },
  { value: "trends", label: "Jobs opened and completed, last 7 days" },
  { value: "alerts", label: "Critical alerts and low stock" },
];
export const ASSET_SECTIONS: Section[] = [
  { value: "summary", label: "Summary (breakdowns, parts value, parts to order)" },
  { value: "assets", label: "Breakdowns and predicted next breakdown" },
  { value: "parts", label: "Parts replaced (value, how often, next due)" },
  { value: "forecast", label: "Predicted part usage and Order now" },
];

export const CUSTOM_SECTIONS: Section[] = [
  { value: "table", label: "The report (up to 100 rows)" },
];

type Props = {
  reportType?: "dashboard" | "asset" | "custom";
  /** Filters for an asset report; label describes them in emails and the list. */
  params?: Record<string, unknown> & { label?: string };
  title?: string;
  description?: string;
  buttonLabel?: string;
};

const KEY = "/api/report-schedules";
const FREQUENCIES = [
  { value: "daily", label: "Daily (8:00 AM)" },
  { value: "weekly", label: "Weekly (Monday 8:00 AM)" },
  { value: "monthly", label: "Monthly (1st of the month, 8:00 AM)" },
] as const;
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

function frequencyLabel(f: string) {
  return FREQUENCIES.find((x) => x.value === f)?.label ?? f;
}

export function ScheduleReportDialog({
  reportType = "dashboard",
  params,
  title = "Schedule dashboard report",
  description = "Email a summary of this dashboard automatically at 8:00 AM (UK time).",
  buttonLabel = "Schedule Report",
}: Props = {}) {
  const SECTIONS = reportType === "asset" ? ASSET_SECTIONS : reportType === "custom" ? CUSTOM_SECTIONS : DASHBOARD_SECTIONS;
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [recipients, setRecipients] = useState("");
  const [frequency, setFrequency] = useState<string>("weekly");
  const [sections, setSections] = useState<string[]>(SECTIONS.map((s) => s.value));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const { data: allSchedules = [] } = useQuery<Schedule[]>({ queryKey: [KEY], enabled: open });
  const schedules = allSchedules.filter((s) => (s.reportType ?? "dashboard") === reportType
    // A custom report's dialog lists only that saved report's schedules.
    && (reportType !== "custom" || s.params?.savedReportId === (params as { savedReportId?: number } | undefined)?.savedReportId));

  useEffect(() => {
    if (open) {
      setRecipients("");
      setFrequency("weekly");
      setSections(SECTIONS.map((s) => s.value));
      setError(null);
    }
  }, [open, reportType]);

  const toggleSection = (value: string, on: boolean) =>
    setSections((cur) => (on ? Array.from(new Set([...cur, value])) : cur.filter((s) => s !== value)));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const list = recipients.split(/[,;\s]+/).map((r) => r.trim()).filter(Boolean);
    const bad = list.filter((r) => !EMAIL.test(r));
    if (list.length === 0) return setError("Add at least one email address.");
    if (bad.length) return setError(`Not a valid email address: ${bad.join(", ")}`);
    if (list.length > 10) return setError("Up to 10 recipients per report.");
    if (sections.length === 0) return setError("Pick at least one section.");
    setSaving(true);
    try {
      await apiRequest("POST", KEY, { recipients: list, frequency, sections, reportType, ...(reportType === "asset" || reportType === "custom" ? { params: params ?? {} } : {}) });
      await queryClient.invalidateQueries({ queryKey: [KEY] });
      setRecipients("");
      toast({ title: "Report scheduled", description: `${frequencyLabel(frequency)} to ${list.length} recipient${list.length === 1 ? "" : "s"}. Use "Send now" to check it.` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setError(msg.startsWith("403") ? "Only Managers and Admins can schedule reports."
        : msg.startsWith("400") ? (msg.replace(/^400:\s*/, "").replace(/^\{"message":"(.*)"\}$/, "$1") || "Please check the details.")
        : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const sendNow = async (s: Schedule) => {
    setBusyId(s.id);
    try {
      await apiRequest("POST", `${KEY}/${s.id}/send`);
      toast({ title: "Report sent", description: `Sent to ${s.recipients.join(", ")}.` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      const status = /"status":"([^"]+)"/.exec(msg)?.[1];
      toast({ title: "Report not sent", description: status ?? "Please try again.", variant: "destructive" });
    } finally {
      await queryClient.invalidateQueries({ queryKey: [KEY] });
      setBusyId(null);
    }
  };

  const remove = async (s: Schedule) => {
    setBusyId(s.id);
    try {
      await apiRequest("DELETE", `${KEY}/${s.id}`);
      await queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: "Scheduled report removed" });
    } catch {
      toast({ title: "Could not remove it", variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="gap-2" data-testid="button-schedule-report">
          <Mail className="size-4" />
          {buttonLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {schedules.length > 0 && (
          <div className="space-y-2">
            <Label>Scheduled reports</Label>
            {schedules.map((s) => (
              <div key={s.id} className="rounded-md border p-3 text-sm space-y-1" data-testid={`schedule-${s.id}`}>
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{frequencyLabel(s.frequency)}</span>
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" className="h-7 gap-1" disabled={busyId === s.id} onClick={() => sendNow(s)}>
                      <Send className="size-3" /> Send now
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7" disabled={busyId === s.id} onClick={() => remove(s)} aria-label="Remove scheduled report">
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
                {s.params?.label && <div className="text-xs">{s.params.label}</div>}
                <div className="text-muted-foreground break-all">{s.recipients.join(", ")}</div>
                <div className="text-xs text-muted-foreground">
                  {s.lastStatus
                    ? `${s.lastStatus}${s.lastSentAt ? ` · last sent ${format(new Date(s.lastSentAt), "d MMM yyyy HH:mm")}` : ""}`
                    : "Not sent yet"}
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={save} className="grid gap-4 pt-2">
          <div className="grid gap-2">
            <Label htmlFor="recipients">Recipients (separate with commas)</Label>
            <Input id="recipients" placeholder="team@company.com, manager@company.com" value={recipients} onChange={(e) => setRecipients(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label>Frequency</Label>
            <Select value={frequency} onValueChange={setFrequency}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {FREQUENCIES.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Include sections</Label>
            <div className="space-y-2 border rounded-md p-3 bg-muted/20">
              {SECTIONS.map((s) => (
                <div key={s.value} className="flex items-center space-x-2">
                  <Checkbox id={`inc-${s.value}`} checked={sections.includes(s.value)} onCheckedChange={(v) => toggleSection(s.value, v === true)} />
                  <label htmlFor={`inc-${s.value}`} className="text-sm font-medium leading-none">{s.label}</label>
                </div>
              ))}
            </div>
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Close</Button>
            <Button type="submit" disabled={saving}>
              <Send className="mr-2 size-4" />
              {saving ? "Saving..." : "Schedule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
