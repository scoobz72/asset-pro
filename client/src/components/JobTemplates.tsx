/**
 * Job templates by job type: the picker only offers templates for the job's type
 * (PM templates for PM jobs, breakdown for breakdowns, WR for work requests), and the
 * checklist card shows the steps and sign-offs the template put on the job.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCheck, Loader2, PenLine } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { JOB_TYPE_SHORT } from "@shared/constants";

export type Template = { id: string; name: string; type: string; description: string | null; steps: unknown; signOffs: string[] };
export type ChecklistStep = { id: number; text: string; required: boolean; done: boolean; doneBy: string | null; doneAt: string | null };
export type JobSignOff = { role: string; signedBy: string | null; signedAt: string | null };

const NONE = "__none__";
export const typeShort = (t: string | null | undefined) => JOB_TYPE_SHORT[(t ?? "Breakdown") as keyof typeof JOB_TYPE_SHORT] ?? t ?? "";

export function useJobTemplates(jobType: string | null | undefined) {
  const { data = [], isLoading } = useQuery<Template[]>({ queryKey: ["/api/templates"] });
  const type = jobType || "Breakdown";
  return { templates: data.filter((t) => t.type === type).sort((a, b) => a.name.localeCompare(b.name)), isLoading };
}

const stepCount = (t: Template) => (Array.isArray(t.steps) ? t.steps.length : 0);

/** Template choice for a job of `jobType`. Empty string means no template. */
export function TemplatePicker({ jobType, value, onChange, className, testId }: {
  jobType: string | null | undefined; value: string; onChange: (id: string) => void; className?: string; testId?: string;
}) {
  const { templates, isLoading } = useJobTemplates(jobType);
  const label = typeShort(jobType || "Breakdown");
  return (
    <div className={cn("space-y-1", className)}>
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)} disabled={isLoading}>
        <SelectTrigger data-testid={testId}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No template</SelectItem>
          {templates.map((t) => (
            <SelectItem key={t.id} value={t.id}>{t.name} · {stepCount(t)} step{stepCount(t) === 1 ? "" : "s"}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!isLoading && templates.length === 0 && (
        <p className="text-xs text-muted-foreground">No {label} templates yet. <Link href="/templates" className="underline">Create one</Link>.</p>
      )}
    </div>
  );
}

function refreshJob(id: string) {
  queryClient.invalidateQueries({ queryKey: ["/api/jobs", encodeURIComponent(id), "record"] });
  queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/** Checklist and sign-offs on the job page, with the template choice. */
export function ChecklistCard({ job }: {
  job: { id: string; type: string | null; status: string; templateId: string | null; templateName: string | null; checklist: ChecklistStep[]; signOffs: JobSignOff[] };
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const steps = Array.isArray(job.checklist) ? job.checklist : [];
  const signs = Array.isArray(job.signOffs) ? job.signOffs : [];
  const completed = job.status === "Completed";
  const required = steps.filter((s) => s.required);
  const requiredDone = required.filter((s) => s.done).length;

  const call = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      refreshJob(job.id);
      if (ok) toast({ title: ok });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message.replace(/^\d{3}:\s*/, "") : String(err);
      let text = msg;
      try { text = JSON.parse(msg).message ?? msg; } catch { /* plain text */ }
      toast({ title: "Not saved", description: text, variant: "destructive" });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const tick = (s: ChecklistStep, done: boolean) =>
    call(`step-${s.id}`, () => apiRequest("POST", `/api/jobs/${encodeURIComponent(job.id)}/checklist/${s.id}`, { done }));
  const sign = (s: JobSignOff, signed: boolean) =>
    call(`sign-${s.role}`, () => apiRequest("POST", `/api/jobs/${encodeURIComponent(job.id)}/sign-offs`, { role: s.role, signed }), signed ? `Signed off as ${s.role}` : undefined);
  const applyTemplate = async () => {
    const templateId = choosing || null;
    if (steps.some((s) => s.done) && !window.confirm("Changing the template replaces the checklist, including ticked steps. Continue?")) return;
    const ok = await call("template", () => apiRequest("PUT", `/api/jobs/${encodeURIComponent(job.id)}/template`, { templateId }), templateId ? "Template applied" : "Template removed");
    if (ok) setChoosing(null);
  };

  return (
    <Card className="mb-6" data-testid="card-job-checklist">
      <CardHeader className="pb-2 flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base flex items-center gap-2"><ClipboardCheck className="size-4" /> Checklist</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            {job.templateName ? <>From the {typeShort(job.type)} template <strong>{job.templateName}</strong></> : `No template on this ${typeShort(job.type)} job.`}
            {required.length > 0 && <> · {requiredDone} of {required.length} required steps done</>}
          </p>
        </div>
        {!completed && choosing === null && (
          <Button variant="outline" size="sm" onClick={() => setChoosing(job.templateId ?? "")} data-testid="button-change-template">
            {job.templateId ? "Change template" : "Use a template"}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {choosing !== null && (
          <div className="flex flex-col sm:flex-row gap-2 sm:items-start rounded-md border p-3 bg-muted/30">
            <TemplatePicker jobType={job.type} value={choosing} onChange={setChoosing} className="flex-1" testId="select-job-template" />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setChoosing(null)}>Cancel</Button>
              <Button size="sm" onClick={applyTemplate} disabled={busy === "template" || choosing === (job.templateId ?? "")}>
                {busy === "template" && <Loader2 className="mr-1 size-3 animate-spin" />} Apply
              </Button>
            </div>
          </div>
        )}

        {steps.length > 0 && (
          <ol className="space-y-1.5">
            {steps.map((s) => (
              <li key={s.id} className={cn("flex items-start gap-3 rounded-md border p-2.5", s.done && "bg-green-50/60 dark:bg-green-950/20 border-green-200")}>
                <Checkbox className="mt-0.5" checked={s.done} disabled={completed || busy === `step-${s.id}`}
                  onCheckedChange={(v) => tick(s, v === true)} aria-label={`Step ${s.id}`} data-testid={`check-step-${s.id}`} />
                <div className="flex-1 min-w-0">
                  <div className={cn("text-sm", s.done && "text-muted-foreground line-through")}>
                    <span className="text-muted-foreground mr-1">{s.id}.</span>{s.text}
                    {s.required && !s.done && <Badge variant="outline" className="ml-2 text-[10px] py-0">Required</Badge>}
                  </div>
                  {s.done && <div className="text-xs text-muted-foreground">{s.doneBy} · {when(s.doneAt)}</div>}
                </div>
              </li>
            ))}
          </ol>
        )}

        {signs.length > 0 && (
          <div>
            <p className="text-sm font-medium mb-2">Sign-offs</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {signs.map((s) => (
                <div key={s.role} className={cn("rounded-md border p-2.5 flex items-center justify-between gap-2", s.signedBy && "border-green-200 bg-green-50/60 dark:bg-green-950/20")}>
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{s.role}</div>
                    <div className="text-xs text-muted-foreground">{s.signedBy ? <><CheckCircle2 className="inline size-3 text-green-600 mr-1" />{s.signedBy} · {when(s.signedAt)}</> : "Not signed"}</div>
                  </div>
                  {!completed && (s.signedBy ? (
                    <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy === `sign-${s.role}`} onClick={() => sign(s, false)}>Clear</Button>
                  ) : (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy === `sign-${s.role}`} onClick={() => sign(s, true)} data-testid={`button-sign-${s.role}`}>
                      <PenLine className="mr-1 size-3" /> Sign
                    </Button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
        {steps.length === 0 && signs.length === 0 && choosing === null && (
          <p className="text-sm text-muted-foreground">Choose a {typeShort(job.type)} template to add its steps and sign-offs to this job.</p>
        )}
        {(required.length > 0 || signs.length > 0) && !completed && (
          <p className="text-xs text-muted-foreground">The job can be completed once every required step is ticked and every sign-off is signed.</p>
        )}
      </CardContent>
    </Card>
  );
}
