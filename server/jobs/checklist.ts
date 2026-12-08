/**
 * Job templates by job type: a PM job uses a PM template, a breakdown a breakdown template,
 * a work request a WR template. Applying one copies its steps and sign-offs onto the job,
 * so later edits to the template don't change jobs already raised.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { jobs, templates, assets, TRIAGE_ROLES, type ChecklistStep, type JobSignOff } from "@shared/schema";
import { JOB_TYPE_SHORT } from "@shared/constants";
import { JobError, type JobActor } from "./records";

type Q = typeof db | any;
const isLead = (role: string) => (TRIAGE_ROLES as readonly string[]).includes(role);
const typeLabel = (t: string | null | undefined) => JOB_TYPE_SHORT[(t ?? "Breakdown") as keyof typeof JOB_TYPE_SHORT] ?? t ?? "Breakdown";

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** Why a PM template can't be used on this asset (wrong category), or null. Only PM templates are limited by category. */
export function categoryProblem(
  tpl: { name: string; type: string; assetCategory: string | null; assetSubCategory: string | null },
  asset: { id: string; category: string | null; subCategory: string | null } | null,
): string | null {
  if (tpl.type !== "Planned" || !tpl.assetCategory) return null;
  const want = [tpl.assetCategory, tpl.assetSubCategory].filter(Boolean).join(" › ");
  if (!asset) return `${tpl.name} is for ${want} assets. Choose the asset first.`;
  if (!same(asset.category, tpl.assetCategory) || (tpl.assetSubCategory && !same(asset.subCategory, tpl.assetSubCategory))) {
    const has = [asset.category, asset.subCategory].filter(Boolean).join(" › ") || "no category";
    return `${tpl.name} is only for ${want} assets; ${asset.id} is ${has}. Choose a template for this asset's category.`;
  }
  return null;
}

export async function assetCategoryOf(q: Q, companyId: number, assetId: string | null | undefined) {
  if (!assetId) return null;
  const [a] = await q.select({ id: assets.id, category: assets.category, subCategory: assets.subCategory }).from(assets)
    .where(and(eq(assets.companyId, companyId), eq(assets.id, assetId)));
  return a ?? null;
}

/**
 * The fields to set on a job for a template, checking the template is for that job type
 * and, if it has an asset category, for that asset's category.
 */
export async function templateFields(q: Q, companyId: number, templateId: string, jobType: string | null | undefined, assetId?: string | null) {
  const [tpl] = await q.select().from(templates).where(and(eq(templates.companyId, companyId), eq(templates.id, templateId)));
  if (!tpl) throw new JobError(`Template ${templateId} not found`, 404);
  const type = jobType ?? "Breakdown";
  if (tpl.type !== type) {
    throw new JobError(`${tpl.name} is a ${typeLabel(tpl.type)} template; this is a ${typeLabel(type)} job. Choose a ${typeLabel(type)} template.`);
  }
  const problem = categoryProblem(tpl, await assetCategoryOf(q, companyId, assetId));
  if (problem) throw new JobError(problem);
  const steps = Array.isArray(tpl.steps) ? (tpl.steps as { id?: number; text?: string; required?: boolean }[]) : [];
  const checklist: ChecklistStep[] = steps
    .filter((s) => typeof s?.text === "string" && s.text.trim())
    .map((s, i) => ({ id: i + 1, text: s.text!.trim(), required: s.required !== false, done: false, doneBy: null, doneAt: null }));
  const signOffs: JobSignOff[] = (tpl.signOffs ?? []).map((role: string) => ({ role, signedBy: null, signedAt: null }));
  return { templateId: tpl.id as string, templateName: tpl.name as string, checklist, signOffs, description: (tpl.description as string | null) ?? null };
}

/** Why a job can't be completed yet, or null. */
export function completionProblem(job: { checklist: unknown; signOffs: unknown }): string | null {
  const steps = (Array.isArray(job.checklist) ? job.checklist : []) as ChecklistStep[];
  const open = steps.filter((s) => s.required && !s.done);
  if (open.length) {
    return `Tick off the required checklist step${open.length === 1 ? "" : "s"} first: ${open.slice(0, 3).map((s) => `${s.id}. ${s.text}`).join("; ")}${open.length > 3 ? ` and ${open.length - 3} more` : ""}.`;
  }
  const unsigned = ((Array.isArray(job.signOffs) ? job.signOffs : []) as JobSignOff[]).filter((s) => !s.signedBy);
  if (unsigned.length) return `Still needs sign-off by: ${unsigned.map((s) => s.role).join(", ")}.`;
  return null;
}

async function lockJob(tx: Q, companyId: number, id: string) {
  const [job] = await tx.select().from(jobs).where(and(eq(jobs.companyId, companyId), eq(jobs.id, id))).for("update");
  if (!job) throw new JobError(`Job ${id} not found`, 404);
  return job;
}

/** Puts a template on a job (or takes it off). Not once work on the checklist has started. */
export function setJobTemplate(companyId: number, jobId: string, templateId: string | null, actor: JobActor) {
  return db.transaction(async (tx) => {
    const job = await lockJob(tx, companyId, jobId);
    if (job.status === "Completed") throw new JobError("Reopen the job before changing its template.", 409);
    const steps = (job.checklist ?? []) as ChecklistStep[];
    const signs = (job.signOffs ?? []) as JobSignOff[];
    if ((steps.some((s) => s.done) || signs.some((s) => s.signedBy)) && !isLead(actor.role)) {
      throw new JobError("Checklist steps are already ticked. Only a Lead, Manager or Admin can change the template now.", 403);
    }
    const fields = templateId
      ? await templateFields(tx, companyId, templateId, job.type, job.assetId)
      : { templateId: null, templateName: null, checklist: [], signOffs: [], description: null };
    const [updated] = await tx.update(jobs).set({
      templateId: fields.templateId, templateName: fields.templateName, checklist: fields.checklist, signOffs: fields.signOffs,
      description: job.description || fields.description || null,
      // PM jobs are named after their template.
      ...(job.type === "Planned" && fields.templateName ? { title: fields.templateName.slice(0, 200) } : {}),
    }).where(and(eq(jobs.companyId, companyId), eq(jobs.id, jobId))).returning();
    return updated;
  });
}

/** Ticks or unticks a checklist step, recording who did it. */
export function setChecklistStep(companyId: number, jobId: string, stepId: number, done: boolean, actor: JobActor) {
  return db.transaction(async (tx) => {
    const job = await lockJob(tx, companyId, jobId);
    if (job.status === "Completed") throw new JobError("This job is completed. Reopen it to change the checklist.", 409);
    const steps = ((job.checklist ?? []) as ChecklistStep[]).map((s) => ({ ...s }));
    const step = steps.find((s) => s.id === stepId);
    if (!step) throw new JobError("Checklist step not found", 404);
    if (!done && step.done && step.doneBy !== actor.name && !isLead(actor.role)) {
      throw new JobError(`Ticked by ${step.doneBy}. Only they or a Lead can untick it.`, 403);
    }
    step.done = done;
    step.doneBy = done ? actor.name : null;
    step.doneAt = done ? new Date().toISOString() : null;
    const [updated] = await tx.update(jobs).set({ checklist: steps })
      .where(and(eq(jobs.companyId, companyId), eq(jobs.id, jobId))).returning();
    return updated;
  });
}

/** Signs (or clears) one of the job's required sign-offs as the signed-in person. */
export function setSignOff(companyId: number, jobId: string, role: string, signed: boolean, actor: JobActor) {
  return db.transaction(async (tx) => {
    const job = await lockJob(tx, companyId, jobId);
    if (job.status === "Completed") throw new JobError("This job is completed. Reopen it to change sign-offs.", 409);
    const signs = ((job.signOffs ?? []) as JobSignOff[]).map((s) => ({ ...s }));
    const entry = signs.find((s) => s.role === role);
    if (!entry) throw new JobError(`This job doesn't need a ${role} sign-off`, 404);
    if (signed) {
      const steps = (job.checklist ?? []) as ChecklistStep[];
      const open = steps.filter((s) => s.required && !s.done).length;
      if (open) throw new JobError(`Tick off the ${open} required checklist step${open === 1 ? "" : "s"} before signing off.`, 409);
      entry.signedBy = actor.name;
      entry.signedAt = new Date().toISOString();
    } else {
      if (entry.signedBy && entry.signedBy !== actor.name && !isLead(actor.role)) {
        throw new JobError(`Signed by ${entry.signedBy}. Only they or a Lead can clear it.`, 403);
      }
      entry.signedBy = null;
      entry.signedAt = null;
    }
    const [updated] = await tx.update(jobs).set({ signOffs: signs })
      .where(and(eq(jobs.companyId, companyId), eq(jobs.id, jobId))).returning();
    return updated;
  });
}
