import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { type Server } from "http";
import { z } from "zod";
import { fromZodError } from "zod-validation-error";
import { storage } from "./storage";
import { submitRequest, convertRequest, rejectRequest, RequestError } from "./requests";
import { templateFields, completionProblem, setJobTemplate, setChecklistStep, setSignOff, categoryProblem, assetCategoryOf } from "./jobs/checklist";
import { nextNumber } from "./numbering";
import { calendarItems } from "./calendar";
import { getJobDetail, addLabour, deleteLabour, addNote, createFollowUpJob, JobError } from "./jobs/records";
import { getShifts, savePattern, deletePattern, addAbsence, deleteAbsence, ShiftError } from "./people/shifts";
import { engineeringKpis } from "./kpi/kpis";
import { scheduleAreaAudit, scheduleAuditSchema, AuditError } from "./audits";
import {
  onJobCreated, onJobAssigned, onJobCompleted, liveNotifications, listNotifications, unreadCount, markRead, resolvePrefs, getVapid, sendTestPush, sendStockSummary,
  stockSummary, startNotificationScheduler, onSupplierAdded,
} from "./notify";
import { myDay, openJobsBoard, getTimer, startTimer, pauseTimer, stopTimer, timerStopSchema, lookupCode, commonPartsForAsset } from "./mobile";
import { templates as templatesTable, jobs as jobsTable, assetAudits as assetAuditsTable, users as usersTable, pushSubscriptions as pushSubscriptionsTable, pushSubscribeSchema, notifyPrefsSchema, reportSchedules as reportSchedulesTable, reportScheduleInputSchema, savedReports as savedReportsTable, customReportParamsSchema, pmScheduleInputSchema, TRIAGE_ROLES, partStockInputSchema } from "@shared/schema";
import { sendScheduledReport, startReportScheduler } from "./reports/scheduled";
import { listPmSchedules, createPmSchedule, updatePmSchedule, deletePmSchedule, raiseDue, onPmJobCompleted, startPpmScheduler, pmForecast } from "./jobs/ppm";
import { registerBrandingRoutes } from "./branding";
import { registerDocumentRoutes, removeOrphanDocuments } from "./documents";
import { assetReport, assetReportScopeSchema } from "./reports/assetReport";
import { registerReportDesignerRoutes } from "./reports/designerRoutes";
import { recordMovementNow, recordStockTake, StockError, ukToday } from "./stock/ledger";
import { listPartStock, setPartRoom, removePartRoom, RoomError } from "./stock/rooms";
import { cycleList } from "./stock/cycle";
import { menuCounts, markSeen, MENU_SECTIONS, type MenuSection } from "./menuCounts";
import { reminders, acknowledge, REMINDER_KINDS, type ReminderKind } from "./reminders";
import {
  PoError, listPos, getPo, createPo, updateDraft, runAction, receiveGoods, addInvoice, deleteInvoice, listInvoices,
  reorderSuggestions, createFromReorder, onOrderByPart, onOrderByPartRoom, addLines,
} from "./purchasing/po";
import { quoteRate } from "./purchasing/rates";
import { db } from "./db";
import { CURRENCIES, HOME_CURRENCY, NOTIFY_KINDS } from "@shared/constants";
import { and, eq } from "drizzle-orm";
import { previewImport, commitImport, ImportInvalidError } from "./import/commit";
import { ImportFileError } from "./import/parse";
import { buildWorkbook, XLSX_MIME } from "./import/template";
import { exampleRows } from "./import/example";
import { MAX_FILE_BYTES } from "./import/spec";
import { isPrivileged, requirePrivileged, requirePlatformAdmin, requireAdmin, companyOf, canProcure } from "./auth";
import {
  insertUserSchema, updateUserSchema,
  insertSiteSchema, updateSiteSchema,
  insertLocationSchema, updateLocationSchema,
  insertStoreRoomSchema, updateStoreRoomSchema,
  insertBinSchema, updateBinSchema,
  insertAssetSchema, updateAssetSchema, assetPartsInputSchema,
  insertInventorySchema, updateInventorySchema,
  insertSupplierSchema, updateSupplierSchema,
  insertJobSchema, updateJobSchema, jobTemplateSchema, checklistStepSchema, signOffSchema,
  insertTemplateSchema, updateTemplateSchema,
  stockMovementSchema, stockTakeSchema,
  poDraftSchema, poActionSchema, goodsReceiptSchema, supplierInvoiceSchema, reorderCreateSchema,
  requestSubmitSchema, requestConvertSchema, requestRejectSchema,
  labourEntrySchema, jobNoteSchema, followUpJobSchema, shiftPatternSchema, absenceSchema,
  insertPurchaseOrderSchema, updatePurchaseOrderSchema,
  insertAssetAuditSchema, updateAssetAuditSchema,
  insertMaintenanceRequestSchema, updateMaintenanceRequestSchema,
  createCompanySchema, updateCompanySchema, updateAccessRequestSchema, PLATFORM_ADMIN_ROLE,
} from "@shared/schema";

/**
 * Validates the request body against an allow-list schema. Unknown keys are stripped,
 * so callers can only write the columns the schema declares. Returns undefined (after
 * sending a 400) when the body is invalid.
 */
function parseBody<S extends z.ZodTypeAny>(schema: S, req: Request, res: Response): z.infer<S> | undefined {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    res.status(400).json({ message: fromZodError(result.error as any).toString() });
    return undefined;
  }
  return result.data;
}

/** Like parseBody, but rejects updates that contain no recognised fields. */
function parseUpdate<S extends z.ZodTypeAny>(schema: S, req: Request, res: Response): z.infer<S> | undefined {
  const data = parseBody(schema, req, res);
  if (data === undefined) return undefined;
  if (Object.keys(data as object).length === 0) {
    res.status(400).json({ message: "No updatable fields provided" });
    return undefined;
  }
  return data;
}

function parseUserId(req: Request, res: Response): number | undefined {
  const id = Number(String(req.params.id));
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ message: "Invalid id" });
    return undefined;
  }
  return id;
}

/**
 * Reads the request body as raw bytes for the Excel import only (the global JSON parser
 * keeps its small limit). Oversize uploads get a plain message instead of a generic 413.
 */
const rawXlsx = express.raw({ type: () => true, limit: MAX_FILE_BYTES });
function xlsxBody(req: Request, res: Response, next: NextFunction) {
  rawXlsx(req, res, (err?: any) => {
    if (!err) return next();
    const tooBig = err.status === 413 || err.type === "entity.too.large";
    res.status(tooBig ? 413 : 400).json({ message: tooBig ? "The file is larger than 5 MB." : "The upload couldn't be read." });
  });
}

function sendWorkbook(res: Response, buf: Buffer, filename: string) {
  res.setHeader("Content-Type", XLSX_MIME);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(buf);
}

/** Runs a preview or commit, turning file and validation problems into client errors. */
async function runImport(req: Request, res: Response, fn: typeof previewImport) {
  const body = req.body;
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return res.status(400).json({ message: "Choose an .xlsx file to upload." });
  }
  const companyId = companyOf(req);
  const importer = { id: req.user!.id, name: req.user!.name, role: req.user!.role, canApproveSuppliers: canProcure(req.user) };
  try {
    const result = await fn(body, companyId, importer);
    if (fn === commitImport) {
      const counts = result.summary.map((s) => `${s.key}:+${s.new}/~${s.updated}`).join(" ");
      console.log(`[import] company=${companyId} user=${importer.id} ${counts} stock=${result.stockAdjustments}`);
    }
    res.json(result);
  } catch (err) {
    if (err instanceof ImportFileError) return res.status(400).json({ message: err.message });
    if (err instanceof ImportInvalidError) return res.status(422).json(err.result);
    throw err;
  }
}

// Purchase-order decisions that only Managers/Admins may make.

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // All routes below are mounted after the authentication middleware in setupAuth,
  // so every request here already has an authenticated req.user. Every storage call
  // is scoped to companyOf(req), the signed-in user's company from the session;
  // a company id is never taken from the request.

  // ===== USERS =====
  app.get("/api/users", async (req, res) => {
    const data = await storage.getUsers(companyOf(req));
    // Hourly rates are pay information: only Managers/Admins see them.
    res.json(isPrivileged(req.user) ? data : data.map(({ hourlyRate: _rate, ...u }) => u));
  });
  // People management is Admin-only: adding users, changing roles, passwords and PO limits.
  app.post("/api/users", requireAdmin, async (req, res) => {
    const data = parseBody(insertUserSchema, req, res);
    if (!data) return;
    const user = await storage.createUser(companyOf(req), data);
    res.status(201).json(user);
  });
  app.patch("/api/users/:id", requireAdmin, async (req, res) => {
    const id = parseUserId(req, res);
    if (id === undefined) return;
    const data = parseUpdate(updateUserSchema, req, res);
    if (!data) return;
    const existing = (await storage.getUsers(companyOf(req))).find((u) => u.id === id);
    if (!existing) return res.status(404).json({ message: "User not found" });
    if (existing.role === PLATFORM_ADMIN_ROLE && data.role !== undefined) {
      return res.status(400).json({ message: "The platform admin's role cannot be changed here" });
    }
    // Stops an Admin locking themselves out by demoting their own account.
    if (id === req.user!.id && data.role !== undefined && data.role !== existing.role) {
      return res.status(400).json({ message: "You can't change your own role. Ask another Admin." });
    }
    const user = await storage.updateUser(companyOf(req), id, data);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json(user);
  });

  // ===== SITES =====
  app.get("/api/sites", async (req, res) => {
    const data = await storage.getSites(companyOf(req));
    res.json(data);
  });
  app.post("/api/sites", async (req, res) => {
    const data = parseBody(insertSiteSchema, req, res);
    if (!data) return;
    const site = await storage.createSite(companyOf(req), data);
    res.status(201).json(site);
  });
  app.patch("/api/sites/:id", async (req, res) => {
    const data = parseUpdate(updateSiteSchema, req, res);
    if (!data) return;
    const site = await storage.updateSite(companyOf(req), String(req.params.id), data);
    if (!site) return res.status(404).json({ message: "Site not found" });
    res.json(site);
  });
  app.delete("/api/sites/:id", requirePrivileged, async (req, res) => {
    await storage.deleteSite(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== LOCATIONS =====
  app.get("/api/locations", async (req, res) => {
    const data = await storage.getLocations(companyOf(req));
    res.json(data);
  });
  app.post("/api/locations", async (req, res) => {
    const data = parseBody(insertLocationSchema, req, res);
    if (!data) return;
    const loc = await storage.createLocation(companyOf(req), data);
    res.status(201).json(loc);
  });
  app.patch("/api/locations/:id", async (req, res) => {
    const data = parseUpdate(updateLocationSchema, req, res);
    if (!data) return;
    const loc = await storage.updateLocation(companyOf(req), String(req.params.id), data);
    if (!loc) return res.status(404).json({ message: "Location not found" });
    res.json(loc);
  });
  app.delete("/api/locations/:id", requirePrivileged, async (req, res) => {
    await storage.deleteLocation(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== STORE ROOMS & BINS =====
  app.get("/api/store-rooms", async (req, res) => {
    res.json(await storage.getStoreRooms(companyOf(req)));
  });
  app.post("/api/store-rooms", async (req, res) => {
    const data = parseBody(insertStoreRoomSchema, req, res);
    if (!data) return;
    res.status(201).json(await storage.createStoreRoom(companyOf(req), data));
  });
  app.patch("/api/store-rooms/:id", async (req, res) => {
    const data = parseUpdate(updateStoreRoomSchema, req, res);
    if (!data) return;
    const room = await storage.updateStoreRoom(companyOf(req), String(req.params.id), data);
    if (!room) return res.status(404).json({ message: "Store room not found" });
    res.json(room);
  });
  app.delete("/api/store-rooms/:id", requirePrivileged, async (req, res) => {
    const companyId = companyOf(req);
    const id = String(req.params.id);
    const held = (await listPartStock(companyId)).filter((r) => r.storeRoomId === id);
    const stocked = held.filter((r) => r.stock !== 0);
    if (stocked.length) {
      return res.status(409).json({ message: `${stocked.length} part${stocked.length === 1 ? " still has" : "s still have"} stock in this store room (e.g. ${stocked.slice(0, 3).map((r) => r.partId).join(", ")}). Move or adjust it to 0 first.` });
    }
    // Parts listed here with no stock just stop being kept in this room.
    for (const r of held) await removePartRoom(companyId, r.partId, id);
    await storage.deleteStoreRoom(companyId, id);
    res.status(204).end();
  });

  app.get("/api/bins", async (req, res) => {
    res.json(await storage.getBins(companyOf(req)));
  });
  app.post("/api/bins", async (req, res) => {
    const data = parseBody(insertBinSchema, req, res);
    if (!data) return;
    res.status(201).json(await storage.createBin(companyOf(req), data));
  });
  app.patch("/api/bins/:id", async (req, res) => {
    const data = parseUpdate(updateBinSchema, req, res);
    if (!data) return;
    const bin = await storage.updateBin(companyOf(req), String(req.params.id), data);
    if (!bin) return res.status(404).json({ message: "Bin not found" });
    res.json(bin);
  });
  app.delete("/api/bins/:id", requirePrivileged, async (req, res) => {
    await storage.deleteBin(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== EXCEL IMPORT (Managers/Admins; docs/data-import-plan.md section 3) =====
  // requirePrivileged runs before the body is read, so other users can't upload 5 MB.
  app.get("/api/import/template", requirePrivileged, async (_req, res) => {
    sendWorkbook(res, await buildWorkbook(), "CMMSHub-import-template.xlsx");
  });
  app.get("/api/import/example", requirePrivileged, async (req, res) => {
    sendWorkbook(res, await buildWorkbook(exampleRows(companyOf(req))), "CMMSHub-example-food-site.xlsx");
  });
  app.post("/api/import/preview", requirePrivileged, xlsxBody, (req, res) => runImport(req, res, previewImport));
  app.post("/api/import/commit", requirePrivileged, xlsxBody, (req, res) => runImport(req, res, commitImport));

  // ===== JOB RECORDS, SHIFTS AND KPIs (docs/asset-stock-jobs-plan.md 1.2) =====
  const actorOf = (req: Request) => ({ id: req.user!.id, name: req.user!.name, role: req.user!.role });
  const domainErrors = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof JobError || err instanceof ShiftError || err instanceof StockError || err instanceof AuditError) {
        return res.status(err.status).json({ message: err.message });
      }
      throw err;
    }
  };
  const intParam = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : NaN;
  };

  app.get("/api/jobs/:id/record", domainErrors(async (req, res) => {
    res.json(await getJobDetail(companyOf(req), String(req.params.id), actorOf(req)));
  }));
  // Anyone signed in books their own hours on any job, including planned work / PPMs.
  app.post("/api/jobs/:id/labour", domainErrors(async (req, res) => {
    const data = parseBody(labourEntrySchema, req, res);
    if (!data) return;
    res.status(201).json(await addLabour(companyOf(req), String(req.params.id), data, actorOf(req)));
  }));
  app.delete("/api/jobs/:id/labour/:labourId", domainErrors(async (req, res) => {
    const labourId = intParam(req.params.labourId);
    if (Number.isNaN(labourId)) return res.status(400).json({ message: "Invalid entry" });
    await deleteLabour(companyOf(req), String(req.params.id), labourId, actorOf(req));
    res.status(204).end();
  }));
  app.post("/api/jobs/:id/notes", domainErrors(async (req, res) => {
    const data = parseBody(jobNoteSchema, req, res);
    if (!data) return;
    res.status(201).json(await addNote(companyOf(req), String(req.params.id), data, actorOf(req)));
  }));
  app.post("/api/jobs/:id/notes/:noteId/follow-up-job", domainErrors(async (req, res) => {
    const noteId = intParam(req.params.noteId);
    if (Number.isNaN(noteId)) return res.status(400).json({ message: "Invalid note" });
    const data = parseBody(followUpJobSchema, req, res);
    if (!data) return;
    res.status(201).json(await createFollowUpJob(companyOf(req), String(req.params.id), noteId, data, actorOf(req)));
  }));

  // Shift hours and absences: Managers/Admins maintain them; anyone can see their own.
  app.get("/api/users/:id/shifts", domainErrors(async (req, res) => {
    const userId = intParam(req.params.id);
    if (Number.isNaN(userId)) return res.status(400).json({ message: "Invalid user" });
    res.json(await getShifts(companyOf(req), userId, actorOf(req)));
  }));
  app.put("/api/users/:id/shifts", domainErrors(async (req, res) => {
    const userId = intParam(req.params.id);
    if (Number.isNaN(userId)) return res.status(400).json({ message: "Invalid user" });
    const data = parseBody(shiftPatternSchema, req, res);
    if (!data) return;
    res.json(await savePattern(companyOf(req), userId, data, actorOf(req)));
  }));
  app.delete("/api/users/:id/shifts/:patternId", domainErrors(async (req, res) => {
    const userId = intParam(req.params.id), patternId = intParam(req.params.patternId);
    if (Number.isNaN(userId) || Number.isNaN(patternId)) return res.status(400).json({ message: "Invalid request" });
    await deletePattern(companyOf(req), userId, patternId, actorOf(req));
    res.status(204).end();
  }));
  app.post("/api/users/:id/absences", domainErrors(async (req, res) => {
    const userId = intParam(req.params.id);
    if (Number.isNaN(userId)) return res.status(400).json({ message: "Invalid user" });
    const data = parseBody(absenceSchema, req, res);
    if (!data) return;
    res.status(201).json(await addAbsence(companyOf(req), userId, data, actorOf(req)));
  }));
  app.delete("/api/users/:id/absences/:absenceId", domainErrors(async (req, res) => {
    const userId = intParam(req.params.id), absenceId = intParam(req.params.absenceId);
    if (Number.isNaN(userId) || Number.isNaN(absenceId)) return res.status(400).json({ message: "Invalid request" });
    await deleteAbsence(companyOf(req), userId, absenceId, actorOf(req));
    res.status(204).end();
  }));

  app.get("/api/reports/kpis", async (req, res) => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const from = String(req.query.from ?? ""), to = String(req.query.to ?? "");
    if (!iso.test(from) || !iso.test(to) || from > to) return res.status(400).json({ message: "Give from and to as YYYY-MM-DD" });
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 731) return res.status(400).json({ message: "The period can be at most 2 years" });
    res.json(await engineeringKpis(companyOf(req), from, to, req.user!.role));
  });

  // ===== CALENDAR: everything the signed-in person can action, by date =====
  app.get("/api/calendar", async (req, res) => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const from = String(req.query.from ?? "");
    const to = String(req.query.to ?? "");
    if (!iso.test(from) || !iso.test(to) || from > to) {
      return res.status(400).json({ message: "Give from and to as YYYY-MM-DD" });
    }
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 100) {
      return res.status(400).json({ message: "The calendar range can be at most 100 days" });
    }
    res.json(await calendarItems(companyOf(req), { id: req.user!.id, name: req.user!.name, role: req.user!.role }, from, to));
  });

  // ===== DASHBOARD =====
  app.get("/api/dashboard/summary", async (req, res) => {
    res.json(await storage.getDashboardSummary(companyOf(req)));
  });

  // ===== ASSET REPORT: breakdowns, parts replaced, predictions =====
  app.get("/api/reports/assets", async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const blank = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
    const parsed = assetReportScopeSchema.safeParse({
      siteId: blank(q.siteId), locationId: blank(q.locationId), category: blank(q.category),
      subCategory: blank(q.subCategory), assetId: blank(q.assetId),
      includeChildren: q.children !== "0",
      months: q.months ? Number(q.months) : undefined,
    });
    if (!parsed.success) return res.status(400).json({ message: "Invalid report filters" });
    res.json(await assetReport(companyOf(req), parsed.data, { showCost: isPrivileged(req.user) }));
  });

  // ===== SCHEDULED REPORT EMAILS (Managers/Admins, own company only) =====
  const MAX_SCHEDULES_PER_COMPANY = 10;
  app.get("/api/report-schedules", requirePrivileged, async (req, res) => {
    res.json(await db.select().from(reportSchedulesTable)
      .where(eq(reportSchedulesTable.companyId, companyOf(req)))
      .orderBy(reportSchedulesTable.createdAt));
  });
  app.post("/api/report-schedules", requirePrivileged, async (req, res) => {
    const data = parseBody(reportScheduleInputSchema, req, res);
    if (!data) return;
    const companyId = companyOf(req);
    const existing = await db.select({ id: reportSchedulesTable.id }).from(reportSchedulesTable)
      .where(eq(reportSchedulesTable.companyId, companyId));
    if (existing.length >= MAX_SCHEDULES_PER_COMPANY) {
      return res.status(400).json({ message: `A company can have up to ${MAX_SCHEDULES_PER_COMPANY} scheduled reports` });
    }
    if (data.reportType === "asset" && !data.params) {
      return res.status(400).json({ message: "Choose which assets the report covers" });
    }
    if (data.reportType === "custom") {
      const p = customReportParamsSchema.parse(data.params);
      const [saved] = await db.select({ id: savedReportsTable.id }).from(savedReportsTable)
        .where(and(eq(savedReportsTable.companyId, companyId), eq(savedReportsTable.id, p.savedReportId)));
      if (!saved) return res.status(400).json({ message: "That saved report no longer exists" });
    }
    const [created] = await db.insert(reportSchedulesTable).values({
      companyId,
      recipients: Array.from(new Set(data.recipients)),
      frequency: data.frequency,
      reportType: data.reportType,
      params: data.reportType === "asset" || data.reportType === "custom" ? (data.params as object) : null,
      sections: Array.from(new Set(data.sections)),
      createdById: req.user!.id,
      createdByName: req.user!.name,
    }).returning();
    res.status(201).json(created);
  });
  app.delete("/api/report-schedules/:id", requirePrivileged, async (req, res) => {
    const id = parseUserId(req, res);
    if (id === undefined) return;
    const deleted = await db.delete(reportSchedulesTable)
      .where(and(eq(reportSchedulesTable.companyId, companyOf(req)), eq(reportSchedulesTable.id, id)))
      .returning({ id: reportSchedulesTable.id });
    if (!deleted.length) return res.status(404).json({ message: "Scheduled report not found" });
    res.status(204).end();
  });
  // Sends the report straight away, so you can check what recipients will get.
  app.post("/api/report-schedules/:id/send", requirePrivileged, async (req, res) => {
    const id = parseUserId(req, res);
    if (id === undefined) return;
    const [schedule] = await db.select().from(reportSchedulesTable)
      .where(and(eq(reportSchedulesTable.companyId, companyOf(req)), eq(reportSchedulesTable.id, id)));
    if (!schedule) return res.status(404).json({ message: "Scheduled report not found" });
    const result = await sendScheduledReport(schedule);
    res.status(result.ok ? 200 : 502).json(result);
  });

  // ===== ASSETS =====
  app.get("/api/assets", async (req, res) => {
    const data = await storage.getAssets(companyOf(req));
    res.json(data);
  });
  app.get("/api/assets/:id", async (req, res) => {
    const asset = await storage.getAsset(companyOf(req), String(req.params.id));
    if (!asset) return res.status(404).json({ message: "Asset not found" });
    res.json(asset);
  });
  app.post("/api/assets", async (req, res) => {
    const data = parseBody(insertAssetSchema.extend({ partsUsed: assetPartsInputSchema.optional() }), req, res);
    if (!data) return;
    const { partsUsed, ...assetData } = data;
    const asset = await storage.createAsset(companyOf(req), assetData);
    if (partsUsed && partsUsed.length > 0) {
      await storage.setAssetParts(companyOf(req), asset.id, partsUsed);
    }
    res.status(201).json(asset);
  });
  app.patch("/api/assets/:id", async (req, res) => {
    const data = parseBody(updateAssetSchema.extend({ partsUsed: assetPartsInputSchema.optional() }), req, res);
    if (!data) return;
    const { partsUsed, ...assetData } = data;
    const asset = Object.keys(assetData).length > 0
      ? await storage.updateAsset(companyOf(req), String(req.params.id), assetData)
      : await storage.getAsset(companyOf(req), String(req.params.id));
    if (!asset) return res.status(404).json({ message: "Asset not found" });
    if (partsUsed !== undefined) {
      await storage.setAssetParts(companyOf(req), asset.id, partsUsed);
    }
    res.json(asset);
  });
  app.delete("/api/assets/:id", requirePrivileged, async (req, res) => {
    await storage.deleteAsset(companyOf(req), String(req.params.id));
    // The asset's document links went with it; delete files no other asset uses.
    await removeOrphanDocuments(companyOf(req));
    res.status(204).end();
  });
  registerDocumentRoutes(app);
  registerBrandingRoutes(app, companyOf);
  registerReportDesignerRoutes(app);
  app.get("/api/asset-parts", async (req, res) => {
    res.json(await storage.getAllAssetParts(companyOf(req)));
  });
  app.get("/api/assets/:id/parts", async (req, res) => {
    const parts = await storage.getAssetParts(companyOf(req), String(req.params.id));
    res.json(parts);
  });

  // ===== INVENTORY =====
  app.get("/api/inventory", async (req, res) => {
    const data = await storage.getInventory(companyOf(req));
    res.json(data);
  });
  app.get("/api/inventory/:id", async (req, res) => {
    const item = await storage.getInventoryItem(companyOf(req), String(req.params.id));
    if (!item) return res.status(404).json({ message: "Item not found" });
    res.json(item);
  });
  app.post("/api/inventory", async (req, res) => {
    const data = parseBody(insertInventorySchema, req, res);
    if (!data) return;
    const item = await storage.createInventoryItem(companyOf(req), data, { name: req.user!.name });
    res.status(201).json(item);
  });
  // ----- Menu counters (server/menuCounts.ts)
  app.get("/api/menu-counts", async (req, res) => {
    const counts: Record<string, number> = await menuCounts(companyOf(req), { id: req.user!.id, name: req.user!.name });
    // Approvers also see how many suppliers are waiting for them (stays until approved or rejected).
    if (canProcure(req.user)) counts["suppliers-pending"] = (await storage.getSuppliers(companyOf(req))).filter((s) => s.status === "Pending").length;
    // Overdue audits and cycle counts: shown until the person acknowledges them.
    const due = await reminders(companyOf(req), req.user!);
    for (const r of due) counts[`${r.kind}-overdue`] = r.unacknowledged > 0 ? r.total : 0;
    res.json(counts);
  });

  // ----- Overdue reminders (server/reminders.ts)
  app.get("/api/reminders", async (req, res) => {
    res.json(await reminders(companyOf(req), req.user!));
  });
  app.post("/api/reminders/:kind/ack", async (req, res) => {
    const kind = String(req.params.kind);
    if (!(REMINDER_KINDS as readonly string[]).includes(kind)) return res.status(404).json({ message: "Unknown reminder" });
    await acknowledge(companyOf(req), req.user!, kind as ReminderKind);
    res.status(204).end();
  });
  app.post("/api/menu-counts/seen", async (req, res) => {
    const section = String((req.body as { section?: unknown })?.section ?? "");
    if (!(MENU_SECTIONS as readonly string[]).includes(section)) return res.status(400).json({ message: "Unknown section" });
    await markSeen(companyOf(req), req.user!.id, section as MenuSection);
    res.status(204).end();
  });

  // ----- Inventory cycle check (server/stock/cycle.ts)
  app.get("/api/cycle-counts", async (req, res) => {
    res.json(await cycleList(companyOf(req)));
  });

  // ----- Stock per store room (server/stock/rooms.ts)
  app.get("/api/part-stock", async (req, res) => {
    res.json(await listPartStock(companyOf(req)));
  });
  app.put("/api/inventory/:id/rooms/:roomId", async (req, res) => {
    const data = parseBody(partStockInputSchema, req, res);
    if (!data) return;
    try {
      res.json(await setPartRoom(companyOf(req), String(req.params.id), String(req.params.roomId), data));
    } catch (err) {
      if (err instanceof RoomError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
  });
  app.delete("/api/inventory/:id/rooms/:roomId", async (req, res) => {
    try {
      await removePartRoom(companyOf(req), String(req.params.id), String(req.params.roomId));
      res.status(204).end();
    } catch (err) {
      if (err instanceof RoomError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
  });
  app.patch("/api/inventory/:id", async (req, res) => {
    const data = parseUpdate(updateInventorySchema, req, res);
    if (!data) return;
    const item = await storage.updateInventoryItem(companyOf(req), String(req.params.id), data);
    if (!item) return res.status(404).json({ message: "Item not found" });
    res.json(item);
  });
  app.delete("/api/inventory/:id", requirePrivileged, async (req, res) => {
    await storage.deleteInventoryItem(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== SUPPLIERS =====
  app.get("/api/suppliers", async (req, res) => {
    const data = await storage.getSuppliers(companyOf(req));
    res.json(data);
  });
  // Anyone can add a supplier; it stays Pending (unusable on POs) until a Procurement user or
  // an Admin approves it. A supplier added by someone who could approve it is approved straight away.
  app.post("/api/suppliers", async (req, res) => {
    const data = parseBody(insertSupplierSchema, req, res);
    if (!data) return;
    const self = canProcure(req.user);
    const supplier = await storage.createSupplier(companyOf(req), data, self
      ? { status: "Approved", createdBy: req.user!.name, approvedBy: req.user!.name, approvedAt: new Date() }
      : { status: "Pending", createdBy: req.user!.name });
    if (!self) void onSupplierAdded(companyOf(req), supplier, req.user!.id);
    res.status(201).json(supplier);
  });
  app.patch("/api/suppliers/:id", async (req, res) => {
    const data = parseUpdate(updateSupplierSchema, req, res);
    if (!data) return;
    const id = String(req.params.id);
    const before = (await storage.getSuppliers(companyOf(req))).find((s) => s.id === id);
    if (!before) return res.status(404).json({ message: "Supplier not found" });
    // Only approvers may change an approved supplier's name or currency (what goes on the PO).
    const sensitive = (data.name !== undefined && data.name !== before.name) || (data.currency !== undefined && data.currency !== before.currency);
    if (before.status === "Approved" && sensitive && !canProcure(req.user)) {
      return res.status(403).json({ message: "Only a Procurement user can change an approved supplier's name or currency" });
    }
    let supplier = await storage.updateSupplier(companyOf(req), id, data);
    if (!supplier) return res.status(404).json({ message: "Supplier not found" });
    // Editing a rejected supplier sends it back for approval.
    if (supplier.status === "Rejected") {
      supplier = (await storage.setSupplierStatus(companyOf(req), id, { status: "Pending", rejectionReason: null })) ?? supplier;
      void onSupplierAdded(companyOf(req), supplier, req.user!.id);
    }
    res.json(supplier);
  });
  app.post("/api/suppliers/:id/:action", async (req, res) => {
    if (req.params.action !== "approve" && req.params.action !== "reject") return res.status(404).json({ message: "Not found" });
    if (!canProcure(req.user)) return res.status(403).json({ message: "Only a Procurement user or an Admin can approve suppliers" });
    const approve = req.params.action === "approve";
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    if (!approve && !reason) return res.status(400).json({ message: "Give a reason for rejecting the supplier" });
    const supplier = await storage.setSupplierStatus(companyOf(req), String(req.params.id), approve
      ? { status: "Approved", approvedBy: req.user!.name, approvedAt: new Date(), rejectionReason: null }
      : { status: "Rejected", approvedBy: req.user!.name, approvedAt: new Date(), rejectionReason: reason });
    if (!supplier) return res.status(404).json({ message: "Supplier not found" });
    res.json(supplier);
  });
  app.delete("/api/suppliers/:id", requirePrivileged, async (req, res) => {
    await storage.deleteSupplier(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== JOBS =====
  app.get("/api/jobs", async (req, res) => {
    const data = await storage.getJobs(companyOf(req));
    res.json(data);
  });
  app.get("/api/jobs/:id", async (req, res) => {
    const job = await storage.getJob(companyOf(req), String(req.params.id));
    if (!job) return res.status(404).json({ message: "Job not found" });
    res.json(job);
  });
  app.post("/api/jobs", async (req, res) => {
    // The server numbers new jobs (JOB-00001...) unless an ID is given (e.g. by an import).
    const data = parseBody(insertJobSchema.extend({ id: z.string().trim().min(1).max(50).optional() }), req, res);
    if (!data) return;
    const companyId = companyOf(req);
    // Numbering and insert in one transaction, so simultaneous jobs never get the same number.
    let job: typeof jobsTable.$inferSelect;
    try {
      job = await db.transaction(async (tx) => {
        // A template must match the job type (PM template for PM jobs, and so on).
        const tpl = data.templateId ? await templateFields(tx, companyId, data.templateId, data.type ?? "Breakdown", data.assetId) : null;
        const id = data.id ?? await nextNumber(tx, "jobs", "JOB", companyId);
        const [created] = await tx.insert(jobsTable).values({
          ...data, id, companyId,
          ...(tpl ? { templateId: tpl.templateId, templateName: tpl.templateName, checklist: tpl.checklist, signOffs: tpl.signOffs, description: data.description || tpl.description } : { templateId: null }),
          // PM jobs are named after their template.
          ...(tpl && (data.type ?? "Breakdown") === "Planned" ? { title: tpl.templateName.slice(0, 200) } : {}),
          status: tpl && (tpl.checklist.some((s) => s.required) || tpl.signOffs.length) && data.status === "Completed" ? "Open" : data.status,
          completedAt: data.status === "Completed" && !(tpl && (tpl.checklist.some((s) => s.required) || tpl.signOffs.length)) ? new Date() : null,
        }).returning();
        return created;
      });
    } catch (err) {
      if (err instanceof JobError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
    onJobCreated(companyId, job, req.user?.id);
    res.status(201).json(job);
  });
  app.put("/api/jobs/:id/template", domainErrors(async (req, res) => {
    const data = parseBody(jobTemplateSchema, req, res);
    if (!data) return;
    res.json(await setJobTemplate(companyOf(req), String(req.params.id), data.templateId, actorOf(req)));
  }));
  app.post("/api/jobs/:id/checklist/:stepId", domainErrors(async (req, res) => {
    const data = parseBody(checklistStepSchema, req, res);
    if (!data) return;
    const stepId = Number(req.params.stepId);
    if (!Number.isInteger(stepId)) return res.status(400).json({ message: "Invalid step" });
    res.json(await setChecklistStep(companyOf(req), String(req.params.id), stepId, data.done, actorOf(req)));
  }));
  app.post("/api/jobs/:id/sign-offs", domainErrors(async (req, res) => {
    const data = parseBody(signOffSchema, req, res);
    if (!data) return;
    res.json(await setSignOff(companyOf(req), String(req.params.id), data.role, data.signed, actorOf(req)));
  }));
  app.patch("/api/jobs/:id", async (req, res) => {
    const data = parseUpdate(updateJobSchema, req, res);
    if (!data) return;
    const companyId = companyOf(req);
    const needBefore = data.assigneeId !== undefined || data.status === "Completed" || data.type !== undefined || data.assetId !== undefined;
    const before = needBefore ? await storage.getJob(companyId, String(req.params.id)) : undefined;
    if (before && data.status === "Completed" && before.status !== "Completed") {
      const problem = completionProblem(before);
      if (problem) return res.status(409).json({ message: problem });
    }
    if (before && data.type && data.type !== before.type && before.templateId) {
      return res.status(409).json({ message: `This job uses the ${before.templateName ?? before.templateId} template. Remove or change the template before changing the job type.` });
    }
    // A PM template for one asset category stays with assets of that category.
    if (before && data.assetId !== undefined && data.assetId !== before.assetId && before.templateId) {
      const [tpl] = await db.select().from(templatesTable)
        .where(and(eq(templatesTable.companyId, companyId), eq(templatesTable.id, before.templateId)));
      const problem = tpl ? categoryProblem(tpl, await assetCategoryOf(db, companyId, data.assetId)) : null;
      if (problem) return res.status(409).json({ message: `${problem} Change the template on the job first.` });
    }
    // The template is changed through PUT /api/jobs/:id/template.
    delete (data as { templateId?: unknown }).templateId;
    const job = await storage.updateJob(companyId, String(req.params.id), data);
    if (!job) return res.status(404).json({ message: "Job not found" });
    // Tell the new assignee (not when someone takes a job themselves).
    if (data.assigneeId && before && before.assigneeId !== data.assigneeId && job.status !== "Completed") {
      onJobAssigned(companyId, job, req.user?.id);
    }
    if (before && before.status !== "Completed" && job.status === "Completed") {
      // A completed PM job moves its schedule on (floating schedules count from today).
      if (job.pmScheduleId) await onPmJobCompleted(companyId, job).catch((err) => console.error("[ppm] completion:", err instanceof Error ? err.message : err));
      // Fixed breakdowns go to the leads; the person who raised the request hears it's done.
      void onJobCompleted(companyId, job, req.user?.id);
    }
    res.json(job);
  });
  app.delete("/api/jobs/:id", requirePrivileged, async (req, res) => {
    await storage.deleteJob(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== PLANNED MAINTENANCE (PPM) SCHEDULES =====
  // Everyone can see the plan; Leads and above set it up.
  const requireTriage = (req: Request, res: Response, next: NextFunction) =>
    (TRIAGE_ROLES as readonly string[]).includes(req.user?.role ?? "") ? next() : res.status(403).json({ message: "Only Leads, Managers and Admins can change PM schedules" });
  app.get("/api/ppm", async (req, res) => {
    res.json(await listPmSchedules(companyOf(req)));
  });
  app.get("/api/ppm/forecast", async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 400);
    res.json(await pmForecast(companyOf(req), days));
  });
  app.post("/api/ppm", requireTriage, domainErrors(async (req, res) => {
    const data = parseBody(pmScheduleInputSchema, req, res);
    if (!data) return;
    res.status(201).json(await createPmSchedule(companyOf(req), data, actorOf(req)));
  }));
  app.put("/api/ppm/:id", requireTriage, domainErrors(async (req, res) => {
    const data = parseBody(pmScheduleInputSchema, req, res);
    if (!data) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: "Invalid schedule" });
    res.json(await updatePmSchedule(companyOf(req), id, data));
  }));
  app.delete("/api/ppm/:id", requireTriage, domainErrors(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: "Invalid schedule" });
    await deletePmSchedule(companyOf(req), id);
    res.status(204).end();
  }));
  /** Raise the PM job for one schedule now, even if it isn't due yet. */
  app.post("/api/ppm/:id/raise", requireTriage, domainErrors(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: "Invalid schedule" });
    const raised = await raiseDue(companyOf(req), id, true);
    res.json({ raised });
  }));

  // ===== TEMPLATES =====
  app.get("/api/templates", async (req, res) => {
    const data = await storage.getTemplates(companyOf(req));
    res.json(data);
  });
  // Only PM templates are tied to an asset category; breakdown and WR templates suit any asset.
  const pmOnlyCategory = <T extends { type?: string | null; assetCategory?: string | null; assetSubCategory?: string | null }>(data: T): T => {
    if (data.type && data.type !== "Planned") return { ...data, assetCategory: null, assetSubCategory: null };
    if (data.assetCategory === null) return { ...data, assetSubCategory: null };
    return data;
  };
    app.post("/api/templates", async (req, res) => {
    const data = parseBody(insertTemplateSchema, req, res);
    if (!data) return;
    const tpl = await storage.createTemplate(companyOf(req), pmOnlyCategory(data));
    res.status(201).json(tpl);
  });
  app.patch("/api/templates/:id", async (req, res) => {
    const data = parseUpdate(updateTemplateSchema, req, res);
    if (!data) return;
    const tpl = await storage.updateTemplate(companyOf(req), String(req.params.id), pmOnlyCategory(data));
    if (!tpl) return res.status(404).json({ message: "Template not found" });
    res.json(tpl);
  });
  app.delete("/api/templates/:id", requirePrivileged, async (req, res) => {
    await storage.deleteTemplate(companyOf(req), String(req.params.id));
    res.status(204).end();
  });

  // ===== STOCK TRANSACTIONS =====
  app.get("/api/transactions", async (req, res) => {
    const data = await storage.getStockTransactions(companyOf(req));
    res.json(data);
  });
  // Every stock change goes through the ledger (server/stock/ledger.ts): it locks the part,
  // keeps FIFO lots in step and records the cost. Stock can't be edited directly.
  app.post("/api/stock/movements", async (req, res) => {
    const data = parseBody(stockMovementSchema, req, res);
    if (!data) return;
    try {
      res.status(201).json(await recordMovementNow(companyOf(req), data, { name: req.user!.name }));
    } catch (err) {
      if (err instanceof StockError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
  });
  app.post("/api/stock/stock-take", async (req, res) => {
    const data = parseBody(stockTakeSchema, req, res);
    if (!data) return;
    try {
      res.json(await recordStockTake(companyOf(req), data.counts, { name: req.user!.name }, data.reference, data.binIds ?? []));
    } catch (err) {
      if (err instanceof StockError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
  });

  // ===== PURCHASING (docs/asset-stock-jobs-plan.md phase P) =====
  // Status changes only happen through these actions; each checks the rules and who may act.
  const poActor = (req: Request) => ({ id: req.user!.id, name: req.user!.name, role: req.user!.role });
  const poErrors = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof PoError || err instanceof StockError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
  };

  app.get("/api/purchase-orders", async (req, res) => {
    res.json(await listPos(companyOf(req)));
  });
  app.get("/api/purchase-orders/:id", poErrors(async (req, res) => {
    res.json(await getPo(companyOf(req), String(req.params.id)));
  }));
  app.post("/api/purchase-orders", poErrors(async (req, res) => {
    const data = parseBody(poDraftSchema, req, res);
    if (!data) return;
    res.status(201).json(await createPo(companyOf(req), data, poActor(req)));
  }));
  app.put("/api/purchase-orders/:id", poErrors(async (req, res) => {
    const data = parseBody(poDraftSchema, req, res);
    if (!data) return;
    res.json(await updateDraft(companyOf(req), String(req.params.id), data, poActor(req)));
  }));
  const PO_ACTIONS = new Set(["submit", "withdraw", "approve", "reject", "recall", "amend", "send", "close", "cancel", "invoiced", "reopenInvoicing"]);
  app.get("/api/supplier-invoices", async (req, res) => {
    res.json(await listInvoices(companyOf(req)));
  });
  app.delete("/api/purchase-orders/:id/invoices/:invoiceId", poErrors(async (req, res) => {
    const invoiceId = Number(req.params.invoiceId);
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ message: "Invalid invoice" });
    res.json(await deleteInvoice(companyOf(req), String(req.params.id), invoiceId, poActor(req)));
  }));
  app.post("/api/purchase-orders/:id/:action", poErrors(async (req, res) => {
    const action = String(req.params.action);
    if (action === "receipts") {
      const data = parseBody(goodsReceiptSchema, req, res);
      if (!data) return;
      return res.json(await receiveGoods(companyOf(req), String(req.params.id), data, poActor(req)));
    }
    if (action === "add-lines") {
      const data = parseBody(reorderCreateSchema, req, res);
      if (!data) return;
      return res.json(await addLines(companyOf(req), String(req.params.id), data.items, poActor(req)));
    }
    if (action === "invoices") {
      const data = parseBody(supplierInvoiceSchema, req, res);
      if (!data) return;
      return res.status(201).json(await addInvoice(companyOf(req), String(req.params.id), data, poActor(req)));
    }
    if (!PO_ACTIONS.has(action)) return res.status(404).json({ message: "Unknown action" });
    const data = parseBody(poActionSchema, req, res);
    if (!data) return;
    res.json(await runAction(companyOf(req), String(req.params.id), action as any, data, poActor(req)));
  }));
  app.get("/api/purchasing/reorder", async (req, res) => {
    res.json(await reorderSuggestions(companyOf(req)));
  });
  app.post("/api/purchasing/reorder", poErrors(async (req, res) => {
    const data = parseBody(reorderCreateSchema, req, res);
    if (!data) return;
    res.status(201).json(await createFromReorder(companyOf(req), data.items, poActor(req)));
  }));
  /** Outstanding on open POs per part and store room, keyed "partId@storeRoomId". */
  app.get("/api/purchasing/on-order-rooms", async (req, res) => {
    res.json(Object.fromEntries(await onOrderByPartRoom(companyOf(req))));
  });
  app.get("/api/purchasing/on-order", async (req, res) => {
    res.json(Object.fromEntries(await onOrderByPart(companyOf(req))));
  });
  app.get("/api/exchange-rates/latest", async (req, res) => {
    const currency = String(req.query.currency ?? "").toUpperCase();
    if (!(CURRENCIES as readonly string[]).includes(currency)) return res.status(400).json({ message: "Unknown currency" });
    const quote = await quoteRate(db, currency, ukToday());
    if (!quote) return res.status(404).json({ message: `No exchange rate for ${currency} yet` });
    res.json({ currency, homeCurrency: HOME_CURRENCY, ...quote });
  });

  // ===== ASSET AUDITS =====
  app.get("/api/audits", async (req, res) => {
    const data = await storage.getAssetAudits(companyOf(req));
    res.json(data);
  });
  app.post("/api/audits", async (req, res) => {
    // The server numbers new audits (AUD-00001...) unless an ID is given (e.g. by an import).
    const data = parseBody(insertAssetAuditSchema.extend({ id: z.string().trim().min(1).max(50).optional() }), req, res);
    if (!data) return;
    const companyId = companyOf(req);
    const audit = await db.transaction(async (tx) => {
      const id = data.id ?? await nextNumber(tx, "asset_audits", "AUD", companyId);
      const [created] = await tx.insert(assetAuditsTable).values({ ...data, id, companyId }).returning();
      return created;
    });
    res.status(201).json(audit);
  });
  // ---- Mobile app (/m): the engineer's day, the job timer, scan look-ups.
  app.get("/api/me/today", async (req, res) => { res.json(await myDay(companyOf(req), actorOf(req))); });
  app.get("/api/me/open-jobs", async (req, res) => { res.json(await openJobsBoard(companyOf(req))); });
  app.get("/api/me/timer", async (req, res) => { res.json(await getTimer(companyOf(req), req.user!.id)); });
  app.post("/api/jobs/:id/timer/start", domainErrors(async (req, res) => {
    res.json(await startTimer(companyOf(req), String(req.params.id), actorOf(req)));
  }));
  app.post("/api/me/timer/pause", domainErrors(async (req, res) => { res.json(await pauseTimer(companyOf(req), actorOf(req))); }));
  app.post("/api/me/timer/stop", domainErrors(async (req, res) => {
    const data = parseBody(timerStopSchema, req, res);
    if (!data) return;
    res.json(await stopTimer(companyOf(req), actorOf(req), data));
  }));
  app.get("/api/lookup", async (req, res) => {
    const code = String(req.query.code ?? "").slice(0, 200);
    res.json(await lookupCode(companyOf(req), code, actorOf(req)));
  });
  app.get("/api/assets/:id/common-parts", async (req, res) => {
    res.json(await commonPartsForAsset(companyOf(req), String(req.params.id)));
  });

  // An area audit: one audit per asset at the location, for one auditor on one date.
  app.post("/api/audits/schedule", domainErrors(async (req, res) => {
    const data = parseBody(scheduleAuditSchema, req, res);
    if (!data) return;
    res.status(201).json(await scheduleAreaAudit(companyOf(req), data, actorOf(req)));
  }));
  app.patch("/api/audits/:id", async (req, res) => {
    const data = parseUpdate(updateAssetAuditSchema, req, res);
    if (!data) return;
    const audit = await storage.updateAssetAudit(companyOf(req), String(req.params.id), data);
    if (!audit) return res.status(404).json({ message: "Audit not found" });
    res.json(audit);
  });

  // ===== MAINTENANCE REQUESTS =====
  app.get("/api/maintenance-requests", async (req, res) => {
    const data = await storage.getMaintenanceRequests(companyOf(req));
    res.json(data);
  });
  // Anyone signed in can submit; the server numbers it (REQ-00001) and stamps the time.
  const requestActor = (req: Request) => ({ id: req.user!.id, name: req.user!.name, role: req.user!.role });
  const requestErrors = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof RequestError) return res.status(err.status).json({ message: err.message });
      throw err;
    }
  };
  app.post("/api/maintenance-requests", requestErrors(async (req, res) => {
    const data = parseBody(requestSubmitSchema, req, res);
    if (!data) return;
    res.status(201).json(await submitRequest(companyOf(req), data, requestActor(req)));
  }));
  // Triage (Lead/Manager/Admin): turn into a job, or reject with a reason.
  app.post("/api/maintenance-requests/:id/convert", requestErrors(async (req, res) => {
    const data = parseBody(requestConvertSchema, req, res);
    if (!data) return;
    res.json(await convertRequest(companyOf(req), String(req.params.id), data, requestActor(req)));
  }));
  app.post("/api/maintenance-requests/:id/reject", requestErrors(async (req, res) => {
    const data = parseBody(requestRejectSchema, req, res);
    if (!data) return;
    res.json(await rejectRequest(companyOf(req), String(req.params.id), data.reason, requestActor(req)));
  }));

  // ===== PLATFORM ADMIN (manages companies; not company-scoped) =====
  app.get("/api/platform/companies", requirePlatformAdmin, async (_req, res) => {
    res.json(await storage.listCompanies());
  });
  app.post("/api/platform/companies", requirePlatformAdmin, async (req, res) => {
    const data = parseBody(createCompanySchema, req, res);
    if (!data) return;
    const result = await storage.createCompanyWithManager(data);
    res.status(201).json(result);
  });
  app.patch("/api/platform/companies/:id", requirePlatformAdmin, async (req, res) => {
    const id = parseUserId(req, res);
    if (id === undefined) return;
    const data = parseUpdate(updateCompanySchema, req, res);
    if (!data) return;
    if (data.status === "Suspended" && id === companyOf(req)) {
      return res.status(400).json({ message: "You cannot suspend your own company" });
    }
    const company = await storage.updateCompany(id, data);
    if (!company) return res.status(404).json({ message: "Company not found" });
    res.json(company);
  });
  app.get("/api/platform/access-requests", requirePlatformAdmin, async (_req, res) => {
    res.json(await storage.listAccessRequests());
  });
  app.patch("/api/platform/access-requests/:id", requirePlatformAdmin, async (req, res) => {
    const id = parseUserId(req, res);
    if (id === undefined) return;
    const data = parseBody(updateAccessRequestSchema, req, res);
    if (!data) return;
    const request = await storage.updateAccessRequest(id, data.status);
    if (!request) return res.status(404).json({ message: "Request not found" });
    res.json(request);
  });

  // ===== NOTIFICATIONS =====
  app.get("/api/notifications", async (req, res) => {
    res.json(await listNotifications(companyOf(req), req.user!.id, Math.min(100, Number(req.query.limit) || 40)));
  });
  /**
   * Live bell: a Server-Sent Events stream that announces each new notification for the signed-in
   * person the moment it's created, so open pages update without waiting for the next refresh.
   */
  app.get("/api/notifications/stream", (req, res) => {
    const key = `${companyOf(req)}:${req.user!.id}`;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no", // nginx: pass events straight through
    });
    res.write("retry: 10000\n\n");
    const send = (n: unknown) => res.write(`event: notification\ndata: ${JSON.stringify(n)}\n\n`);
    liveNotifications.on(key, send);
    // A comment every 25 s keeps proxies (nginx times out at 120 s) from closing the stream.
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      liveNotifications.off(key, send);
    });
  });
  app.get("/api/notifications/unread-count", async (req, res) => {
    res.json({ unread: await unreadCount(companyOf(req), req.user!.id) });
  });
  app.post("/api/notifications/read-all", async (req, res) => {
    await markRead(companyOf(req), req.user!.id);
    res.json({ ok: true });
  });
  app.post("/api/notifications/:id/read", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Bad id" });
    await markRead(companyOf(req), req.user!.id, id);
    res.json({ ok: true });
  });
  app.get("/api/notifications/settings", async (req, res) => {
    const companyId = companyOf(req);
    const [me] = await db.select({ role: usersTable.role, notifyPrefs: usersTable.notifyPrefs }).from(usersTable)
      .where(and(eq(usersTable.companyId, companyId), eq(usersTable.id, req.user!.id)));
    const devices = await db.select({ id: pushSubscriptionsTable.id, userAgent: pushSubscriptionsTable.userAgent, createdAt: pushSubscriptionsTable.createdAt, endpoint: pushSubscriptionsTable.endpoint })
      .from(pushSubscriptionsTable).where(and(eq(pushSubscriptionsTable.companyId, companyId), eq(pushSubscriptionsTable.userId, req.user!.id)));
    res.json({
      kinds: resolvePrefs(me?.role ?? req.user!.role, me?.notifyPrefs ?? {}),
      vapidPublicKey: (await getVapid()).publicKey,
      devices: devices.map((d) => ({ id: d.id, userAgent: d.userAgent, createdAt: d.createdAt, endpointHost: new URL(d.endpoint).host, endpoint: d.endpoint })),
    });
  });
  app.put("/api/notifications/settings", async (req, res) => {
    const data = parseBody(notifyPrefsSchema, req, res);
    if (!data) return;
    const companyId = companyOf(req);
    const [me] = await db.select({ notifyPrefs: usersTable.notifyPrefs }).from(usersTable)
      .where(and(eq(usersTable.companyId, companyId), eq(usersTable.id, req.user!.id)));
    const merged = { ...(me?.notifyPrefs ?? {}) } as Record<string, { app?: boolean; push?: boolean }>;
    for (const [kind, v] of Object.entries(data)) {
      if (!(kind in NOTIFY_KINDS)) continue;
      merged[kind] = { ...(merged[kind] ?? {}), ...v };
    }
    await db.update(usersTable).set({ notifyPrefs: merged }).where(and(eq(usersTable.companyId, companyId), eq(usersTable.id, req.user!.id)));
    res.json({ kinds: resolvePrefs(req.user!.role, merged) });
  });
  app.post("/api/push/subscribe", async (req, res) => {
    const data = parseBody(pushSubscribeSchema, req, res);
    if (!data) return;
    const companyId = companyOf(req);
    const ua = String(req.headers["user-agent"] ?? "").slice(0, 300);
    // One row per browser endpoint; re-subscribing moves it to whoever is signed in now.
    await db.insert(pushSubscriptionsTable).values({
      companyId, userId: req.user!.id, endpoint: data.endpoint, p256dh: data.keys.p256dh, auth: data.keys.auth, userAgent: ua,
    }).onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: { companyId, userId: req.user!.id, p256dh: data.keys.p256dh, auth: data.keys.auth, userAgent: ua },
    });
    res.status(201).json({ ok: true });
  });
  app.post("/api/push/unsubscribe", async (req, res) => {
    const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
    const id = Number(req.body?.id);
    const companyId = companyOf(req);
    const mine = and(eq(pushSubscriptionsTable.companyId, companyId), eq(pushSubscriptionsTable.userId, req.user!.id));
    if (endpoint) await db.delete(pushSubscriptionsTable).where(and(mine, eq(pushSubscriptionsTable.endpoint, endpoint)));
    else if (Number.isInteger(id) && id > 0) await db.delete(pushSubscriptionsTable).where(and(mine, eq(pushSubscriptionsTable.id, id)));
    res.json({ ok: true });
  });
  app.post("/api/push/test", async (req, res) => {
    res.json(await sendTestPush(companyOf(req), req.user!.id));
  });
  // The daily stock summary: preview it, or send it now (Managers/Admins).
  app.get("/api/notifications/stock-summary", async (req, res) => {
    res.json(await stockSummary(companyOf(req)));
  });
  app.post("/api/notifications/stock-summary/send", requirePrivileged, async (req, res) => {
    res.json(await sendStockSummary(companyOf(req)));
  });
  startNotificationScheduler();
  startReportScheduler();
  startPpmScheduler();

  // Unknown /api routes must not fall through to the SPA handler.
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found" });
  });

  return httpServer;
}
