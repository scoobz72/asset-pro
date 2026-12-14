/**
 * Report Designer tab: saved reports for everyone; for Report Designers, an AI
 * "ask a question" box and a field-by-field builder, with chart, save and schedule.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bot, ChevronDown, ChevronUp, FileBarChart, Loader2, Play, Plus, Save, Sparkles, Trash2, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScheduleReportDialog } from "@/components/ScheduleReportDialog";
import { ReportDownload } from "@/components/ReportDownload";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser } from "@/hooks/use-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  AGGREGATES, AGG_LABELS, CHART_TYPES, DATE_PRESETS, DATE_PRESET_LABELS, FILTER_OPS, FILTER_OP_LABELS,
  type FieldDef, type ReportSpec, type SourceKey,
} from "@shared/reportDesigner";
import { JOB_PRIORITIES, JOB_TYPES, PO_STATUSES } from "@shared/constants";

type Meta = {
  canDesign: boolean; aiEnabled: boolean; showCost: boolean; canSchedule: boolean;
  sources: Record<SourceKey, { label: string; description: string; dateField: string; defaultColumns: string[]; fields: FieldDef[] }>;
  values: { lines: string[]; sites: string[]; assetCategories: string[]; assetSubCategories: string[]; engineers: string[]; partCategories: string[] } | null;
};
type Column = { key: string; label: string; type: FieldDef["type"] };
type Result = {
  spec: ReportSpec; title: string; columns: Column[]; rows: Record<string, string | number | null>[];
  totalRows: number; truncated: boolean; description: string; hiddenMoney: boolean; explanation?: string;
  saved?: SavedReport;
};
type SavedReport = { id: number; name: string; description: string | null; shared: boolean; spec: ReportSpec; createdById: number | null; createdByName: string | null; updatedAt: string };

const EXAMPLES = [
  "Show me the breakdowns on line 5 this week",
  "Breakdowns by line this month",
  "Top 10 assets by breakdowns in the last 90 days",
  "Parts used by asset category last month, with value",
  "Open jobs by engineer",
  "Parts below minimum stock",
];
const COLORS = ["#2563eb", "#F28C28", "#10b981", "#ef4444", "#8b5cf6", "#06b6d4", "#f97316", "#64748b"];
const JOB_STATUSES = ["Open", "Scheduled", "In Progress", "Completed"];

const blankSpec = (source: SourceKey, meta: Meta): ReportSpec => ({
  source, columns: meta.sources[source].defaultColumns, filters: [], date: { field: meta.sources[source].dateField, preset: "all" },
  groupBy: null, dateBucket: null, measures: [{ agg: "count" }], sort: null, limit: 500, chart: "none",
});

const fmt = (v: unknown, type: Column["type"]) => {
  if (v === null || v === undefined || v === "") return "–";
  if (type === "money") return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(v));
  if (type === "date" && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  if (typeof v === "number") return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(v);
  return String(v);
};

const errText = (err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  const body = msg.replace(/^\d{3}:\s*/, "");
  try { return JSON.parse(body).message ?? body; } catch { return body; }
};

/** Suggested values for a filter field (lines, engineers, statuses…). */
function suggestions(meta: Meta, source: SourceKey, field: string): string[] {
  const v = meta.values;
  if (!v) return [];
  if (field === "line") return v.lines;
  if (field === "site") return v.sites;
  if (field === "engineer" || field === "requestedBy") return v.engineers;
  if ((field === "category" && source !== "stock") || field === "assetCategory") return v.assetCategories;
  if (field === "subCategory") return v.assetSubCategories;
  if (field === "partCategory" || (field === "category" && source === "stock")) return v.partCategories;
  if (field === "type" || field === "jobType") return [...JOB_TYPES];
  if (field === "priority") return [...JOB_PRIORITIES];
  if (field === "status" && source === "jobs") return JOB_STATUSES;
  if ((field === "status" && source === "purchaseOrders") || field === "poStatus") return [...PO_STATUSES];
  if (field === "overdue" || field === "belowMin") return ["Yes", "No"];
  return [];
}

export function ReportDesigner() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const { data: meta } = useQuery<Meta>({ queryKey: ["/api/report-designer/meta"] });
  const { data: saved = [] } = useQuery<SavedReport[]>({ queryKey: ["/api/saved-reports"] });
  const [spec, setSpec] = useState<ReportSpec | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [loaded, setLoaded] = useState<SavedReport | null>(null);
  const [running, setRunning] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);

  // Start a blank jobs report once the field list arrives; open a saved report from ?report=ID.
  useEffect(() => {
    if (!meta || spec) return;
    setSpec(blankSpec("jobs", meta));
    const id = Number(new URLSearchParams(window.location.search).get("report"));
    if (id) openSaved(id);
  }, [meta]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!meta || !spec) return <p className="text-muted-foreground flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Loading the report designer…</p>;
  const src = meta.sources[spec.source];
  const fieldsOf = (pred: (f: FieldDef) => boolean = () => true) => src.fields.filter(pred);
  const update = (patch: Partial<ReportSpec>) => setSpec((s) => ({ ...s!, ...patch }));

  const run = async (s: ReportSpec = spec) => {
    setRunning(true);
    try {
      const r = await (await apiRequest("POST", "/api/report-designer/run", { spec: s })).json() as Result;
      setResult(r);
      setSpec(r.spec);
    } catch (err) {
      toast({ title: "Couldn't run the report", description: errText(err), variant: "destructive" });
    } finally {
      setRunning(false);
    }
  };

  async function openSaved(id: number) {
    setRunning(true);
    try {
      const r = await (await apiRequest("GET", `/api/saved-reports/${id}/run`)).json() as Result;
      setResult(r);
      setSpec(r.spec);
      setLoaded(r.saved ?? null);
      const u = new URL(window.location.href);
      u.searchParams.set("tab", "designer"); u.searchParams.set("report", String(id));
      window.history.replaceState(null, "", u.toString());
    } catch (err) {
      toast({ title: "Couldn't open the report", description: errText(err), variant: "destructive" });
    } finally {
      setRunning(false);
    }
  }

  const ask = async (q = question) => {
    if (!q.trim()) return;
    setAsking(true);
    try {
      const r = await (await apiRequest("POST", "/api/report-designer/ask", { question: q.trim(), current: result ? spec : null })).json() as Result;
      setResult(r);
      setSpec(r.spec);
      setLoaded(null);
    } catch (err) {
      toast({ title: "The assistant couldn't build that", description: errText(err), variant: "destructive" });
    } finally {
      setAsking(false);
    }
  };

  const newReport = () => {
    setSpec(blankSpec("jobs", meta)); setResult(null); setLoaded(null); setQuestion(""); setBuilderOpen(true);
    const u = new URL(window.location.href); u.searchParams.delete("report"); window.history.replaceState(null, "", u.toString());
  };

  const removeSaved = async (r: SavedReport) => {
    if (!window.confirm(`Delete the saved report "${r.name}"? Any email schedule for it will stop working.`)) return;
    try {
      await apiRequest("DELETE", `/api/saved-reports/${r.id}`);
      queryClient.invalidateQueries({ queryKey: ["/api/saved-reports"] });
      if (loaded?.id === r.id) setLoaded(null);
      toast({ title: "Report deleted" });
    } catch (err) {
      toast({ title: "Couldn't delete", description: errText(err), variant: "destructive" });
    }
  };

  const canEditLoaded = !!loaded && meta.canDesign && (loaded.createdById === me?.id || me?.role === "Admin" || me?.role === "PlatformAdmin");

  return (
    <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
      {/* Saved reports */}
      <Card className="self-start print:hidden">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2"><FileBarChart className="size-4" /> Saved reports</CardTitle>
          <CardDescription>{meta.canDesign ? "Reports you and other designers have saved." : "Reports built by your Report Designers."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1">
          {meta.canDesign && (
            <Button variant="outline" size="sm" className="w-full mb-2" onClick={newReport} data-testid="button-new-report"><Plus className="mr-1 size-4" /> New report</Button>
          )}
          {saved.length === 0 && <p className="text-sm text-muted-foreground">No saved reports yet.</p>}
          {saved.map((r) => (
            <div key={r.id} className={cn("group flex items-start gap-1 rounded-md px-2 py-1.5 hover:bg-muted", loaded?.id === r.id && "bg-muted")}>
              <button type="button" className="flex-1 text-left min-w-0" onClick={() => openSaved(r.id)} data-testid={`saved-report-${r.id}`}>
                <span className="block text-sm font-medium truncate">{r.name}</span>
                <span className="block text-xs text-muted-foreground truncate">{r.shared ? "Shared" : "Only you"}{r.createdByName ? ` · ${r.createdByName}` : ""}</span>
              </button>
              {meta.canDesign && (r.createdById === me?.id || me?.role === "Admin" || me?.role === "PlatformAdmin") && (
                <Button variant="ghost" size="icon" className="size-7 opacity-0 group-hover:opacity-100" aria-label={`Delete ${r.name}`} onClick={() => removeSaved(r)}>
                  <Trash2 className="size-3.5" />
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="space-y-6 min-w-0">
        {meta.canDesign && (
          <Card className="print:hidden">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2"><Sparkles className="size-4 text-amber-500" /> Ask for a report</CardTitle>
              <CardDescription>Describe the report in your own words. You can then refine it below or ask a follow-up, e.g. "now by engineer".</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {meta.aiEnabled ? (
                <>
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(); }}>
                    <Input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000}
                      placeholder="e.g. Show me the breakdowns on line 5 this week" data-testid="input-report-question" />
                    <Button type="submit" disabled={asking || question.trim().length < 3} data-testid="button-ask-report">
                      {asking ? <Loader2 className="size-4 animate-spin" /> : <Bot className="size-4" />}<span className="ml-2 hidden sm:inline">Ask</span>
                    </Button>
                  </form>
                  <div className="flex flex-wrap gap-1.5">
                    {EXAMPLES.map((ex) => (
                      <button key={ex} type="button" className="text-xs rounded-full border px-2.5 py-1 hover:bg-muted" onClick={() => { setQuestion(ex); ask(ex); }} disabled={asking}>{ex}</button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">The AI assistant isn't switched on for this server yet (an administrator adds an Anthropic API key). You can still build reports with the fields below.</p>
              )}
            </CardContent>
          </Card>
        )}

        {meta.canDesign && (
          <Card className="print:hidden">
            <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base">Build with fields</CardTitle>
                <CardDescription>{src.label}: {src.description}</CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setBuilderOpen((o) => !o)} data-testid="button-toggle-builder">
                {builderOpen ? <><ChevronUp className="mr-1 size-4" /> Hide</> : <><ChevronDown className="mr-1 size-4" /> Show</>}
              </Button>
            </CardHeader>
            {builderOpen && (
              <CardContent className="space-y-5">
                <Builder meta={meta} spec={spec} update={update} setSpec={setSpec} fieldsOf={fieldsOf} />
                <div className="flex justify-end">
                  <Button onClick={() => run()} disabled={running} data-testid="button-run-report">
                    {running ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Play className="mr-2 size-4" />} Run report
                  </Button>
                </div>
              </CardContent>
            )}
          </Card>
        )}

        {(running || asking) && !result && <p className="text-muted-foreground flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Working…</p>}
        {!result && !running && !asking && !meta.canDesign && (
          <Card><CardContent className="py-10 text-center text-muted-foreground">Choose a saved report to run it. Ask an Admin to make you a Report Designer if you want to build your own.</CardContent></Card>
        )}

        {result && (
          <ResultView result={result} loaded={loaded} meta={meta} busy={running || asking}
            onSave={() => setSaveOpen(true)} canEditLoaded={canEditLoaded}
            onChart={(chart) => { update({ chart }); setResult({ ...result, spec: { ...result.spec, chart } }); }} />
        )}
      </div>

      {saveOpen && result && (
        <SaveDialog spec={spec} result={result} loaded={canEditLoaded ? loaded : null} onClose={() => setSaveOpen(false)}
          onSaved={(r) => { setLoaded(r); setSaveOpen(false); queryClient.invalidateQueries({ queryKey: ["/api/saved-reports"] }); }} />
      )}
    </div>
  );
}

function Builder({ meta, spec, update, setSpec, fieldsOf }: {
  meta: Meta; spec: ReportSpec; update: (p: Partial<ReportSpec>) => void; setSpec: (s: ReportSpec) => void;
  fieldsOf: (pred?: (f: FieldDef) => boolean) => FieldDef[];
}) {
  const src = meta.sources[spec.source];
  const dateFields = fieldsOf((f) => f.type === "date");
  const numberFields = fieldsOf((f) => f.type === "number" || f.type === "money");
  const summarise = !!spec.groupBy;
  const groupField = src.fields.find((f) => f.key === spec.groupBy);

  return (
    <>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Data</Label>
          <Select value={spec.source} onValueChange={(v) => setSpec(blankSpec(v as SourceKey, meta))}>
            <SelectTrigger data-testid="select-report-source"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(meta.sources) as SourceKey[]).map((k) => <SelectItem key={k} value={k}>{meta.sources[k].label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Period</Label>
          <div className="flex gap-2">
            {dateFields.length > 1 && (
              <Select value={spec.date?.field ?? src.dateField} onValueChange={(v) => update({ date: { ...spec.date, preset: spec.date?.preset ?? "all", field: v } })}>
                <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>{dateFields.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Select value={spec.date?.preset ?? "all"} onValueChange={(v) => update({ date: { ...spec.date, field: spec.date?.field ?? src.dateField, preset: v as (typeof DATE_PRESETS)[number] } })}>
              <SelectTrigger className="flex-1" data-testid="select-report-period"><SelectValue /></SelectTrigger>
              <SelectContent>{DATE_PRESETS.map((p) => <SelectItem key={p} value={p}>{DATE_PRESET_LABELS[p]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {spec.date?.preset === "custom" && (
            <div className="flex gap-2">
              <Input type="date" value={spec.date.from ?? ""} onChange={(e) => update({ date: { ...spec.date!, from: e.target.value || null } })} aria-label="From" />
              <Input type="date" value={spec.date.to ?? ""} onChange={(e) => update({ date: { ...spec.date!, to: e.target.value || null } })} aria-label="To" />
            </div>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>Show as</Label>
          <Select value={summarise ? "summary" : "list"} onValueChange={(v) => update(v === "list"
            ? { groupBy: null, dateBucket: null, chart: "none" }
            : { groupBy: fieldsOf((f) => f.type === "text")[0]?.key ?? null, measures: [{ agg: "count" }], chart: "bar" })}>
            <SelectTrigger data-testid="select-report-shape"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="list">A list (one row each)</SelectItem>
              <SelectItem value="summary">A summary (count / total by…)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-2">
        <Label>Filters</Label>
        {spec.filters.length === 0 && <p className="text-xs text-muted-foreground">No filters: everything in the period is included.</p>}
        {spec.filters.map((f, i) => {
          const field = src.fields.find((x) => x.key === f.field);
          const sugg = suggestions(meta, spec.source, f.field);
          const listId = `filter-sugg-${i}`;
          const setF = (p: Partial<typeof f>) => update({ filters: spec.filters.map((x, j) => (j === i ? { ...x, ...p } : x)) });
          const noValue = f.op === "empty" || f.op === "notEmpty";
          return (
            <div key={i} className="flex flex-wrap gap-2 items-center">
              <Select value={f.field} onValueChange={(v) => setF({ field: v, value: "" })}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>{src.fields.map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={f.op} onValueChange={(v) => setF({ op: v as typeof f.op })}>
                <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>{FILTER_OPS.filter((op) => field?.type === "text" ? !["gt", "gte", "lt", "lte"].includes(op) : true).map((op) => <SelectItem key={op} value={op}>{FILTER_OP_LABELS[op]}</SelectItem>)}</SelectContent>
              </Select>
              {!noValue && (
                <>
                  <Input className="flex-1 min-w-[160px]" list={sugg.length ? listId : undefined}
                    type={field?.type === "date" ? "date" : field?.type === "number" || field?.type === "money" ? "number" : "text"}
                    placeholder={f.op === "in" ? "Values, separated by commas" : "Value"}
                    value={Array.isArray(f.value) ? f.value.join(", ") : f.value === null || f.value === undefined ? "" : String(f.value)}
                    onChange={(e) => setF({ value: f.op === "in" ? e.target.value.split(",").map((x) => x.trim()).filter(Boolean)
                      : field?.type === "number" || field?.type === "money" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value })} />
                  {sugg.length > 0 && <datalist id={listId}>{sugg.map((s) => <option key={s} value={s} />)}</datalist>}
                </>
              )}
              <Button variant="ghost" size="icon" aria-label="Remove filter" onClick={() => update({ filters: spec.filters.filter((_, j) => j !== i) })}><X className="size-4" /></Button>
            </div>
          );
        })}
        <Button variant="outline" size="sm" onClick={() => update({ filters: [...spec.filters, { field: fieldsOf((f) => f.type === "text")[0]?.key ?? src.fields[0].key, op: "is", value: "" }] })} data-testid="button-add-filter">
          <Plus className="mr-1 size-4" /> Add filter
        </Button>
      </div>

      {summarise ? (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Group by</Label>
            <Select value={spec.groupBy ?? ""} onValueChange={(v) => update({ groupBy: v, dateBucket: src.fields.find((f) => f.key === v)?.type === "date" ? spec.dateBucket ?? "week" : null })}>
              <SelectTrigger data-testid="select-group-by"><SelectValue /></SelectTrigger>
              <SelectContent>{src.fields.filter((f) => f.type !== "money").map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
            </Select>
            {groupField?.type === "date" && (
              <Select value={spec.dateBucket ?? "week"} onValueChange={(v) => update({ dateBucket: v as ReportSpec["dateBucket"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="day">Per day</SelectItem><SelectItem value="week">Per week</SelectItem><SelectItem value="month">Per month</SelectItem></SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label>Calculate</Label>
            {spec.measures.map((m, i) => (
              <div key={i} className="flex gap-2">
                <Select value={m.agg} onValueChange={(v) => update({ measures: spec.measures.map((x, j) => (j === i ? { agg: v as typeof m.agg, field: v === "count" ? null : x.field ?? numberFields[0]?.key ?? null } : x)) })}>
                  <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>{AGGREGATES.filter((a) => a === "count" || numberFields.length).map((a) => <SelectItem key={a} value={a}>{AGG_LABELS[a]}</SelectItem>)}</SelectContent>
                </Select>
                {m.agg !== "count" && (
                  <Select value={m.field ?? ""} onValueChange={(v) => update({ measures: spec.measures.map((x, j) => (j === i ? { ...x, field: v } : x)) })}>
                    <SelectTrigger className="flex-1"><SelectValue placeholder="Of…" /></SelectTrigger>
                    <SelectContent>{numberFields.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
                {spec.measures.length > 1 && <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => update({ measures: spec.measures.filter((_, j) => j !== i) })}><X className="size-4" /></Button>}
              </div>
            ))}
            {spec.measures.length < 6 && numberFields.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => update({ measures: [...spec.measures, { agg: "sum", field: numberFields[0].key }] })}><Plus className="mr-1 size-4" /> Add a calculation</Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Label>Columns</Label>
          <div className="grid gap-x-4 gap-y-1.5 grid-cols-2 md:grid-cols-4">
            {src.fields.map((f) => (
              <label key={f.key} className="flex items-center gap-2 text-sm">
                <Checkbox checked={spec.columns.includes(f.key)}
                  onCheckedChange={(v) => update({ columns: v === true ? src.fields.filter((x) => x.key === f.key || spec.columns.includes(x.key)).map((x) => x.key) : spec.columns.filter((c) => c !== f.key) })} />
                {f.label}
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Sort by</Label>
          <div className="flex gap-2">
            <Select value={spec.sort?.field ?? "__default"} onValueChange={(v) => update({ sort: v === "__default" ? null : { field: v, dir: spec.sort?.dir ?? "desc" } })}>
              <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__default">Default</SelectItem>
                {summarise
                  ? [spec.groupBy!, ...spec.measures.map((m) => (m.agg === "count" ? "count" : `${m.agg}:${m.field}`))].map((k) => (
                    <SelectItem key={k} value={k}>{k === "count" ? "Count" : k.includes(":") ? `${AGG_LABELS[k.split(":")[0] as keyof typeof AGG_LABELS]} ${src.fields.find((f) => f.key === k.split(":")[1])?.label.toLowerCase() ?? ""}` : src.fields.find((f) => f.key === k)?.label ?? k}</SelectItem>))
                  : spec.columns.map((k) => <SelectItem key={k} value={k}>{src.fields.find((f) => f.key === k)?.label ?? k}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={spec.sort?.dir ?? "desc"} onValueChange={(v) => spec.sort && update({ sort: { ...spec.sort, dir: v as "asc" | "desc" } })} disabled={!spec.sort}>
              <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="desc">High → low</SelectItem><SelectItem value="asc">Low → high</SelectItem></SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>Rows to show</Label>
          <Select value={String(spec.limit)} onValueChange={(v) => update({ limit: Number(v) })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{[10, 25, 50, 100, 500, 2000].map((n) => <SelectItem key={n} value={String(n)}>{n === 10 ? "Top 10" : n === 25 ? "Top 25" : `Up to ${n}`}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Chart</Label>
          <Select value={spec.chart} onValueChange={(v) => update({ chart: v as ReportSpec["chart"] })} disabled={!summarise}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{CHART_TYPES.map((c) => <SelectItem key={c} value={c}>{c === "none" ? "No chart" : c === "bar" ? "Bar" : c === "line" ? "Line" : "Pie"}</SelectItem>)}</SelectContent>
          </Select>
          {!summarise && <p className="text-xs text-muted-foreground">Charts are for summaries.</p>}
        </div>
      </div>
    </>
  );
}

function ResultView({ result, loaded, meta, busy, onSave, canEditLoaded, onChart }: {
  result: Result; loaded: SavedReport | null; meta: Meta; busy: boolean; onSave: () => void; canEditLoaded: boolean;
  onChart: (c: ReportSpec["chart"]) => void;
}) {
  const grouped = !!result.spec.groupBy;
  const labelKey = result.columns[0]?.key;
  const measureCols = grouped ? result.columns.slice(1) : [];
  const chartData = useMemo(() => grouped ? result.rows.slice(0, 50).map((r) => ({ ...r, __label: String(r[labelKey] ?? "") })) : [], [result, grouped, labelKey]);
  const chart = grouped ? result.spec.chart : "none";

  const cardRef = useRef<HTMLDivElement>(null);
  return (
    <Card className="print:shadow-none" ref={cardRef} data-report-result>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-lg">{loaded?.name ?? result.title}</CardTitle>
            <CardDescription className="mt-1">{result.description}</CardDescription>
            {result.explanation && <p className="mt-2 text-sm flex gap-2"><Bot className="size-4 mt-0.5 text-amber-500 shrink-0" />{result.explanation}</p>}
            {result.hiddenMoney && <p className="mt-1 text-xs text-muted-foreground">Cost and value fields are only shown to Managers and Admins.</p>}
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <ReportDownload size="sm" target={() => cardRef.current} title={loaded?.name ?? result.title} subtitle={result.description} testId="button-download-custom-report" />
            {grouped && (
              <Select value={chart} onValueChange={(v) => onChart(v as ReportSpec["chart"])}>
                <SelectTrigger className="h-9 w-32" aria-label="Chart"><SelectValue /></SelectTrigger>
                <SelectContent>{CHART_TYPES.map((c) => <SelectItem key={c} value={c}>{c === "none" ? "No chart" : c === "bar" ? "Bar chart" : c === "line" ? "Line chart" : "Pie chart"}</SelectItem>)}</SelectContent>
              </Select>
            )}
            {meta.canDesign && (
              <Button variant="outline" size="sm" className="h-9" onClick={onSave} disabled={busy} data-testid="button-save-report">
                <Save className="mr-1 size-4" /> {canEditLoaded ? "Save changes" : "Save report"}
              </Button>
            )}
            {loaded && meta.canSchedule && (
              <ScheduleReportDialog reportType="custom" params={{ savedReportId: loaded.id, label: loaded.name }}
                title={`Schedule "${loaded.name}"`} description="Email this saved report automatically at 8:00 AM (UK time)." buttonLabel="Schedule email" />
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {chart !== "none" && chartData.length > 0 && measureCols.length > 0 && (
          <div className="h-72 print-avoid-break">
            <ResponsiveContainer width="100%" height="100%">
              {chart === "pie" ? (
                <PieChart>
                  <Pie data={chartData} dataKey={measureCols[0].key} nameKey="__label" outerRadius={100} label={(e) => String(e.__label).slice(0, 18)}>
                    {chartData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v: number) => fmt(v, measureCols[0].type)} />
                </PieChart>
              ) : chart === "line" ? (
                <LineChart data={chartData} margin={{ left: 8, right: 16, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="__label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number, _n, p) => fmt(v, measureCols.find((c) => c.key === p.dataKey)?.type ?? "number")} />
                  {measureCols.length > 1 && <Legend />}
                  {measureCols.map((c, i) => <Line key={c.key} type="monotone" dataKey={c.key} name={c.label} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={false} />)}
                </LineChart>
              ) : (
                <BarChart data={chartData} margin={{ left: 8, right: 16, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="__label" tick={{ fontSize: 11 }} interval={0} angle={chartData.length > 8 ? -35 : 0} textAnchor={chartData.length > 8 ? "end" : "middle"} height={chartData.length > 8 ? 70 : 30} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number, _n, p) => fmt(v, measureCols.find((c) => c.key === p.dataKey)?.type ?? "number")} />
                  {measureCols.length > 1 && <Legend />}
                  {measureCols.map((c, i) => <Bar key={c.key} dataKey={c.key} name={c.label} fill={COLORS[i % COLORS.length]} radius={[3, 3, 0, 0]} />)}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        )}

        {result.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Nothing matches. Try a longer period or fewer filters.</p>
        ) : (
          <div className="rounded-md border overflow-x-auto max-h-[560px] overflow-y-auto">
            <Table>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>{result.columns.map((c) => <TableHead key={c.key} className={cn(["number", "money"].includes(c.type) && "text-right")}>{c.label}</TableHead>)}</TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((r, i) => (
                  <TableRow key={i}>
                    {result.columns.map((c) => (
                      <TableCell key={c.key} className={cn("text-sm", ["number", "money"].includes(c.type) && "text-right tabular-nums whitespace-nowrap")}>
                        {c.key === "id" && result.spec.source === "jobs" && r.id ? <a className="text-primary hover:underline" href={`/jobs/${encodeURIComponent(String(r.id))}`}>{String(r.id)}</a> : fmt(r[c.key], c.type)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {result.truncated ? `Showing ${result.rows.length} of ${result.totalRows} rows.` : `${result.totalRows} row${result.totalRows === 1 ? "" : "s"}.`}
          {grouped && result.rows.length > 0 && measureCols[0]?.key === "count" && ` ${result.rows.reduce((s, r) => s + Number(r.count ?? 0), 0)} in total.`}
        </p>
      </CardContent>
    </Card>
  );
}

function SaveDialog({ spec, result, loaded, onClose, onSaved }: {
  spec: ReportSpec; result: Result; loaded: SavedReport | null; onClose: () => void; onSaved: (r: SavedReport) => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState(loaded?.name ?? (result.title.length <= 120 ? result.title : result.title.slice(0, 117) + "…"));
  const [description, setDescription] = useState(loaded?.description ?? "");
  const [shared, setShared] = useState(loaded?.shared ?? true);
  const [asNew, setAsNew] = useState(!loaded);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), description: description.trim() || null, shared, spec: { ...spec, title: name.trim() } };
      const res = loaded && !asNew
        ? await apiRequest("PUT", `/api/saved-reports/${loaded.id}`, body)
        : await apiRequest("POST", "/api/saved-reports", body);
      const saved = await res.json() as SavedReport;
      toast({ title: `Saved "${saved.name}"`, description: shared ? "Everyone in your company can run it from Saved reports." : "Only you can see it." });
      onSaved(saved);
    } catch (err) {
      toast({ title: "Couldn't save", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{loaded && !asNew ? "Save changes" : "Save report"}</DialogTitle>
          <DialogDescription>Saved reports always show the latest data when they're run, e.g. "this week" means the current week.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label>Name *</Label><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="input-report-name" /></div>
          <div className="space-y-1.5"><Label>Description</Label><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} /></div>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={shared} onCheckedChange={(v) => setShared(v === true)} /> Share with everyone in the company</label>
          {loaded && <label className="flex items-center gap-2 text-sm"><Checkbox checked={asNew} onCheckedChange={(v) => setAsNew(v === true)} /> Save as a new report (keep "{loaded.name}" as it is)</label>}
          <p className="text-xs text-muted-foreground"><Badge variant="outline" className="mr-1">Tip</Badge>Managers and Admins can email a saved report on a schedule.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !name.trim()}>{busy && <Loader2 className="mr-2 size-4 animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
