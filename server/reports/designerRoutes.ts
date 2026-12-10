/** Report Designer routes: field metadata, running, AI questions and saved reports. */
import type { Express, Request, Response } from "express";
import { and, desc, eq, or } from "drizzle-orm";
import { db } from "../db";
import { isAdmin, isPrivileged, companyOf } from "../auth";
import { savedReports } from "@shared/schema";
import { REPORT_SOURCES, reportAskSchema, savedReportInputSchema } from "@shared/reportDesigner";
import { runReport, knownValues, cleanSpec } from "./designer";
import { askForReport, aiEnabled, AiReportError } from "./designerAi";

/** Report Designers (the tick-box on the Team page) and Admins may design reports. */
export const canDesign = (user: Express.User | undefined) => !!user && (user.reportDesigner === true || isAdmin(user));
const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

function mustDesign(req: Request, res: Response) {
  if (canDesign(req.user)) return true;
  res.status(403).json({ message: "Only Report Designers can build reports. An Admin can turn this on for you on the Team page." });
  return false;
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof AiReportError) return res.status(err.status).json({ message: err.message });
    if (err && typeof err === "object" && "issues" in err) return res.status(400).json({ message: "That report isn't valid. Check its fields and filters." });
    console.error("[report-designer]", err);
    res.status(500).json({ message: "The report couldn't be run." });
  }
};

/** Saved reports this person can see: shared ones, and their own. */
const visible = (req: Request) => and(
  eq(savedReports.companyId, companyOf(req)),
  or(eq(savedReports.shared, true), eq(savedReports.createdById, req.user!.id)),
);

export function registerReportDesignerRoutes(app: Express) {
  app.get("/api/report-designer/meta", wrap(async (req, res) => {
    const showCost = isPrivileged(req.user);
    const sources = Object.fromEntries(Object.entries(REPORT_SOURCES).map(([k, s]) => [k, {
      ...s,
      fields: (s.fields as { type: string }[]).filter((f) => showCost || f.type !== "money"),
      defaultColumns: s.defaultColumns.filter((c) => (s.fields as { key: string; type: string }[]).some((f) => f.key === c && (showCost || f.type !== "money"))),
    }]));
    res.json({
      canDesign: canDesign(req.user), aiEnabled: aiEnabled(), showCost, canSchedule: isPrivileged(req.user),
      sources, values: canDesign(req.user) ? await knownValues(companyOf(req)) : null,
    });
  }));

  app.post("/api/report-designer/run", wrap(async (req, res) => {
    if (!mustDesign(req, res)) return;
    res.json(await runReport(companyOf(req), req.body?.spec, { showCost: isPrivileged(req.user) }));
  }));

  app.post("/api/report-designer/ask", wrap(async (req, res) => {
    if (!mustDesign(req, res)) return;
    const parsed = reportAskSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Ask a question" });
    const showCost = isPrivileged(req.user);
    const { spec, explanation } = await askForReport(companyOf(req), parsed.data.question, parsed.data.current, showCost, ukToday());
    const result = await runReport(companyOf(req), spec, { showCost });
    res.json({ ...result, explanation });
  }));

  // ----- saved reports
  app.get("/api/saved-reports", wrap(async (req, res) => {
    res.json(await db.select().from(savedReports).where(visible(req)).orderBy(desc(savedReports.updatedAt)));
  }));

  app.get("/api/saved-reports/:id/run", wrap(async (req, res) => {
    const id = Number(req.params.id);
    const [saved] = await db.select().from(savedReports).where(and(visible(req), eq(savedReports.id, id)));
    if (!saved) return res.status(404).json({ message: "Report not found" });
    const result = await runReport(companyOf(req), saved.spec, { showCost: isPrivileged(req.user) });
    res.json({ ...result, title: saved.name, saved });
  }));

  app.post("/api/saved-reports", wrap(async (req, res) => {
    if (!mustDesign(req, res)) return;
    const parsed = savedReportInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid report" });
    const spec = cleanSpec(parsed.data.spec, isPrivileged(req.user));
    const [saved] = await db.insert(savedReports).values({
      companyId: companyOf(req), name: parsed.data.name, description: parsed.data.description ?? null,
      shared: parsed.data.shared, spec, createdById: req.user!.id, createdByName: req.user!.name,
    }).returning();
    res.status(201).json(saved);
  }));

  app.put("/api/saved-reports/:id", wrap(async (req, res) => {
    if (!mustDesign(req, res)) return;
    const id = Number(req.params.id);
    const [existing] = await db.select().from(savedReports).where(and(visible(req), eq(savedReports.id, id)));
    if (!existing) return res.status(404).json({ message: "Report not found" });
    if (existing.createdById !== req.user!.id && !isAdmin(req.user)) {
      return res.status(403).json({ message: `Only ${existing.createdByName ?? "its designer"} or an Admin can change this report. Save it as a new report instead.` });
    }
    const parsed = savedReportInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid report" });
    const [saved] = await db.update(savedReports).set({
      name: parsed.data.name, description: parsed.data.description ?? null, shared: parsed.data.shared,
      spec: cleanSpec(parsed.data.spec, isPrivileged(req.user)), updatedAt: new Date(),
    }).where(and(eq(savedReports.companyId, companyOf(req)), eq(savedReports.id, id))).returning();
    res.json(saved);
  }));

  app.delete("/api/saved-reports/:id", wrap(async (req, res) => {
    if (!mustDesign(req, res)) return;
    const id = Number(req.params.id);
    const [existing] = await db.select().from(savedReports).where(and(visible(req), eq(savedReports.id, id)));
    if (!existing) return res.status(404).json({ message: "Report not found" });
    if (existing.createdById !== req.user!.id && !isAdmin(req.user)) {
      return res.status(403).json({ message: `Only ${existing.createdByName ?? "its designer"} or an Admin can delete this report.` });
    }
    await db.delete(savedReports).where(and(eq(savedReports.companyId, companyOf(req)), eq(savedReports.id, id)));
    res.status(204).end();
  }));
}
