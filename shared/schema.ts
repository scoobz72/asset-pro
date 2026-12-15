import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, numeric, timestamp, boolean, jsonb, date, primaryKey, foreignKey, unique, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { LOCATION_TYPES, CRITICALITIES, STOCK_MOVEMENT_TYPES, CURRENCIES, HOME_CURRENCY, JOB_TYPES, JOB_PRIORITIES, REQUEST_URGENCIES, ABSENCE_REASONS } from "./constants";

/**
 * Multi-company model: every business record carries company_id, and record codes
 * (SITE-001, JOB-1001, ...) are unique per company via composite primary keys.
 * Composite foreign keys make it impossible to link records across companies.
 */
export const COMPANY_STATUSES = ["Active", "Suspended"] as const;

export * from "./constants";

export const companies = pgTable("companies", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  /** Stock, FIFO and reports are valued in this currency. */
  homeCurrency: text("home_currency").notNull().default(HOME_CURRENCY),
  status: text("status").notNull().default("Active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Each customer's own logo (shown in the app, report downloads, purchase orders and the request portal). */
export const companyLogos = pgTable("company_logos", {
  companyId: integer("company_id").primaryKey().references(() => companies.id),
  contentType: text("content_type").notNull(),
  /** The image, base64-encoded (at most MAX_LOGO_BYTES before encoding). */
  data: text("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Submitted from the public waiting-list form on the home page (previously "Request
 * access"); reviewed by the platform admin on the Companies page and emailed to
 * NOTIFY_EMAIL. early_access = they would like to try it before the full release.
 */
export const accessRequests = pgTable("access_requests", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  company: text("company").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  message: text("message"),
  jobTitle: text("job_title"),
  companySize: text("company_size"),
  earlyAccess: boolean("early_access").notNull().default(false),
  updatesConsent: boolean("updates_consent").notNull().default(false),
  status: text("status").notNull().default("New"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

const companyId = () => integer("company_id").notNull().references(() => companies.id);

/** When each person last opened each menu section (for the "new since" counters on the menu). */
export const menuSeen = pgTable("menu_seen", {
  companyId: companyId(),
  userId: integer("user_id").notNull(),
  section: text("section").notNull(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.companyId, t.userId, t.section], name: "menu_seen_pkey" })]);

/** Who has acknowledged which overdue items (server/reminders.ts); new overdue items show again. */
export const reminderAcks = pgTable("reminder_acks", {
  companyId: companyId(),
  userId: integer("user_id").notNull(),
  kind: text("kind").notNull(),
  ackedIds: text("acked_ids").array().notNull().default(sql`'{}'::text[]`),
  ackedAt: timestamp("acked_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.companyId, t.userId, t.kind], name: "reminder_acks_pkey" })]);


export const users = pgTable("users", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  role: text("role").notNull().default("Technician"),
  status: text("status").notNull().default("Available"),
  avatar: text("avatar"),
  email: text("email"),
  password: text("password"),
  /** Largest PO (home currency, ex-VAT) this person may approve; null = can't approve. */
  poApprovalLimit: numeric("po_approval_limit", { precision: 14, scale: 2 }),
  /** Labour cost per hour (home currency); copied onto each time entry when booked. */
  hourlyRate: numeric("hourly_rate", { precision: 8, scale: 2 }),
  /** Per-kind notification choices: { "job_assigned": { "app": true, "push": false }, ... }. Missing = role default. */
  notifyPrefs: jsonb("notify_prefs").$type<Record<string, { app?: boolean; push?: boolean }>>().notNull().default({}),
  /** Extra permission: may design reports (fields and AI) and save them for others. */
  reportDesigner: boolean("report_designer").notNull().default(false),
  /** Extra permission: may approve or reject new suppliers. */
  procurement: boolean("procurement").notNull().default(false),
  companyId: companyId(),
}, (t) => [
  unique("users_company_id_id_key").on(t.companyId, t.id),
  uniqueIndex("users_email_lower_key").on(sql`lower(${t.email})`),
]);

export const sites = pgTable("sites", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  address: text("address"),
  postcode: text("postcode"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "sites_pkey" }),
]);

export const locations = pgTable("locations", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  siteId: text("site_id").notNull(),
  type: text("type").notNull().default("Other"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "locations_pkey" }),
  foreignKey({ name: "locations_site_fk", columns: [t.companyId, t.siteId], foreignColumns: [sites.companyId, sites.id] }),
]);

/** Where spare parts are kept: a store room belongs to a site and holds bins. */
export const storeRooms = pgTable("store_rooms", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  siteId: text("site_id").notNull(),
  /** Inventory cycle check: how often each bin here is counted (a bin can override it). */
  countEveryMonths: integer("count_every_months").notNull().default(6),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "store_rooms_pkey" }),
  foreignKey({ name: "store_rooms_site_fk", columns: [t.companyId, t.siteId], foreignColumns: [sites.companyId, sites.id] }),
]);

export const bins = pgTable("bins", {
  id: text("id").notNull(),
  storeRoomId: text("store_room_id").notNull(),
  description: text("description"),
  /** UK date the bin was last counted (stock take / cycle check). */
  lastCountedAt: date("last_counted_at"),
  /** Count cycle for this bin; null = the store room's. */
  countEveryMonths: integer("count_every_months"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "bins_pkey" }),
  foreignKey({ name: "bins_store_room_fk", columns: [t.companyId, t.storeRoomId], foreignColumns: [storeRooms.companyId, storeRooms.id] }),
]);

export const assets = pgTable("assets", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  locationId: text("location_id"),
  status: text("status").notNull().default("Operational"),
  health: integer("health").notNull().default(100),
  lastService: text("last_service"),
  image: text("image"),
  category: text("category"),
  subCategory: text("sub_category"),
  manufacturer: text("manufacturer"),
  model: text("model"),
  serialNumber: text("serial_number"),
  criticality: text("criticality"),
  installDate: date("install_date"),
  parentAssetId: text("parent_asset_id"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "assets_pkey" }),
  foreignKey({ name: "assets_location_fk", columns: [t.companyId, t.locationId], foreignColumns: [locations.companyId, locations.id] }),
  foreignKey({ name: "assets_parent_fk", columns: [t.companyId, t.parentAssetId], foreignColumns: [t.companyId, t.id] }),
]);

/**
 * Uploaded files (drawings, manuals, certificates). The bytes live on disk under FILES_DIR
 * (server/documents.ts); one file can be linked to many assets through asset_documents,
 * e.g. the same drawing shared by every asset of the same category and sub-category.
 */
export const documents = pgTable("documents", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  companyId: companyId(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  storageKey: text("storage_key").notNull(),
  uploadedByName: text("uploaded_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("documents_company_idx").on(t.companyId)]);

export const assetDocuments = pgTable("asset_documents", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  companyId: companyId(),
  assetId: text("asset_id").notNull(),
  documentId: integer("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("Document"),
  addedByName: text("added_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  foreignKey({ name: "asset_documents_asset_fk", columns: [t.companyId, t.assetId], foreignColumns: [assets.companyId, assets.id] }).onDelete("cascade"),
  unique("asset_documents_asset_document_key").on(t.companyId, t.assetId, t.documentId),
  index("asset_documents_document_idx").on(t.documentId),
]);
export type AssetDocument = typeof assetDocuments.$inferSelect;
export type DocumentFile = typeof documents.$inferSelect;

export const assetParts = pgTable("asset_parts", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  assetId: text("asset_id").notNull(),
  partId: text("part_id").notNull(),
  quantity: integer("quantity").notNull().default(1),
  companyId: companyId(),
}, (t) => [
  unique("asset_parts_company_asset_part_key").on(t.companyId, t.assetId, t.partId),
  foreignKey({ name: "asset_parts_asset_fk", columns: [t.companyId, t.assetId], foreignColumns: [assets.companyId, assets.id] }),
  foreignKey({ name: "asset_parts_part_fk", columns: [t.companyId, t.partId], foreignColumns: [inventory.companyId, inventory.id] }),
]);

export const inventory = pgTable("inventory", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  stock: integer("stock").notNull().default(0),
  minStock: integer("min_stock").notNull().default(0),
  unit: text("unit").notNull().default("pcs"),
  unitCost: numeric("unit_cost", { precision: 10, scale: 2 }),
  reorderQty: integer("reorder_qty"),
  binId: text("bin_id"),
  manufacturerPartNo: text("manufacturer_part_no"),
  lastUsed: text("last_used"),
  lastStockTaken: text("last_stock_taken"),
  lastReplenished: text("last_replenished"),
  leadTime: integer("lead_time").default(1),
  primarySupplierId: text("primary_supplier_id"),
  secondarySupplierId: text("secondary_supplier_id"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "inventory_pkey" }),
  foreignKey({ name: "inventory_bin_fk", columns: [t.companyId, t.binId], foreignColumns: [bins.companyId, bins.id] }),
  foreignKey({ name: "inventory_primary_supplier_fk", columns: [t.companyId, t.primarySupplierId], foreignColumns: [suppliers.companyId, suppliers.id] }),
  foreignKey({ name: "inventory_secondary_supplier_fk", columns: [t.companyId, t.secondarySupplierId], foreignColumns: [suppliers.companyId, suppliers.id] }),
]);

/**
 * Stock of a part in one store room. A stock code can be held in several store rooms, each with
 * its own quantity, minimum, reorder quantity and bin; the part's `inventory.stock` is the total
 * (any stock not yet given a store room counts towards the total only).
 * Only the stock ledger changes `stock` (server/stock/ledger.ts).
 */
export const partStock = pgTable("part_stock", {
  partId: text("part_id").notNull(),
  storeRoomId: text("store_room_id").notNull(),
  binId: text("bin_id"),
  stock: integer("stock").notNull().default(0),
  minStock: integer("min_stock").notNull().default(0),
  reorderQty: integer("reorder_qty"),
  lastStockTaken: text("last_stock_taken"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.partId, t.storeRoomId], name: "part_stock_pkey" }),
  foreignKey({ name: "part_stock_part_fk", columns: [t.companyId, t.partId], foreignColumns: [inventory.companyId, inventory.id] }).onDelete("cascade"),
  foreignKey({ name: "part_stock_store_room_fk", columns: [t.companyId, t.storeRoomId], foreignColumns: [storeRooms.companyId, storeRooms.id] }),
  // part_stock_bin_fk (bin_id → bins, ON DELETE SET NULL (bin_id)) is created in migration 018.
  index("part_stock_room_idx").on(t.companyId, t.storeRoomId),
]);
export type PartStock = typeof partStock.$inferSelect;

export const partStockInputSchema = z.object({
  binId: z.string().trim().min(1).max(50).optional().nullable(),
  minStock: z.number().int().min(0).max(1_000_000).default(0),
  reorderQty: z.number().int().min(1).max(1_000_000).optional().nullable(),
}).strict();
export type PartStockInput = z.infer<typeof partStockInputSchema>;

export const suppliers = pgTable("suppliers", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  categories: text("categories").array().notNull().default(sql`'{}'::text[]`),
  rating: numeric("rating", { precision: 2, scale: 1 }),
  leadTimeDays: integer("lead_time_days"),
  contactName: text("contact_name"),
  email: text("email"),
  phone: text("phone"),
  /** Currency new POs to this supplier are raised in. */
  currency: text("currency").notNull().default(HOME_CURRENCY),
  /** Pending until a procurement user approves it; only Approved suppliers can be used on POs. */
  status: text("status").notNull().default("Pending"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  rejectionReason: text("rejection_reason"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "suppliers_pkey" }),
]);

export const jobs = pgTable("jobs", {
  id: text("id").notNull(),
  title: text("title").notNull(),
  assetId: text("asset_id"),
  priority: text("priority").notNull().default("Medium"),
  status: text("status").notNull().default("Open"),
  assigneeId: integer("assignee_id"),
  dueDate: text("due_date"),
  templateId: text("template_id"),
  /** The PM schedule that raised this job, if any. */
  pmScheduleId: integer("pm_schedule_id"),
  /** Template name when it was applied (kept if the template is renamed or deleted). */
  templateName: text("template_name"),
  /** Steps copied from the template: [{ id, text, required, done, doneBy, doneAt }]. */
  checklist: jsonb("checklist").notNull().default(sql`'[]'::jsonb`),
  /** Sign-offs the template requires: [{ role, signedBy, signedAt }]. */
  signOffs: jsonb("sign_offs").notNull().default(sql`'[]'::jsonb`),
  type: text("type").default("Breakdown"),
  description: text("description"),
  /** Set by the database when the job is created; never accepted from the client. */
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set by the server when the status becomes Completed, cleared if it is reopened. */
  completedAt: timestamp("completed_at", { withTimezone: true }),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "jobs_pkey" }),
  foreignKey({ name: "jobs_asset_fk", columns: [t.companyId, t.assetId], foreignColumns: [assets.companyId, assets.id] }),
  foreignKey({ name: "jobs_assignee_fk", columns: [t.companyId, t.assigneeId], foreignColumns: [users.companyId, users.id] }),
]);

export const templates = pgTable("templates", {
  id: text("id").notNull(),
  name: text("name").notNull(),
  type: text("type").notNull().default("Planned"),
  /** Only for assets in this category (and sub-category, if set). Null: any asset. */
  assetCategory: text("asset_category"),
  assetSubCategory: text("asset_sub_category"),
  description: text("description"),
  steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`),
  signOffs: text("sign_offs").array().notNull().default(sql`'{}'::text[]`),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "templates_pkey" }),
]);

export const stockTransactions = pgTable("stock_transactions", {
  id: text("id").notNull(),
  date: text("date").notNull(),
  partId: text("part_id").notNull(),
  partName: text("part_name"),
  type: text("type").notNull(),
  quantity: integer("quantity").notNull(),
  userId: text("user_id"),
  reference: text("reference"),
  /** When the movement was recorded (server time). `date` is kept for older rows. */
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** FIFO cost per unit of this movement (average across the lots it used, for "out"). */
  unitCost: numeric("unit_cost", { precision: 12, scale: 4 }),
  /** Signed value: positive for stock in, negative for stock out. Null on pre-ledger rows. */
  value: numeric("value", { precision: 12, scale: 2 }),
  /** Stock on hand for the part straight after this movement. */
  balanceAfter: integer("balance_after"),
  /** Store room the stock moved in or out of (null: stock not yet given a store room). */
  storeRoomId: text("store_room_id"),
  jobId: text("job_id"),
  assetId: text("asset_id"),
  poId: text("po_id"),
  /** For purchases in another currency: what was paid per unit, and the rate used. */
  currency: text("currency"),
  originalUnitCost: numeric("original_unit_cost", { precision: 12, scale: 4 }),
  exchangeRate: numeric("exchange_rate", { precision: 18, scale: 8 }),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "stock_transactions_pkey" }),
  foreignKey({ name: "stock_transactions_part_fk", columns: [t.companyId, t.partId], foreignColumns: [inventory.companyId, inventory.id] }),
  foreignKey({ name: "stock_transactions_job_fk", columns: [t.companyId, t.jobId], foreignColumns: [jobs.companyId, jobs.id] }),
  foreignKey({ name: "stock_transactions_asset_fk", columns: [t.companyId, t.assetId], foreignColumns: [assets.companyId, assets.id] }),
  index("stock_transactions_part_idx").on(t.companyId, t.partId, t.createdAt),
]);

/** A FIFO cost layer: one per receipt. Issues consume the oldest lots with stock left. */
export const stockLots = pgTable("stock_lots", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  partId: text("part_id").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  quantityReceived: integer("quantity_received").notNull(),
  quantityRemaining: integer("quantity_remaining").notNull(),
  unitCost: numeric("unit_cost", { precision: 12, scale: 4 }).notNull().default("0"),
  transactionId: text("transaction_id"),
  currency: text("currency"),
  originalUnitCost: numeric("original_unit_cost", { precision: 12, scale: 4 }),
  exchangeRate: numeric("exchange_rate", { precision: 18, scale: 8 }),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "stock_lots_part_fk", columns: [t.companyId, t.partId], foreignColumns: [inventory.companyId, inventory.id] }),
  index("stock_lots_open_idx").on(t.companyId, t.partId, t.receivedAt),
]);

/** Hours an engineer spent on a job on a given day. The rate is copied at booking time. */
export const jobLabour = pgTable("job_labour", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  jobId: text("job_id").notNull(),
  userId: integer("user_id").notNull(),
  workDate: date("work_date").notNull(),
  hours: numeric("hours", { precision: 5, scale: 2 }).notNull(),
  rate: numeric("rate", { precision: 8, scale: 2 }),
  note: text("note"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "job_labour_job_fk", columns: [t.companyId, t.jobId], foreignColumns: [jobs.companyId, jobs.id] }).onDelete("cascade"),
  foreignKey({ name: "job_labour_user_fk", columns: [t.companyId, t.userId], foreignColumns: [users.companyId, users.id] }),
  index("job_labour_user_date_idx").on(t.companyId, t.userId, t.workDate),
  index("job_labour_job_idx").on(t.companyId, t.jobId),
]);

/** In-app notifications (the bell). Phone pushes are sent alongside, per the user's settings. */
export const notifications = pgTable("notifications", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  userId: integer("user_id").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  link: text("link"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  readAt: timestamp("read_at", { withTimezone: true }),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "notifications_user_fk", columns: [t.companyId, t.userId], foreignColumns: [users.companyId, users.id] }).onDelete("cascade"),
  index("notifications_user_idx").on(t.companyId, t.userId, t.createdAt),
]);
export type Notification = typeof notifications.$inferSelect;

/** A browser or phone that accepted Web Push for a user. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  userId: integer("user_id").notNull(),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  companyId: companyId(),
}, (t) => [
  unique("push_subscriptions_endpoint_key").on(t.endpoint),
  foreignKey({ name: "push_subscriptions_user_fk", columns: [t.companyId, t.userId], foreignColumns: [users.companyId, users.id] }).onDelete("cascade"),
]);

/** Records that a once-a-day job (e.g. the stock summary) ran, so it runs once per company per day. */
export const notificationRuns = pgTable("notification_runs", {
  companyId: integer("company_id").notNull(),
  kind: text("kind").notNull(),
  runDate: date("run_date").notNull(),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ name: "notification_runs_pkey", columns: [t.companyId, t.kind, t.runDate] })]);

/**
 * Dashboard report emails. Sent at 08:00 UK time: daily, weekly (Mondays) or monthly
 * (1st). The once-per-day claim uses notification_runs with kind "report:<id>".
 */
export const REPORT_FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export const REPORT_TYPES = ["dashboard", "asset", "custom"] as const;
/** Sections a custom (Report Designer) report can include. */
export const CUSTOM_REPORT_SECTIONS = ["table"] as const;
/** Sections a dashboard report can include. */
export const REPORT_SECTIONS = ["kpis", "trends", "alerts"] as const;
/** Sections an asset report can include. */
export const ASSET_REPORT_SECTIONS = ["summary", "assets", "parts", "forecast"] as const;
export const ALL_REPORT_SECTIONS = [...REPORT_SECTIONS, ...ASSET_REPORT_SECTIONS, ...CUSTOM_REPORT_SECTIONS] as const;
/** A scheduled custom report: which saved report to send. */
export const customReportParamsSchema = z.object({
  savedReportId: z.number().int().positive(),
  label: z.string().max(300).optional(),
});

/** Which assets an asset report covers, and over how many months. */
export const assetReportScopeSchema = z.object({
  siteId: z.string().max(100).optional().nullable(),
  locationId: z.string().max(100).optional().nullable(),
  category: z.string().max(200).optional().nullable(),
  subCategory: z.string().max(200).optional().nullable(),
  assetId: z.string().max(100).optional().nullable(),
  includeChildren: z.boolean().optional().default(true),
  months: z.number().int().min(1).max(60).optional().default(12),
  /** Human description of the filters, e.g. "Line 3 · Conveyors", for emails and lists. */
  label: z.string().max(300).optional(),
});
export type AssetReportScope = z.infer<typeof assetReportScopeSchema>;
export const reportSchedules = pgTable("report_schedules", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  recipients: text("recipients").array().notNull(),
  frequency: text("frequency").notNull(),
  reportType: text("report_type").notNull().default("dashboard"),
  /** For asset reports: the AssetReportScope filters. */
  params: jsonb("params"),
  sections: text("sections").array().notNull(),
  createdById: integer("created_by_id"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  lastStatus: text("last_status"),
}, (t) => [index("report_schedules_company_idx").on(t.companyId)]);

export const reportScheduleInputSchema = z.object({
  recipients: z.array(z.string().trim().toLowerCase().email().max(320)).min(1).max(10),
  frequency: z.enum(REPORT_FREQUENCIES),
  reportType: z.enum(REPORT_TYPES).optional().default("dashboard"),
  params: z.unknown().optional(),
  sections: z.array(z.enum(ALL_REPORT_SECTIONS)).min(1),
}).superRefine((v, ctx) => {
  const allowed: readonly string[] = v.reportType === "asset" ? ASSET_REPORT_SECTIONS : v.reportType === "custom" ? CUSTOM_REPORT_SECTIONS : REPORT_SECTIONS;
  if (v.reportType === "asset" && v.params !== undefined && !assetReportScopeSchema.safeParse(v.params).success) {
    ctx.addIssue({ code: "custom", path: ["params"], message: "Invalid asset report filters" });
  }
  if (v.reportType === "custom" && !customReportParamsSchema.safeParse(v.params).success) {
    ctx.addIssue({ code: "custom", path: ["params"], message: "Choose a saved report" });
  }
  if (v.sections.some((s) => !allowed.includes(s))) {
    ctx.addIssue({ code: "custom", path: ["sections"], message: "Those sections don't belong to this report type" });
  }
});
export type ReportSchedule = typeof reportSchedules.$inferSelect;

// ------------------------------------------------------------------ planned maintenance (PPM)

export const PM_FREQUENCY_UNITS = ["days", "weeks", "months", "years"] as const;
/** fixed: next due steps on from the last due date. floating: from when the last job was completed. */
export const PM_SCHEDULE_MODES = ["fixed", "floating"] as const;

/** A recurring PM on one asset: which PM template, how often, and when it's next due. */
export const pmSchedules = pgTable("pm_schedules", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  assetId: text("asset_id").notNull(),
  templateId: text("template_id").notNull(),
  frequencyValue: integer("frequency_value").notNull(),
  frequencyUnit: text("frequency_unit").notNull(),
  mode: text("mode").notNull().default("fixed"),
  /** UK date (YYYY-MM-DD) the next PM is due. */
  nextDue: date("next_due").notNull(),
  /** Raise the job this many days before it's due. */
  leadDays: integer("lead_days").notNull().default(7),
  assigneeId: integer("assignee_id"),
  priority: text("priority").notNull().default("Medium"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  lastJobId: text("last_job_id"),
  lastRaisedAt: timestamp("last_raised_at", { withTimezone: true }),
  lastCompletedAt: timestamp("last_completed_at", { withTimezone: true }),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("pm_schedules_company_idx").on(t.companyId), index("pm_schedules_asset_idx").on(t.companyId, t.assetId)]);
export type PmSchedule = typeof pmSchedules.$inferSelect;

const ymdDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date");
export const pmScheduleInputSchema = z.object({
  assetId: z.string().trim().min(1, "Choose the asset").max(50),
  templateId: z.string().trim().min(1, "Choose a PM template").max(50),
  frequencyValue: z.number().int().min(1, "Frequency must be at least 1").max(520),
  frequencyUnit: z.enum(PM_FREQUENCY_UNITS),
  mode: z.enum(PM_SCHEDULE_MODES).default("fixed"),
  nextDue: ymdDate,
  leadDays: z.number().int().min(0).max(90).default(7),
  assigneeId: z.number().int().positive().nullable().optional(),
  priority: z.enum(["Low", "Medium", "High", "Critical"]).default("Medium"),
  notes: z.string().trim().max(1000).optional().nullable(),
  active: z.boolean().default(true),
}).strict();
export type PmScheduleInput = z.infer<typeof pmScheduleInputSchema>;

/** Reports built in the Report Designer, saved for reuse (and scheduling). */
export const savedReports = pgTable("saved_reports", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  name: text("name").notNull(),
  description: text("description"),
  /** The ReportSpec (shared/reportDesigner.ts). */
  spec: jsonb("spec").notNull(),
  /** Shared: everyone in the company can run it. Otherwise only its designer. */
  shared: boolean("shared").notNull().default(true),
  createdById: integer("created_by_id"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("saved_reports_company_idx").on(t.companyId)]);
export type SavedReport = typeof savedReports.$inferSelect;

/** Server-wide settings, such as the generated Web Push key pair. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const pushSubscribeSchema = z.object({
  endpoint: z.string().url().max(1000).refine((u) => u.startsWith("https://"), "Push endpoints must be https"),
  keys: z.object({ p256dh: z.string().min(80).max(100), auth: z.string().min(16).max(40) }),
}).passthrough();

export const notifyPrefsSchema = z.record(z.string().max(40), z.object({ app: z.boolean().optional(), push: z.boolean().optional() }).strict());

/** The mobile app's job timer: at most one per engineer. started_at is null while paused. */
export const jobTimers = pgTable("job_timers", {
  userId: integer("user_id").notNull(),
  jobId: text("job_id").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  accumulatedSeconds: integer("accumulated_seconds").notNull().default(0),
  workDate: date("work_date").notNull(),
  companyId: companyId(),
}, (t) => [
  primaryKey({ name: "job_timers_pkey", columns: [t.companyId, t.userId] }),
  foreignKey({ name: "job_timers_user_fk", columns: [t.companyId, t.userId], foreignColumns: [users.companyId, users.id] }).onDelete("cascade"),
  foreignKey({ name: "job_timers_job_fk", columns: [t.companyId, t.jobId], foreignColumns: [jobs.companyId, jobs.id] }).onDelete("cascade"),
]);
export type JobTimer = typeof jobTimers.$inferSelect;

/** Notes on a job, and follow-up recommendations that can become new jobs. */
export const jobNotes = pgTable("job_notes", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  jobId: text("job_id").notNull(),
  kind: text("kind").notNull().default("Note"),
  text: text("text").notNull(),
  userName: text("user_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  followUpJobId: text("follow_up_job_id"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "job_notes_job_fk", columns: [t.companyId, t.jobId], foreignColumns: [jobs.companyId, jobs.id] }).onDelete("cascade"),
  index("job_notes_job_idx").on(t.companyId, t.jobId, t.createdAt),
]);

/** An engineer's weekly shift hours from a date; the latest pattern on or before a day applies. */
export const shiftPatterns = pgTable("shift_patterns", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  userId: integer("user_id").notNull(),
  effectiveFrom: date("effective_from").notNull(),
  mon: numeric("mon", { precision: 4, scale: 2 }).notNull().default("0"),
  tue: numeric("tue", { precision: 4, scale: 2 }).notNull().default("0"),
  wed: numeric("wed", { precision: 4, scale: 2 }).notNull().default("0"),
  thu: numeric("thu", { precision: 4, scale: 2 }).notNull().default("0"),
  fri: numeric("fri", { precision: 4, scale: 2 }).notNull().default("0"),
  sat: numeric("sat", { precision: 4, scale: 2 }).notNull().default("0"),
  sun: numeric("sun", { precision: 4, scale: 2 }).notNull().default("0"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "shift_patterns_user_fk", columns: [t.companyId, t.userId], foreignColumns: [users.companyId, users.id] }),
  unique("shift_patterns_user_from_key").on(t.companyId, t.userId, t.effectiveFrom),
]);

/** Time off that reduces available shift hours (whole days, or a set number of hours a day). */
export const absences = pgTable("absences", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  userId: integer("user_id").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  /** Null means the whole shift each day. */
  hoursPerDay: numeric("hours_per_day", { precision: 4, scale: 2 }),
  reason: text("reason").notNull().default("Holiday"),
  note: text("note"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "absences_user_fk", columns: [t.companyId, t.userId], foreignColumns: [users.companyId, users.id] }),
  index("absences_user_idx").on(t.companyId, t.userId, t.startDate),
]);

/** One row per part per stock take, so each part's count history is kept. */
export const stockTakes = pgTable("stock_takes", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  partId: text("part_id").notNull(),
  countedAt: timestamp("counted_at", { withTimezone: true }).notNull().defaultNow(),
  expected: integer("expected").notNull(),
  counted: integer("counted").notNull(),
  userName: text("user_name"),
  /** Store room counted (null: the part's whole stock). */
  storeRoomId: text("store_room_id"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "stock_takes_part_fk", columns: [t.companyId, t.partId], foreignColumns: [inventory.companyId, inventory.id] }),
  index("stock_takes_part_idx").on(t.companyId, t.partId, t.countedAt),
]);

export const purchaseOrders = pgTable("purchase_orders", {
  id: text("id").notNull(),
  /** Supplier name at the time the PO was raised. */
  vendor: text("vendor").notNull(),
  supplierId: text("supplier_id"),
  status: text("status").notNull().default("Draft"),
  /** Every PO has an explicit currency; amounts on the PO and its lines are in it. */
  currency: text("currency").notNull().default(HOME_CURRENCY),
  /** Ex-VAT total in the PO currency (sum of lines). */
  total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
  /** Home-currency units per 1 unit of the PO currency, fixed when submitted for approval. */
  exchangeRate: numeric("exchange_rate", { precision: 18, scale: 8 }),
  rateDate: date("rate_date"),
  rateSource: text("rate_source"),
  /** Total in the home currency at the submission rate: what approval limits are checked against. */
  totalHome: numeric("total_home", { precision: 12, scale: 2 }),
  requestedBy: text("requested_by"),
  date: text("date"),
  items: integer("items").notNull().default(0),
  jobId: text("job_id"),
  expectedDate: date("expected_date"),
  notes: text("notes"),
  createdById: integer("created_by_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  approvedById: integer("approved_by_id"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  sentById: integer("sent_by_id"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  rejectionReason: text("rejection_reason"),
  fullyInvoicedAt: timestamp("fully_invoiced_at", { withTimezone: true }),
  fullyInvoicedBy: text("fully_invoiced_by"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "purchase_orders_pkey" }),
  foreignKey({ name: "purchase_orders_supplier_fk", columns: [t.companyId, t.supplierId], foreignColumns: [suppliers.companyId, suppliers.id] }),
  foreignKey({ name: "purchase_orders_job_fk", columns: [t.companyId, t.jobId], foreignColumns: [jobs.companyId, jobs.id] }),
]);

export const purchaseOrderLines = pgTable("purchase_order_lines", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  poId: text("po_id").notNull(),
  lineNo: integer("line_no").notNull(),
  /** Null for non-stock items and services. */
  partId: text("part_id"),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull(),
  /** Ex-VAT price per unit in the PO's currency. */
  unitPrice: numeric("unit_price", { precision: 12, scale: 4 }).notNull(),
  quantityReceived: integer("quantity_received").notNull().default(0),
  quantityCancelled: integer("quantity_cancelled").notNull().default(0),
  /** Bin the part is to go into when it arrives (stock parts). */
  binId: text("bin_id"),
  /** Store room this line replenishes (stock parts). */
  storeRoomId: text("store_room_id"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "purchase_order_lines_po_fk", columns: [t.companyId, t.poId], foreignColumns: [purchaseOrders.companyId, purchaseOrders.id] }).onDelete("cascade"),
  foreignKey({ name: "purchase_order_lines_part_fk", columns: [t.companyId, t.partId], foreignColumns: [inventory.companyId, inventory.id] }),
  unique("purchase_order_lines_po_line_key").on(t.companyId, t.poId, t.lineNo),
]);

/** One delivery booked in against a PO. */
export const goodsReceipts = pgTable("goods_receipts", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  poId: text("po_id").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  receivedBy: text("received_by"),
  deliveryNote: text("delivery_note"),
  /** Home-currency units per 1 unit of the PO currency used to value this delivery. */
  exchangeRate: numeric("exchange_rate", { precision: 18, scale: 8 }).notNull(),
  rateDate: date("rate_date"),
  rateSource: text("rate_source"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "goods_receipts_po_fk", columns: [t.companyId, t.poId], foreignColumns: [purchaseOrders.companyId, purchaseOrders.id] }),
]);

export const goodsReceiptLines = pgTable("goods_receipt_lines", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  receiptId: integer("receipt_id").notNull().references(() => goodsReceipts.id, { onDelete: "cascade" }),
  poLineId: integer("po_line_id").notNull().references(() => purchaseOrderLines.id),
  quantity: integer("quantity").notNull(),
  /** The stock movement it created (stock lines only). */
  transactionId: text("transaction_id"),
  /** Bin the goods were put away in. */
  binId: text("bin_id"),
  companyId: companyId(),
});

/** A supplier invoice entered against a PO, for goods already delivered. */
export const supplierInvoices = pgTable("supplier_invoices", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  poId: text("po_id").notNull(),
  invoiceNumber: text("invoice_number").notNull(),
  invoiceDate: date("invoice_date").notNull(),
  /** Delivery note(s) the invoice covers, as printed on the invoice. */
  deliveryNote: text("delivery_note"),
  /** The goods receipt it matches, when picked from the PO's deliveries. */
  receiptId: integer("receipt_id").references(() => goodsReceipts.id, { onDelete: "set null" }),
  currency: text("currency").notNull(),
  /** Ex-VAT, VAT and gross amounts in the PO currency. */
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  dueDate: date("due_date"),
  notes: text("notes"),
  enteredBy: text("entered_by"),
  enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "supplier_invoices_po_fk", columns: [t.companyId, t.poId], foreignColumns: [purchaseOrders.companyId, purchaseOrders.id] }).onDelete("cascade"),
  unique("supplier_invoices_po_number_key").on(t.companyId, t.poId, t.invoiceNumber),
  index("supplier_invoices_po_idx").on(t.companyId, t.poId),
]);

export const supplierInvoiceLines = pgTable("supplier_invoice_lines", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  invoiceId: integer("invoice_id").notNull().references(() => supplierInvoices.id, { onDelete: "cascade" }),
  poLineId: integer("po_line_id").notNull().references(() => purchaseOrderLines.id),
  quantity: integer("quantity").notNull(),
  /** Ex-VAT price per unit charged on the invoice, in the PO currency. */
  unitPrice: numeric("unit_price", { precision: 12, scale: 4 }).notNull(),
  companyId: companyId(),
});

/** Audit trail of everything done to a PO. */
export const poEvents = pgTable("po_events", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  poId: text("po_id").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  userName: text("user_name"),
  action: text("action").notNull(),
  note: text("note"),
  companyId: companyId(),
}, (t) => [
  foreignKey({ name: "po_events_po_fk", columns: [t.companyId, t.poId], foreignColumns: [purchaseOrders.companyId, purchaseOrders.id] }).onDelete("cascade"),
  index("po_events_po_idx").on(t.companyId, t.poId, t.at),
]);

/** ECB daily reference rates (EUR-based), shared by all companies. */
export const exchangeRates = pgTable("exchange_rates", {
  rateDate: date("rate_date").notNull(),
  currency: text("currency").notNull(),
  /** Units of `currency` per 1 EUR. */
  perEur: numeric("per_eur", { precision: 18, scale: 8 }).notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.rateDate, t.currency], name: "exchange_rates_pkey" }),
]);

export const assetAudits = pgTable("asset_audits", {
  id: text("id").notNull(),
  assetId: text("asset_id").notNull(),
  status: text("status").notNull().default("Pending"),
  scheduledDate: text("scheduled_date"),
  assignedTo: text("assigned_to"),
  expectedLocation: text("expected_location"),
  verifiedLocation: text("verified_location"),
  completionDate: text("completion_date"),
  notes: text("notes"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "asset_audits_pkey" }),
  foreignKey({ name: "asset_audits_asset_fk", columns: [t.companyId, t.assetId], foreignColumns: [assets.companyId, assets.id] }),
]);

export const maintenanceRequests = pgTable("maintenance_requests", {
  id: text("id").notNull(),
  requestedBy: text("requested_by").notNull(),
  title: text("title").notNull(),
  assetId: text("asset_id"),
  area: text("area"),
  urgency: text("urgency").notNull().default("Medium"),
  description: text("description"),
  status: text("status").notNull().default("Submitted"),
  createdAt: text("created_at"),
  /** Set when triaged: the job it became, or why it was rejected. */
  jobId: text("job_id"),
  triagedBy: text("triaged_by"),
  triagedAt: timestamp("triaged_at", { withTimezone: true }),
  rejectionReason: text("rejection_reason"),
  companyId: companyId(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.id], name: "maintenance_requests_pkey" }),
  foreignKey({ name: "maintenance_requests_job_fk", columns: [t.companyId, t.jobId], foreignColumns: [jobs.companyId, jobs.id] }),
]);

// Generated identity columns are already excluded by drizzle-zod.
// Object schemas strip unknown keys, so only declared columns ever reach the database.
const numericInput = z.union([z.string(), z.number()]).transform((v) => String(v));

/** Runs the whole platform (creates companies). Never assignable through the API. */
export const PLATFORM_ADMIN_ROLE = "PlatformAdmin";
export const PRIVILEGED_ROLES = ["Manager", "Admin", PLATFORM_ADMIN_ROLE] as const;
/**
 * Admins (and the platform admin) alone manage people: add users, change roles, reset
 * passwords and set PO approval limits. They can also approve any PO regardless of limit.
 */
export const ADMIN_ROLES = ["Admin", PLATFORM_ADMIN_ROLE] as const;
/** Who can triage maintenance requests (turn them into jobs or reject them). */
export const TRIAGE_ROLES = ["Lead", "Manager", "Admin", PLATFORM_ADMIN_ROLE] as const;
/** Roles a company Manager/Admin may give to their own users. */
export const USER_ROLES = ["Manager", "Admin", "Lead", "Technician"] as const;

export const insertUserSchema = createInsertSchema(users, {
  hourlyRate: () => z.union([z.number(), z.string()]).transform((v) => Number(v))
    .refine((n) => Number.isFinite(n) && n >= 0 && n < 1_000_000, "Hourly rate must be 0 or more")
    .transform((n) => n.toFixed(2)).nullable().optional(),
  poApprovalLimit: () => z.union([z.number(), z.string()]).transform((v) => Number(v))
    .refine((n) => Number.isFinite(n) && n >= 0 && n <= 999_999_999_999, "Approval limit must be 0 or more")
    .transform((n) => n.toFixed(2)).nullable().optional(),
  name: (s) => s.trim().min(1).max(200),
  role: () => z.enum(USER_ROLES).optional(),
  email: () => z.string().trim().toLowerCase().email().max(320).nullable().optional(),
  password: () => z.string().min(8).max(200).nullable().optional(),
}).omit({ companyId: true, notifyPrefs: true });
export const insertSiteSchema = createInsertSchema(sites).omit({ companyId: true });
export const insertLocationSchema = createInsertSchema(locations, {
  type: () => z.enum(LOCATION_TYPES).optional(),
}).omit({ companyId: true });
export const insertStoreRoomSchema = createInsertSchema(storeRooms, {
  countEveryMonths: () => z.number().int().min(1, "At least every month").max(60, "At most every 60 months").optional(),
}).omit({ companyId: true });
export const insertBinSchema = createInsertSchema(bins, {
  countEveryMonths: () => z.number().int().min(1, "At least every month").max(60, "At most every 60 months").nullable().optional(),
  lastCountedAt: () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable().optional(),
}).omit({ companyId: true });
export const insertAssetSchema = createInsertSchema(assets, {
  health: (s) => s.int().min(0).max(100),
  criticality: () => z.enum(CRITICALITIES).nullable().optional(),
  installDate: () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable().optional(),
}).omit({ companyId: true });
export const insertInventorySchema = createInsertSchema(inventory, {
  unitCost: () => numericInput.nullable().optional(),
  reorderQty: (s) => s.int().min(0).nullable().optional(),
}).omit({ companyId: true });
export const insertSupplierSchema = createInsertSchema(suppliers, {
  currency: () => z.enum(CURRENCIES).optional(),
  rating: () => numericInput.nullable().optional(),
  leadTimeDays: (s) => s.int().min(0).nullable().optional(),
  email: () => z.string().trim().toLowerCase().email().max(320).nullable().optional().or(z.literal("")),
}).omit({ companyId: true, status: true, createdBy: true, createdAt: true, approvedBy: true, approvedAt: true, rejectionReason: true });
// Checklist and sign-offs come from the template and are changed through their own endpoints.
export const insertJobSchema = createInsertSchema(jobs, {
  type: () => z.enum(JOB_TYPES).optional().nullable(),
}).omit({ companyId: true, createdAt: true, completedAt: true, checklist: true, signOffs: true, templateName: true, pmScheduleId: true });
const templateStepSchema = z.object({
  id: z.number().int(),
  text: z.string().trim().min(1, "Every step needs some text").max(1000),
  required: z.boolean().optional().default(true),
});
export const insertTemplateSchema = createInsertSchema(templates, {
  type: () => z.enum(JOB_TYPES),
  assetCategory: () => z.string().trim().max(200).transform((v) => v || null).optional().nullable(),
  assetSubCategory: () => z.string().trim().max(200).transform((v) => v || null).optional().nullable(),
  steps: () => z.array(templateStepSchema).max(200),
  signOffs: () => z.array(z.string().trim().min(1).max(100)).max(20),
}).omit({ companyId: true });
export type ChecklistStep = { id: number; text: string; required: boolean; done: boolean; doneBy: string | null; doneAt: string | null };
export type JobSignOff = { role: string; signedBy: string | null; signedAt: string | null };
/** Choose a template for a job: null removes it. */
export const jobTemplateSchema = z.object({ templateId: z.string().trim().min(1).max(50).nullable() }).strict();
export const checklistStepSchema = z.object({ done: z.boolean() }).strict();
export const signOffSchema = z.object({ role: z.string().trim().min(1).max(100), signed: z.boolean() }).strict();
export const insertStockTransactionSchema = createInsertSchema(stockTransactions).omit({ companyId: true });

/** A stock movement request. The server works out cost, balance and lots. */
export const stockMovementSchema = z.object({
  partId: z.string().trim().min(1).max(50),
  type: z.enum(STOCK_MOVEMENT_TYPES),
  /** Units moved. Positive for in/out types; signed (non-zero) for adjustment types. */
  quantity: z.number().int().refine((n) => n !== 0, "Quantity can't be 0").refine((n) => Math.abs(n) <= 1_000_000, "Quantity is too large"),
  /** Cost per unit for stock coming in; defaults to the part's unit cost. Ignored for out. */
  unitCost: z.union([z.number(), z.string()]).transform((v) => Number(v)).refine((n) => Number.isFinite(n) && n >= 0 && n < 100_000_000, "Unit cost must be 0 or more").optional().nullable(),
  jobId: z.string().trim().min(1).max(50).optional().nullable(),
  assetId: z.string().trim().min(1).max(50).optional().nullable(),
  poId: z.string().trim().min(1).max(50).optional().nullable(),
  /** Store room the stock comes out of / goes into. Needed when the part is in several. */
  storeRoomId: z.string().trim().min(1).max(50).optional().nullable(),
  reference: z.string().trim().max(200).optional().nullable(),
}).strict();
export type StockMovementInput = z.infer<typeof stockMovementSchema>;

export const stockTakeSchema = z.object({
  counts: z.array(z.object({
    partId: z.string().trim().min(1).max(50),
    counted: z.number().int().min(0).max(1_000_000),
    /** Store room counted; needed when the part is in several. */
    storeRoomId: z.string().trim().min(1).max(50).optional().nullable(),
    /** Why the count differs (e.g. "Damaged"); saved as the adjustment's reference. */
    reason: z.string().trim().max(100).optional().nullable(),
  }).strict()).max(5000),
  /** Bins checked in this count (cycle check), stamped as counted today even if empty. */
  binIds: z.array(z.string().trim().min(1).max(50)).max(2000).optional(),
  reference: z.string().trim().max(200).optional().nullable(),
}).strict().refine((v) => v.counts.length > 0 || (v.binIds?.length ?? 0) > 0, "Count at least one part or bin");
export type StockTakeInput = z.infer<typeof stockTakeSchema>;
export const insertPurchaseOrderSchema = createInsertSchema(purchaseOrders, {
  total: () => numericInput.optional(),
}).omit({ companyId: true });

const money4 = z.union([z.number(), z.string()]).transform((v) => Number(String(v).replace(/[£€$,\s]/g, "")))
  .refine((n) => Number.isFinite(n) && n >= 0 && n < 100_000_000, "Price must be 0 or more");

/** A PO as the user edits it (Draft/Rejected). The server numbers it and works out totals. */
export const poDraftSchema = z.object({
  supplierId: z.string().trim().min(1).max(50),
  currency: z.enum(CURRENCIES).optional(),
  jobId: z.string().trim().min(1).max(50).optional().nullable(),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  lines: z.array(z.object({
    partId: z.string().trim().min(1).max(50).optional().nullable(),
    description: z.string().trim().max(300).optional().nullable(),
    quantity: z.number().int().min(1).max(1_000_000),
    unitPrice: money4,
    binId: z.string().trim().min(1).max(50).optional().nullable(),
    /** Store room the line replenishes; needed when the part is in several. */
    storeRoomId: z.string().trim().min(1).max(50).optional().nullable(),
  }).strict()).min(1, "Add at least one line").max(200),
}).strict();
export type PoDraftInput = z.infer<typeof poDraftSchema>;

export const poActionSchema = z.object({
  note: z.string().trim().max(1000).optional().nullable(),
  /** Manager/Admin only: home-currency units per 1 unit of the PO currency. */
  exchangeRate: z.number().positive().max(1_000_000).optional().nullable(),
}).strict();

export const goodsReceiptSchema = z.object({
  deliveryNote: z.string().trim().max(200).optional().nullable(),
  exchangeRate: z.number().positive().max(1_000_000).optional().nullable(),
  lines: z.array(z.object({
    lineId: z.number().int().positive(),
    quantity: z.number().int().min(1).max(1_000_000),
    /** Bin the goods are put away in (stock parts). */
    binId: z.string().trim().min(1).max(50).optional().nullable(),
  }).strict()).min(1, "Enter at least one received quantity").max(200),
}).strict();
export type GoodsReceiptInput = z.infer<typeof goodsReceiptSchema>;

const money2 = z.union([z.number(), z.string()]).transform((v) => Number(String(v).replace(/[£€$,\s]/g, "")))
  .refine((n) => Number.isFinite(n) && n >= 0 && n < 100_000_000, "Amount must be 0 or more");
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** A supplier invoice against a PO's delivered lines. */
export const supplierInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1, "Enter the invoice number").max(100),
  invoiceDate: ymd,
  dueDate: ymd.optional().nullable(),
  deliveryNote: z.string().trim().max(200).optional().nullable(),
  receiptId: z.number().int().positive().optional().nullable(),
  vat: money2.optional().default(0),
  notes: z.string().trim().max(1000).optional().nullable(),
  lines: z.array(z.object({
    lineId: z.number().int().positive(),
    quantity: z.number().int().min(1).max(1_000_000),
    unitPrice: money4,
  }).strict()).min(1, "Invoice at least one line").max(200),
}).strict();
export type SupplierInvoiceInput = z.infer<typeof supplierInvoiceSchema>;

/** What the portal sends; the server numbers the request and stamps the time. */
export const requestSubmitSchema = z.object({
  title: z.string().trim().min(1, "Enter a title").max(200),
  assetId: z.string().trim().min(1).max(50).optional().nullable(),
  area: z.string().trim().max(200).optional().nullable(),
  urgency: z.enum(REQUEST_URGENCIES).default("Medium"),
  description: z.string().trim().max(4000).optional().nullable(),
  requestedBy: z.string().trim().max(200).optional().nullable(),
}).strict();

export const requestConvertSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  type: z.enum(JOB_TYPES).default("Request"),
  templateId: z.string().trim().min(1).max(50).optional().nullable(),
  priority: z.enum(JOB_PRIORITIES).optional(),
  assigneeId: z.number().int().positive().optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  note: z.string().trim().max(1000).optional().nullable(),
}).strict();

export const requestRejectSchema = z.object({
  reason: z.string().trim().min(1, "Give a reason").max(1000),
}).strict();

const ymdString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const dayHours = z.number().min(0).max(24);

export const labourEntrySchema = z.object({
  /** Defaults to the signed-in person; booking for someone else is Lead/Manager/Admin only. */
  userId: z.number().int().positive().optional(),
  workDate: ymdString,
  hours: z.number().positive().max(24).refine((h) => Math.round(h * 4) === h * 4, "Book hours in quarter hours, e.g. 1.25"),
  note: z.string().trim().max(500).optional().nullable(),
}).strict();

export const jobNoteSchema = z.object({
  kind: z.enum(["Note", "Follow-up"]).default("Note"),
  text: z.string().trim().min(1, "Write something").max(4000),
}).strict();

export const followUpJobSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  type: z.enum(JOB_TYPES).default("Planned"),
  templateId: z.string().trim().min(1).max(50).optional().nullable(),
  priority: z.enum(JOB_PRIORITIES).default("Medium"),
  assigneeId: z.number().int().positive().optional().nullable(),
  dueDate: ymdString.optional().nullable(),
}).strict();

export const shiftPatternSchema = z.object({
  effectiveFrom: ymdString,
  mon: dayHours, tue: dayHours, wed: dayHours, thu: dayHours, fri: dayHours, sat: dayHours, sun: dayHours,
}).strict();

export const absenceSchema = z.object({
  startDate: ymdString,
  endDate: ymdString,
  hoursPerDay: dayHours.optional().nullable(),
  reason: z.enum(ABSENCE_REASONS).default("Holiday"),
  note: z.string().trim().max(500).optional().nullable(),
}).strict().refine((a) => a.endDate >= a.startDate, "The end date must be on or after the start date");

export const reorderCreateSchema = z.object({
  items: z.array(z.object({
    partId: z.string().trim().min(1).max(50),
    quantity: z.number().int().min(1).max(1_000_000),
    storeRoomId: z.string().trim().min(1).max(50).optional().nullable(),
  }).strict()).min(1).max(1000),
}).strict();
export const insertAssetAuditSchema = createInsertSchema(assetAudits).omit({ companyId: true });
export const insertMaintenanceRequestSchema = createInsertSchema(maintenanceRequests).omit({ companyId: true });

// Update schemas: every column optional, primary keys can never be changed.
export const updateUserSchema = insertUserSchema.partial();
export const updateSiteSchema = insertSiteSchema.omit({ id: true }).partial();
export const updateLocationSchema = insertLocationSchema.omit({ id: true }).partial();
export const updateStoreRoomSchema = insertStoreRoomSchema.omit({ id: true }).partial();
export const updateBinSchema = insertBinSchema.omit({ id: true }).partial();
export const updateAssetSchema = insertAssetSchema.omit({ id: true }).partial();
// Stock levels change only through stock movements (server/stock/ledger.ts), never by edit.
export const updateInventorySchema = insertInventorySchema.omit({ id: true, stock: true, lastUsed: true, lastStockTaken: true, lastReplenished: true }).partial();
export const updateSupplierSchema = insertSupplierSchema.omit({ id: true }).partial();
export const updateJobSchema = insertJobSchema.omit({ id: true }).partial();
export const updateTemplateSchema = insertTemplateSchema.omit({ id: true }).partial();
export const updatePurchaseOrderSchema = insertPurchaseOrderSchema.omit({ id: true }).partial();
export const updateAssetAuditSchema = insertAssetAuditSchema.omit({ id: true }).partial();
export const updateMaintenanceRequestSchema = insertMaintenanceRequestSchema.omit({ id: true }).partial();

/** Accepts either a list of part IDs (quantity 1 each) or a list of { partId, quantity }. */
export const assetPartsInputSchema = z.array(z.union([
  z.string().min(1),
  z.object({ partId: z.string().min(1), quantity: z.number().int().min(1).max(100000).default(1) }),
])).max(500).transform((items) => items.map((i) => typeof i === "string" ? { partId: i, quantity: 1 } : i));
export type AssetPartInput = { partId: string; quantity: number };

export const createCompanySchema = z.object({
  name: z.string().trim().min(1).max(200),
  managerName: z.string().trim().min(1).max(200),
  managerEmail: z.string().trim().toLowerCase().email().max(320),
  managerPassword: z.string().min(8).max(200),
});
export const updateCompanySchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  status: z.enum(COMPANY_STATUSES).optional(),
});
export const COMPANY_SIZES = ["1-10", "11-50", "51-250", "251-1000", "1000+"] as const;
export const accessRequestInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
  phone: z.string().trim().max(50).optional().or(z.literal("")),
  message: z.string().trim().max(2000).optional().or(z.literal("")),
  jobTitle: z.string().trim().max(200).optional().or(z.literal("")),
  companySize: z.enum(COMPANY_SIZES).optional().or(z.literal("")),
  earlyAccess: z.boolean().optional().default(false),
  /** Must be ticked: agreeing to be contacted about the 2027 release. */
  updatesConsent: z.literal(true),
  /** Honeypot: real users never fill this in. */
  website: z.string().max(0).optional().or(z.literal("")),
});
export const ACCESS_REQUEST_STATUSES = ["New", "Done", "Dismissed"] as const;
export const updateAccessRequestSchema = z.object({ status: z.enum(ACCESS_REQUEST_STATUSES) });

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(1).max(200),
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type InsertSite = z.infer<typeof insertSiteSchema>;
export type InsertLocation = z.infer<typeof insertLocationSchema>;
export type InsertStoreRoom = z.infer<typeof insertStoreRoomSchema>;
export type InsertBin = z.infer<typeof insertBinSchema>;
export type InsertAsset = z.infer<typeof insertAssetSchema>;
export type InsertInventoryItem = z.infer<typeof insertInventorySchema>;
export type InsertSupplier = z.infer<typeof insertSupplierSchema>;
export type InsertJob = z.infer<typeof insertJobSchema>;
export type InsertTemplate = z.infer<typeof insertTemplateSchema>;
export type InsertStockTransaction = z.infer<typeof insertStockTransactionSchema>;
export type InsertPurchaseOrder = z.infer<typeof insertPurchaseOrderSchema>;
export type InsertAssetAudit = z.infer<typeof insertAssetAuditSchema>;
export type InsertMaintenanceRequest = z.infer<typeof insertMaintenanceRequestSchema>;

export type Company = typeof companies.$inferSelect;
export type AccessRequest = typeof accessRequests.$inferSelect;
export type User = typeof users.$inferSelect;
/** A user record that is safe to send to clients (never includes the password hash). */
/** notify_prefs is read and written only through the notification settings routes. */
export type PublicUser = Omit<User, "password" | "notifyPrefs">;
/** What /api/auth/me returns. */
export type SessionUser = PublicUser & { companyName: string };
export type Site = typeof sites.$inferSelect;
export type Location = typeof locations.$inferSelect;
export type StoreRoom = typeof storeRooms.$inferSelect;
export type Bin = typeof bins.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type InventoryItem = typeof inventory.$inferSelect;
export type Supplier = typeof suppliers.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type StockTransaction = typeof stockTransactions.$inferSelect;
export type StockLot = typeof stockLots.$inferSelect;
export type PurchaseOrderLine = typeof purchaseOrderLines.$inferSelect;
export type SupplierInvoice = typeof supplierInvoices.$inferSelect;
export type GoodsReceipt = typeof goodsReceipts.$inferSelect;
export type GoodsReceiptLine = typeof goodsReceiptLines.$inferSelect;
export type PoEvent = typeof poEvents.$inferSelect;
export type JobLabour = typeof jobLabour.$inferSelect;
export type JobNote = typeof jobNotes.$inferSelect;
export type ShiftPattern = typeof shiftPatterns.$inferSelect;
export type Absence = typeof absences.$inferSelect;
export type StockTake = typeof stockTakes.$inferSelect;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type AssetAudit = typeof assetAudits.$inferSelect;
export type MaintenanceRequest = typeof maintenanceRequests.$inferSelect;
