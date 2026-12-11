/**
 * Planned maintenance (PPM): recurring PM schedules per asset. A schedule names the asset,
 * a PM template and a frequency; the scheduler raises the PM job `leadDays` before it's due
 * (one open job per schedule at a time) and works out the next due date:
 *  - fixed: next due = previous due + frequency (keeps to the calendar)
 *  - floating: next due = completion date + frequency (keeps the gap between services)
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { db } from "../db";
import { assets, jobs, locations, pmSchedules, templates, users, type PmScheduleInput } from "@shared/schema";
import { nextNumber } from "../numbering";
import { onJobCreated } from "../notify";
import { templateFields } from "./checklist";
import { JobError, type JobActor } from "./records";

export const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

/** Adds a frequency to a UK date. Months/years keep the day where possible (31 Jan + 1 month = 28/29 Feb). */
export function addFrequency(ymd: string, value: number, unit: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (unit === "days" || unit === "weeks") {
    const dt = new Date(Date.UTC(y, m - 1, d + value * (unit === "weeks" ? 7 : 1)));
    return dt.toISOString().slice(0, 10);
  }
  const months = unit === "years" ? value * 12 : value;
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}
const addDays = (ymd: string, n: number) => addFrequency(ymd, n, "days");

export function frequencyLabel(value: number, unit: string) {
  if (value === 1) return { days: "Daily", weeks: "Weekly", months: "Monthly", years: "Yearly" }[unit] ?? `Every ${unit}`;
  if (unit === "months" && value === 3) return "Quarterly";
  if (unit === "months" && value === 6) return "6-monthly";
  return `Every ${value} ${unit}`;
}

/** Checks the asset and that the template is a PM template that suits the asset's category. */
async function validate(q: typeof db | any, companyId: number, input: PmScheduleInput) {
  const [asset] = await q.select({ id: assets.id }).from(assets).where(and(eq(assets.companyId, companyId), eq(assets.id, input.assetId)));
  if (!asset) throw new JobError(`Asset ${input.assetId} not found`);
  await templateFields(q, companyId, input.templateId, "Planned", input.assetId);
  if (input.assigneeId) {
    const [u] = await q.select({ id: users.id }).from(users).where(and(eq(users.companyId, companyId), eq(users.id, input.assigneeId)));
    if (!u) throw new JobError("That engineer isn't in your team");
  }
}

export async function listPmSchedules(companyId: number) {
  const rows = await db.select({
    s: pmSchedules, assetName: assets.name, category: assets.category, subCategory: assets.subCategory,
    locationName: locations.name, templateName: templates.name, assigneeName: users.name,
  }).from(pmSchedules)
    .leftJoin(assets, and(eq(assets.companyId, pmSchedules.companyId), eq(assets.id, pmSchedules.assetId)))
    .leftJoin(locations, and(eq(locations.companyId, assets.companyId), eq(locations.id, assets.locationId)))
    .leftJoin(templates, and(eq(templates.companyId, pmSchedules.companyId), eq(templates.id, pmSchedules.templateId)))
    .leftJoin(users, and(eq(users.companyId, pmSchedules.companyId), eq(users.id, pmSchedules.assigneeId)))
    .where(eq(pmSchedules.companyId, companyId))
    .orderBy(asc(pmSchedules.nextDue));
  // The open job each schedule has raised (if any).
  const ids = rows.map((r) => r.s.id);
  const open = ids.length === 0 ? [] : await db.select({ scheduleId: jobs.pmScheduleId, id: jobs.id, status: jobs.status, dueDate: jobs.dueDate })
    .from(jobs).where(and(eq(jobs.companyId, companyId), inArray(jobs.pmScheduleId, ids), ne(jobs.status, "Completed")));
  const openBy = new Map(open.map((j) => [j.scheduleId, j]));
  const today = ukToday();
  return rows.map((r) => {
    const due = String(r.s.nextDue);
    const openJob = openBy.get(r.s.id) ?? null;
    return {
      ...r.s, nextDue: due, assetName: r.assetName, category: r.category, subCategory: r.subCategory, locationName: r.locationName,
      templateName: r.templateName, assigneeName: r.assigneeName,
      frequency: frequencyLabel(r.s.frequencyValue, r.s.frequencyUnit),
      openJob,
      state: !r.s.active ? "Paused" : openJob ? (openJob.dueDate && String(openJob.dueDate).slice(0, 10) < today ? "Overdue" : "Job raised")
        : due < today ? "Overdue" : addDays(today, r.s.leadDays) >= due ? "Due soon" : "Scheduled",
    };
  });
}

export async function createPmSchedule(companyId: number, input: PmScheduleInput, actor: JobActor) {
  await validate(db, companyId, input);
  const [row] = await db.insert(pmSchedules).values({
    companyId, ...input, assigneeId: input.assigneeId ?? null, notes: input.notes ?? null, createdBy: actor.name,
  }).returning();
  // Raise straight away if it's already within its lead time.
  await raiseDue(companyId, row.id);
  return row;
}

export async function updatePmSchedule(companyId: number, id: number, input: PmScheduleInput) {
  await validate(db, companyId, input);
  const [row] = await db.update(pmSchedules).set({ ...input, assigneeId: input.assigneeId ?? null, notes: input.notes ?? null })
    .where(and(eq(pmSchedules.companyId, companyId), eq(pmSchedules.id, id))).returning();
  if (!row) throw new JobError("PM schedule not found", 404);
  await raiseDue(companyId, id);
  return row;
}

export async function deletePmSchedule(companyId: number, id: number) {
  const [row] = await db.delete(pmSchedules).where(and(eq(pmSchedules.companyId, companyId), eq(pmSchedules.id, id))).returning();
  if (!row) throw new JobError("PM schedule not found", 404);
  // Jobs it raised stay, just no longer linked to a schedule.
  await db.update(jobs).set({ pmScheduleId: null }).where(and(eq(jobs.companyId, companyId), eq(jobs.pmScheduleId, id)));
}

/**
 * Raises PM jobs for schedules that are within their lead time and have no open job.
 * `onlyId` limits it to one schedule; `force` raises that one now even if it isn't due yet.
 */
export async function raiseDue(companyId: number | null, onlyId?: number, force = false) {
  const today = ukToday();
  const where = [eq(pmSchedules.active, true)];
  if (companyId !== null) where.push(eq(pmSchedules.companyId, companyId));
  if (onlyId) where.push(eq(pmSchedules.id, onlyId));
  const due = await db.select().from(pmSchedules).where(and(...where));
  const raised: string[] = [];
  for (const s of due) {
    const nextDue = String(s.nextDue);
    if (!force && addDays(today, s.leadDays) < nextDue) continue;
    try {
      const job = await db.transaction(async (tx) => {
        // Lock the schedule so two ticks never raise the same PM twice.
        const [locked] = await tx.select().from(pmSchedules).where(eq(pmSchedules.id, s.id)).for("update");
        if (!locked || !locked.active) return null;
        const [open] = await tx.select({ id: jobs.id }).from(jobs)
          .where(and(eq(jobs.companyId, s.companyId), eq(jobs.pmScheduleId, s.id), ne(jobs.status, "Completed"))).limit(1);
        if (open) return null;
        const tpl = await templateFields(tx, s.companyId, s.templateId, "Planned", s.assetId);
        const id = await nextNumber(tx, "jobs", "JOB", s.companyId);
        const due = String(locked.nextDue);
        const [created] = await tx.insert(jobs).values({
          companyId: s.companyId, id, title: tpl.templateName.slice(0, 200), type: "Planned", status: "Open", priority: locked.priority,
          assetId: s.assetId, assigneeId: locked.assigneeId, dueDate: due,
          description: [tpl.description, locked.notes].filter(Boolean).join("\n\n") || null,
          templateId: tpl.templateId, templateName: tpl.templateName, checklist: tpl.checklist, signOffs: tpl.signOffs,
          pmScheduleId: s.id,
        }).returning();
        await tx.update(pmSchedules).set({
          lastJobId: id, lastRaisedAt: new Date(),
          // Fixed schedules move on now; floating ones move on when the job is completed.
          ...(locked.mode === "fixed" ? { nextDue: addFrequency(due, locked.frequencyValue, locked.frequencyUnit) } : {}),
        }).where(eq(pmSchedules.id, s.id));
        return created;
      });
      if (job) {
        raised.push(job.id);
        onJobCreated(s.companyId, job, null);
      }
    } catch (err) {
      console.error(`[ppm] schedule ${s.id}:`, err instanceof Error ? err.message : err);
      if (onlyId && force) throw err;
    }
  }
  return raised;
}

/** When a PM job is completed: record it, and for floating schedules set the next due date from today. */
export async function onPmJobCompleted(companyId: number, job: { pmScheduleId: number | null; completedAt?: Date | null }) {
  if (!job.pmScheduleId) return;
  const [s] = await db.select().from(pmSchedules).where(and(eq(pmSchedules.companyId, companyId), eq(pmSchedules.id, job.pmScheduleId)));
  if (!s) return;
  const done = job.completedAt ?? new Date();
  const doneDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(done);
  await db.update(pmSchedules).set({
    lastCompletedAt: done,
    ...(s.mode === "floating" ? { nextDue: addFrequency(doneDay, s.frequencyValue, s.frequencyUnit) } : {}),
  }).where(eq(pmSchedules.id, s.id));
}

let started = false;
/** Checks hourly for PMs to raise (all companies). */
export function startPpmScheduler() {
  if (started || process.env.NOTIFY_SCHEDULER === "off") return;
  started = true;
  const run = () => raiseDue(null).then((ids) => { if (ids.length) console.log(`[ppm] raised ${ids.join(", ")}`); })
    .catch((err) => console.error("[ppm] scheduler:", err instanceof Error ? err.message : err));
  setTimeout(run, 60_000);
  setInterval(run, 60 * 60_000).unref();
}

/** Upcoming PM dates for the next `days` (for the forecast view). */
export async function pmForecast(companyId: number, days = 90) {
  const today = ukToday();
  const until = addDays(today, days);
  const list = await listPmSchedules(companyId);
  const out: { scheduleId: number; assetId: string; assetName: string | null; templateName: string | null; locationName: string | null; due: string; assigneeName: string | null; jobId: string | null }[] = [];
  for (const s of list.filter((x) => x.active)) {
    if (s.openJob) out.push({ scheduleId: s.id, assetId: s.assetId, assetName: s.assetName, templateName: s.templateName, locationName: s.locationName, due: String(s.openJob.dueDate ?? s.nextDue).slice(0, 10), assigneeName: s.assigneeName, jobId: s.openJob.id });
    let d = s.nextDue;
    // Floating schedules only know their next date; fixed ones repeat on the calendar.
    for (let i = 0; i < 60 && d <= until; i++) {
      if (!(s.openJob && s.mode === "floating")) out.push({ scheduleId: s.id, assetId: s.assetId, assetName: s.assetName, templateName: s.templateName, locationName: s.locationName, due: d, assigneeName: s.assigneeName, jobId: null });
      if (s.mode === "floating") break;
      d = addFrequency(d, s.frequencyValue, s.frequencyUnit);
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

