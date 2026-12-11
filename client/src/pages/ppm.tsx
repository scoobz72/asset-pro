import Layout from "@/components/Layout";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, Loader2, Pause, Pencil, Play, Plus, Search, Trash2, Zap } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AssetPicker } from "@/components/AssetPicker";
import { useJobTemplates } from "@/components/JobTemplates";
import { errorMessage } from "@/components/po";
import { useUsers } from "@/hooks/use-data";
import { useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { matchesSearch } from "@/lib/search";
import { cn } from "@/lib/utils";

const LEAD_ROLES = ["Lead", "Manager", "Admin", "PlatformAdmin"];
const UNITS = ["days", "weeks", "months", "years"] as const;
const PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
const UNASSIGNED = "__unassigned__";

type Schedule = {
  id: number; assetId: string; templateId: string; frequencyValue: number; frequencyUnit: string; mode: "fixed" | "floating";
  nextDue: string; leadDays: number; assigneeId: number | null; priority: string; notes: string | null; active: boolean;
  lastJobId: string | null; lastRaisedAt: string | null; lastCompletedAt: string | null;
  assetName: string | null; category: string | null; subCategory: string | null; locationName: string | null;
  templateName: string | null; assigneeName: string | null; frequency: string;
  openJob: { id: string; status: string; dueDate: string | null } | null;
  state: "Paused" | "Overdue" | "Job raised" | "Due soon" | "Scheduled";
};
type ForecastRow = { scheduleId: number; assetId: string; assetName: string | null; templateName: string | null; locationName: string | null; due: string; assigneeName: string | null; jobId: string | null };

/** Common frequencies, as value + unit. */
const PRESETS: { label: string; value: number; unit: (typeof UNITS)[number] }[] = [
  { label: "Weekly", value: 1, unit: "weeks" },
  { label: "Fortnightly", value: 2, unit: "weeks" },
  { label: "Monthly", value: 1, unit: "months" },
  { label: "Quarterly", value: 3, unit: "months" },
  { label: "6-monthly", value: 6, unit: "months" },
  { label: "Yearly", value: 1, unit: "years" },
];

const fmt = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

function StateBadge({ state }: { state: Schedule["state"] }) {
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap",
      state === "Overdue" && "border-red-300 bg-red-50 text-red-700",
      state === "Due soon" && "border-amber-300 bg-amber-50 text-amber-800",
      state === "Job raised" && "border-blue-300 bg-blue-50 text-blue-700",
      state === "Scheduled" && "border-green-300 bg-green-50 text-green-700",
      state === "Paused" && "text-muted-foreground")}>{state}</Badge>
  );
}

export default function Ppm() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const canEdit = LEAD_ROLES.includes(me?.role ?? "");
  const [view, setView] = useState<"schedules" | "forecast">("schedules");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const { data: schedules = [], isLoading } = useQuery<Schedule[]>({ queryKey: ["/api/ppm"] });
  const { data: forecast = [], isLoading: forecastLoading } = useQuery<ForecastRow[]>({ queryKey: ["/api/ppm/forecast?days=90"], enabled: view === "forecast" });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/ppm"] });
    queryClient.invalidateQueries({ queryKey: ["/api/ppm/forecast?days=90"] });
    queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
  };
  const raise = useMutation({
    mutationFn: async (id: number) => (await apiRequest("POST", `/api/ppm/${id}/raise`)).json() as Promise<{ raised: string[] }>,
    onSuccess: (r) => {
      refresh();
      toast({ title: r.raised.length ? `Raised ${r.raised.join(", ")}` : "No job raised", description: r.raised.length ? undefined : "This schedule already has an open PM job." });
    },
    onError: (e) => toast({ title: "Couldn't raise the job", description: errorMessage(e), variant: "destructive" }),
  });
  const toggle = useMutation({
    mutationFn: async (s: Schedule) => apiRequest("PUT", `/api/ppm/${s.id}`, { ...toInput(s), active: !s.active }),
    onSuccess: refresh,
    onError: (e) => toast({ title: "Couldn't change the schedule", description: errorMessage(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `/api/ppm/${id}`),
    onSuccess: () => { refresh(); toast({ title: "PM schedule deleted", description: "Jobs it already raised are kept." }); },
    onError: (e) => toast({ title: "Couldn't delete", description: errorMessage(e), variant: "destructive" }),
  });

  const q = search.trim();
  const rows = useMemo(() => schedules.filter((s) => matchesSearch(q, s.assetId, s.assetName, s.templateName, s.locationName, s.category, s.subCategory, s.assigneeName, s.frequency, s.state)), [schedules, q]);
  const counts = useMemo(() => ({
    active: schedules.filter((s) => s.active).length,
    overdue: schedules.filter((s) => s.state === "Overdue").length,
    soon: schedules.filter((s) => s.state === "Due soon" || s.state === "Job raised").length,
    assets: new Set(schedules.map((s) => s.assetId)).size,
  }), [schedules]);
  const forecastRows = useMemo(() => forecast.filter((f) => matchesSearch(q, f.assetId, f.assetName, f.templateName, f.locationName, f.assigneeName)), [forecast, q]);

  return (
    <Layout>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">PPM</h1>
          <p className="text-muted-foreground mt-1">Planned maintenance schedules per asset. Each schedule raises its PM job automatically ahead of the due date.</p>
        </div>
        {canEdit && (
          <Button onClick={() => setEditing("new")} data-testid="button-new-ppm"><Plus className="size-4 mr-1" /> New PM schedule</Button>
        )}
      </div>

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4 mb-4">
        <Stat label="Active schedules" value={counts.active} />
        <Stat label="Assets with PM" value={counts.assets} />
        <Stat label="Due soon / job raised" value={counts.soon} tone="amber" />
        <Stat label="Overdue" value={counts.overdue} tone={counts.overdue ? "red" : undefined} />
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
          <TabsList>
            <TabsTrigger value="schedules" data-testid="tab-ppm-schedules">Schedules</TabsTrigger>
            <TabsTrigger value="forecast" data-testid="tab-ppm-forecast">Next 90 days</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-8 h-9" placeholder="Search asset, line, template, engineer…" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-ppm" />
        </div>
      </div>

      {view === "schedules" ? (
        <Card><CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Asset</TableHead>
                <TableHead className="hidden md:table-cell">Line / Location</TableHead>
                <TableHead>PM template</TableHead>
                <TableHead>Frequency</TableHead>
                <TableHead>Next due</TableHead>
                <TableHead className="hidden lg:table-cell">Engineer</TableHead>
                <TableHead>Status</TableHead>
                {canEdit && <TableHead className="text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={8} className="h-24 text-center"><Loader2 className="size-5 animate-spin inline" /></TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="h-24 text-center text-muted-foreground" data-testid="text-no-ppm">
                  {schedules.length === 0 ? "No PM schedules yet. Add one to plan an asset's planned maintenance." : "No schedules match."}
                </TableCell></TableRow>
              ) : rows.map((s) => (
                <TableRow key={s.id} data-testid={`row-ppm-${s.id}`} className={cn(!s.active && "opacity-60")}>
                  <TableCell>
                    <div className="font-medium">{s.assetName ?? s.assetId}</div>
                    <div className="text-xs text-muted-foreground">
                      <span className="font-mono">{s.assetId}</span>
                      {s.category && <> · {[s.category, s.subCategory].filter(Boolean).join(" › ")}</>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground">{s.locationName ?? "—"}</TableCell>
                  <TableCell>{s.templateName ?? <span className="text-destructive">Template missing</span>}</TableCell>
                  <TableCell>
                    <div>{s.frequency}</div>
                    <div className="text-xs text-muted-foreground">{s.mode === "floating" ? "From last completion" : "Fixed dates"}</div>
                  </TableCell>
                  <TableCell>
                    <div className="whitespace-nowrap">{fmt(s.openJob?.dueDate ?? s.nextDue)}</div>
                    {s.openJob ? (
                      <Link href={`/jobs/${encodeURIComponent(s.openJob.id)}`} className="text-xs text-primary hover:underline">{s.openJob.id} · {s.openJob.status}</Link>
                    ) : s.lastCompletedAt ? (
                      <div className="text-xs text-muted-foreground">Last done {fmt(s.lastCompletedAt)}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">{s.assigneeName ?? <span className="text-muted-foreground italic">Unassigned</span>}</TableCell>
                  <TableCell><StateBadge state={s.state} /></TableCell>
                  {canEdit && (
                    <TableCell className="text-right whitespace-nowrap">
                      <Button size="icon" variant="ghost" title="Raise the PM job now" aria-label="Raise the PM job now" disabled={!s.active || !!s.openJob || raise.isPending}
                        onClick={() => raise.mutate(s.id)} data-testid={`button-raise-ppm-${s.id}`}><Zap className="size-4" /></Button>
                      <Button size="icon" variant="ghost" title={s.active ? "Pause" : "Resume"} aria-label={s.active ? "Pause" : "Resume"}
                        onClick={() => toggle.mutate(s)} data-testid={`button-toggle-ppm-${s.id}`}>{s.active ? <Pause className="size-4" /> : <Play className="size-4" />}</Button>
                      <Button size="icon" variant="ghost" title="Edit" aria-label="Edit" onClick={() => setEditing(s)} data-testid={`button-edit-ppm-${s.id}`}><Pencil className="size-4" /></Button>
                      <Button size="icon" variant="ghost" title="Delete" aria-label="Delete" className="text-destructive"
                        onClick={() => { if (window.confirm(`Delete the ${s.frequency.toLowerCase()} ${s.templateName ?? "PM"} schedule for ${s.assetName ?? s.assetId}? Jobs it already raised are kept.`)) remove.mutate(s.id); }}
                        data-testid={`button-delete-ppm-${s.id}`}><Trash2 className="size-4" /></Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent></Card>
      ) : (
        <Card><CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Due</TableHead>
                <TableHead>Asset</TableHead>
                <TableHead className="hidden md:table-cell">Line / Location</TableHead>
                <TableHead>PM template</TableHead>
                <TableHead className="hidden lg:table-cell">Engineer</TableHead>
                <TableHead>Job</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {forecastLoading ? (
                <TableRow><TableCell colSpan={6} className="h-24 text-center"><Loader2 className="size-5 animate-spin inline" /></TableCell></TableRow>
              ) : forecastRows.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">No PMs due in the next 90 days.</TableCell></TableRow>
              ) : forecastRows.map((f, i) => (
                <TableRow key={`${f.scheduleId}-${f.due}-${i}`} className={cn(f.due < ukToday() && "bg-red-50/60")}>
                  <TableCell className="whitespace-nowrap font-medium">{fmt(f.due)}</TableCell>
                  <TableCell>{f.assetName ?? f.assetId} <span className="font-mono text-xs text-muted-foreground">{f.assetId}</span></TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground">{f.locationName ?? "—"}</TableCell>
                  <TableCell>{f.templateName ?? "—"}</TableCell>
                  <TableCell className="hidden lg:table-cell">{f.assigneeName ?? <span className="text-muted-foreground italic">Unassigned</span>}</TableCell>
                  <TableCell>{f.jobId
                    ? <Link href={`/jobs/${encodeURIComponent(f.jobId)}`} className="text-primary hover:underline font-mono text-xs">{f.jobId}</Link>
                    : <span className="text-xs text-muted-foreground">Planned</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent></Card>
      )}

      {editing && <ScheduleDialog schedule={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </Layout>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "amber" | "red" }) {
  return (
    <Card><CardContent className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-2xl font-bold", tone === "amber" && value > 0 && "text-amber-700", tone === "red" && "text-red-600")}>{value}</p>
    </CardContent></Card>
  );
}

type PmForm = {
  assetId: string; templateId: string; frequencyValue: number; frequencyUnit: (typeof UNITS)[number]; mode: "fixed" | "floating";
  nextDue: string; leadDays: number; assigneeId: number | null; priority: (typeof PRIORITIES)[number]; notes: string | null; active: boolean;
};
function toInput(s: Schedule): PmForm {
  return {
    assetId: s.assetId, templateId: s.templateId, frequencyValue: s.frequencyValue, frequencyUnit: s.frequencyUnit as PmForm["frequencyUnit"],
    mode: s.mode, nextDue: s.nextDue.slice(0, 10), leadDays: s.leadDays, assigneeId: s.assigneeId,
    priority: (PRIORITIES as readonly string[]).includes(s.priority) ? s.priority as PmForm["priority"] : "Medium", notes: s.notes, active: s.active,
  };
}

function ScheduleDialog({ schedule, onClose, onSaved }: { schedule: Schedule | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState<PmForm>(() => schedule ? toInput(schedule) : {
    assetId: "", templateId: "", frequencyValue: 1, frequencyUnit: "months", mode: "fixed", nextDue: ukToday(), leadDays: 7,
    assigneeId: null, priority: "Medium", notes: null, active: true,
  });
  const set = <K extends keyof PmForm>(k: K, v: PmForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const { templates, hiddenForCategory, asset, isLoading } = useJobTemplates("Planned", form.assetId || null);
  const { data: usersData = [] } = useUsers();
  const engineers = (usersData as { id: number; name: string; active?: boolean }[]).filter((u) => u.active !== false);
  const [tried, setTried] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const body = { ...form, notes: form.notes?.trim() || null };
      return schedule ? apiRequest("PUT", `/api/ppm/${schedule.id}`, body) : apiRequest("POST", "/api/ppm", body);
    },
    onSuccess: () => {
      onSaved();
      toast({ title: schedule ? "PM schedule saved" : "PM schedule added", description: "Its job is raised automatically when it's within the lead time." });
      onClose();
    },
    onError: (e) => toast({ title: "Couldn't save", description: errorMessage(e), variant: "destructive" }),
  });
  const missing = [!form.assetId && "asset", !form.templateId && "template", !(form.frequencyValue >= 1) && "frequency", !form.nextDue && "due"].filter(Boolean) as string[];
  const submit = () => {
    setTried(true);
    if (missing.length === 0) save.mutate();
  };
  const preset = PRESETS.find((p) => p.value === form.frequencyValue && p.unit === form.frequencyUnit)?.label ?? "custom";
  const templateOk = templates.some((t) => t.id === form.templateId);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[640px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarClock className="size-5" /> {schedule ? "Edit PM schedule" : "New PM schedule"}</DialogTitle>
          <DialogDescription>Choose the asset, its PM template and how often it's done. The PM job is raised automatically before each due date.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <AssetPicker value={form.assetId || null} onChange={(v) => { set("assetId", v ?? ""); set("templateId", ""); }} allowNone={false}
            required invalid={tried && missing.includes("asset")} testId="select-ppm-asset" />

          <div className="grid gap-1.5">
            <Label className={cn(tried && missing.includes("template") && "text-destructive")}>PM template *</Label>
            <Select value={templateOk ? form.templateId : ""} onValueChange={(v) => set("templateId", v)} disabled={!form.assetId || isLoading}>
              <SelectTrigger className={cn(tried && missing.includes("template") && "border-destructive")} data-testid="select-ppm-template">
                <SelectValue placeholder={form.assetId ? "Choose a PM template" : "Choose the asset first"} />
              </SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}{t.assetCategory ? ` (${[t.assetCategory, t.assetSubCategory].filter(Boolean).join(" › ")})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.assetId && !isLoading && templates.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {hiddenForCategory > 0 && asset ? `No PM templates for ${[asset.category, asset.subCategory].filter(Boolean).join(" › ") || "assets with no category"}. ` : "No PM templates yet. "}
                <Link href="/templates" className="text-primary hover:underline">Add one in Templates</Link>.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>Frequency *</Label>
              <Select value={preset} onValueChange={(v) => {
                const p = PRESETS.find((x) => x.label === v);
                if (p) { set("frequencyValue", p.value); set("frequencyUnit", p.unit); }
              }}>
                <SelectTrigger data-testid="select-ppm-frequency"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRESETS.map((p) => <SelectItem key={p.label} value={p.label}>{p.label}</SelectItem>)}
                  <SelectItem value="custom">Custom…</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Every</span>
                <Input type="number" min={1} max={520} className={cn("h-8 w-20", tried && missing.includes("frequency") && "border-destructive")} value={form.frequencyValue}
                  onChange={(e) => set("frequencyValue", Math.max(0, Math.floor(Number(e.target.value) || 0)))} data-testid="input-ppm-frequency-value" aria-label="Frequency number" />
                <Select value={form.frequencyUnit} onValueChange={(v) => set("frequencyUnit", v as PmForm["frequencyUnit"])}>
                  <SelectTrigger className="h-8 w-28" data-testid="select-ppm-frequency-unit" aria-label="Frequency unit"><SelectValue /></SelectTrigger>
                  <SelectContent>{UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-1.5 content-start">
              <Label htmlFor="ppm-next-due" className={cn(tried && missing.includes("due") && "text-destructive")}>{schedule ? "Next due *" : "First due *"}</Label>
              <Input id="ppm-next-due" type="date" value={form.nextDue} onChange={(e) => set("nextDue", e.target.value)} data-testid="input-ppm-next-due" />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label>Next date worked out from</Label>
            <Select value={form.mode} onValueChange={(v) => set("mode", v as PmForm["mode"])}>
              <SelectTrigger data-testid="select-ppm-mode"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="fixed">Fixed dates – the previous due date (keeps to the calendar)</SelectItem>
                <SelectItem value="floating">Last completion – the day the last PM was completed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label htmlFor="ppm-lead">Raise job (days before due)</Label>
              <Input id="ppm-lead" type="number" min={0} max={90} value={form.leadDays}
                onChange={(e) => set("leadDays", Math.min(90, Math.max(0, Math.floor(Number(e.target.value) || 0))))} data-testid="input-ppm-lead-days" />
            </div>
            <div className="grid gap-1.5">
              <Label>Engineer</Label>
              <Select value={form.assigneeId ? String(form.assigneeId) : UNASSIGNED} onValueChange={(v) => set("assigneeId", v === UNASSIGNED ? null : Number(v))}>
                <SelectTrigger data-testid="select-ppm-assignee"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNASSIGNED}>Unassigned – any engineer can take it</SelectItem>
                  {engineers.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={(v) => set("priority", v as PmForm["priority"])}>
                <SelectTrigger data-testid="select-ppm-priority"><SelectValue /></SelectTrigger>
                <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="ppm-notes">Notes for the job (optional)</Label>
            <Textarea id="ppm-notes" rows={2} maxLength={1000} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} data-testid="textarea-ppm-notes" />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={form.active} onCheckedChange={(v) => set("active", v)} data-testid="switch-ppm-active" /> Active (raise jobs automatically)
          </label>
          {tried && missing.length > 0 && <p className="text-sm text-destructive">Fill in the fields marked in red.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending} data-testid="button-save-ppm">
            {save.isPending && <Loader2 className="size-4 mr-1 animate-spin" />}{schedule ? "Save" : "Add schedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
