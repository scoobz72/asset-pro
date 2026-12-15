/**
 * Notifications: writes the in-app list (the bell) and sends phone/browser pushes, each per the
 * person's settings. Sending never blocks or fails the request that caused it.
 */
import { EventEmitter } from "node:events";
import { and, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "../db";
import {
  appSettings, companies, inventory, jobs, maintenanceRequests, partStock, storeRooms, notificationRuns, notifications, pushSubscriptions, users,
} from "@shared/schema";
import { DAY_RECAP_HOUR, NOTIFY_DEVICE_LABELS, NOTIFY_KINDS, STOCK_DIGEST_HOUR, type NotifyDevices, type NotifyKind } from "@shared/constants";
import { generateVapidKeys, sendPush, type VapidKeys } from "./webpush";

type Prefs = Record<string, { app?: boolean; push?: boolean }>;
type Recipient = { id: number; name: string; role: string; notifyPrefs: Prefs };
/** `urgent` keeps the alert on screen until it's dealt with, and vibrates harder on phones. */
export type NotifyMessage = { kind: NotifyKind; title: string; body?: string | null; link?: string | null; urgent?: boolean; tag?: string };

/**
 * Live updates for open pages: every new bell item is announced here, keyed by
 * `<companyId>:<userId>`, and the /api/notifications/stream route forwards it at once.
 */
export const liveNotifications = new EventEmitter();
liveNotifications.setMaxListeners(0);

const MOBILE_UA = /Mobi|Android|iPhone|iPad/i;

/* -------------------------------------------------------------------- settings */

/** Whether a kind is available to a role, and its effective app/push setting for this person. */
export function resolvePrefs(role: string, prefs: Prefs) {
  return (Object.keys(NOTIFY_KINDS) as NotifyKind[]).flatMap((kind) => {
    const k = NOTIFY_KINDS[kind];
    if (k.roles && !(k.roles as readonly string[]).includes(role)) return [];
    const on = k.defaultOn ? (k.defaultOn as readonly string[]).includes(role) : true;
    const p = prefs?.[kind] ?? {};
    const devices = (k.devices ?? "all") as NotifyDevices;
    return [{ kind, label: k.label, help: k.help, app: p.app ?? on, push: p.push ?? on, devices, deviceLabel: NOTIFY_DEVICE_LABELS[devices] }];
  });
}

/** The server's Web Push key pair: from the environment, else generated once and kept in the database. */
let vapidCache: VapidKeys | null = null;
export async function getVapid(): Promise<VapidKeys> {
  if (vapidCache) return vapidCache;
  const subject = process.env.VAPID_SUBJECT || `mailto:${process.env.MAIL_FROM || "notifications@mycmms.co.uk"}`;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_JWK) {
    vapidCache = { publicKey: process.env.VAPID_PUBLIC_KEY, privateJwk: JSON.parse(process.env.VAPID_PRIVATE_JWK), subject };
    return vapidCache;
  }
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "vapid"));
  if (row) {
    vapidCache = { ...JSON.parse(row.value), subject };
    return vapidCache!;
  }
  const keys = generateVapidKeys(subject);
  await db.insert(appSettings).values({ key: "vapid", value: JSON.stringify({ publicKey: keys.publicKey, privateJwk: keys.privateJwk }) })
    .onConflictDoNothing();
  // Another process may have won the race: always use what's stored.
  const [stored] = await db.select().from(appSettings).where(eq(appSettings.key, "vapid"));
  vapidCache = { ...JSON.parse(stored.value), subject };
  return vapidCache!;
}

/* -------------------------------------------------------------------- sending */

async function recipients(companyId: number, where: { ids?: number[]; roles?: readonly string[] }): Promise<Recipient[]> {
  const conds = [eq(users.companyId, companyId)];
  if (where.ids) { if (!where.ids.length) return []; conds.push(inArray(users.id, where.ids)); }
  if (where.roles) conds.push(inArray(users.role, [...where.roles]));
  return db.select({ id: users.id, name: users.name, role: users.role, notifyPrefs: users.notifyPrefs }).from(users).where(and(...conds));
}

/** Notifies people (never the person who caused it). Safe to call without awaiting. */
export async function notify(companyId: number, to: { ids?: number[]; roles?: readonly string[] }, msg: NotifyMessage, exceptUserId?: number | null) {
  try {
    const people = (await recipients(companyId, to)).filter((u) => u.id !== exceptUserId);
    const appTo: number[] = [], pushTo: number[] = [];
    for (const u of people) {
      const p = resolvePrefs(u.role, u.notifyPrefs ?? {}).find((x) => x.kind === msg.kind);
      if (!p) continue;
      if (p.app) appTo.push(u.id);
      if (p.push) pushTo.push(u.id);
    }
    if (appTo.length) {
      const rows = await db.insert(notifications).values(appTo.map((userId) => ({
        companyId, userId, kind: msg.kind, title: msg.title.slice(0, 200), body: msg.body?.slice(0, 1000) ?? null, link: msg.link ?? null,
      }))).returning({ id: notifications.id, userId: notifications.userId });
      for (const row of rows) liveNotifications.emit(`${companyId}:${row.userId}`, { id: row.id, kind: msg.kind, title: msg.title, body: msg.body ?? null, urgent: !!msg.urgent });
    }
    if (pushTo.length) await pushToUsers(companyId, pushTo, msg);
  } catch (err) {
    console.error(`[notify] ${msg.kind} failed:`, (err as Error).message);
  }
}

/** Desktop links → the matching mobile screen, for pushes to phones and taps in the mobile app. */
export function mobileLink(link: string | null | undefined): string {
  if (!link) return "/m";
  const job = link.match(/^\/jobs\/([^/?#]+)/);
  if (job) return `/m/job/${job[1]}`;
  if (link.startsWith("/request-portal")) return "/m/requests";
  if (link.startsWith("/inventory")) return "/m/stock?low=1";
  if (link.startsWith("/reports")) return "/m";
  if (link.startsWith("/stock-take")) return "/m/stores";
  return link.startsWith("/m") ? link : "/m";
}

/** Daily digests replace yesterday's on the lock screen rather than stacking up. */
const REPLACING_TAGS = new Set<NotifyKind>(["stock_daily", "job_overdue", "util_daily", "team_daily", "cycle_count", "audit_overdue"]);

async function pushToUsers(companyId: number, userIds: number[], msg: NotifyMessage) {
  const devices = (NOTIFY_KINDS[msg.kind].devices ?? "all") as NotifyDevices;
  const subs = (await db.select().from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.companyId, companyId), inArray(pushSubscriptions.userId, userIds))))
    // Phone alerts go to phones and desktop alerts to desktop browsers (the bell shows both everywhere).
    .filter((s) => devices === "all" || (devices === "mobile") === MOBILE_UA.test(s.userAgent ?? ""));
  if (!subs.length) return;
  const keys = await getVapid();
  await Promise.all(subs.map(async (s) => {
    const link = s.userAgent && MOBILE_UA.test(s.userAgent) ? mobileLink(msg.link) : (msg.link ?? "/");
    const result = await sendPush(s, {
      title: msg.title, body: msg.body ?? "", link, urgent: !!msg.urgent,
      tag: msg.tag ?? (REPLACING_TAGS.has(msg.kind) ? msg.kind : undefined),
    }, keys);
    if (result === "gone") await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
    else if (result === "ok") await db.update(pushSubscriptions).set({ lastOkAt: new Date() }).where(eq(pushSubscriptions.id, s.id));
  }));
}

export async function sendTestPush(companyId: number, userId: number) {
  const subs = await db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.companyId, companyId), eq(pushSubscriptions.userId, userId)));
  if (!subs.length) return { devices: 0, delivered: 0 };
  const keys = await getVapid();
  let delivered = 0;
  for (const s of subs) {
    const r = await sendPush(s, { title: "CMMSHub notifications are on", body: "This is a test. You'll get alerts like this on this device.", link: s.userAgent && MOBILE_UA.test(s.userAgent) ? "/m" : "/", tag: "test" }, keys);
    if (r === "ok") delivered++;
    if (r === "gone") await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
  }
  return { devices: subs.length, delivered };
}

/* -------------------------------------------------------------------- events */

const LEAD_ROLES = NOTIFY_KINDS.request_new.roles;

async function userIdByName(companyId: number, name: string | null | undefined) {
  if (!name?.trim()) return null;
  const [u] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.companyId, companyId), sql`lower(trim(${users.name})) = ${name.trim().toLowerCase()}`));
  return u?.id ?? null;
}

type JobLike = { id: string; title: string; priority?: string | null; type?: string | null; assetId?: string | null; assigneeId?: number | null };
const jobLine = (j: JobLike) => [j.type, j.priority, j.assetId].filter(Boolean).join(" · ");

export function onRequestSubmitted(companyId: number, r: { id: string; title: string; urgency: string; assetId?: string | null; area?: string | null; requestedBy: string; description?: string | null }, actorId?: number | null) {
  const stopped = /^LINE STOPPED/i.test(r.description ?? "");
  void notify(companyId, { roles: LEAD_ROLES }, {
    kind: "request_new",
    urgent: stopped || r.urgency === "High",
    title: `${stopped ? "LINE STOPPED" : r.urgency === "High" ? "Urgent request" : "New request"}: ${r.title}`,
    body: [r.id, r.assetId ?? r.area, `from ${r.requestedBy}`, r.urgency !== "High" ? `${r.urgency} urgency` : null].filter(Boolean).join(" · "),
    link: "/request-portal",
  }, actorId);
}

export function onJobAssigned(companyId: number, job: JobLike, actorId?: number | null) {
  if (!job.assigneeId) return;
  void notify(companyId, { ids: [job.assigneeId] }, {
    kind: "job_assigned", title: `Assigned to you: ${job.title}`, body: [job.id, jobLine(job)].filter(Boolean).join(" · "), link: `/jobs/${encodeURIComponent(job.id)}`,
  }, actorId);
}

/** A new job: tell the assignee, or the leads if nobody has it. */
export function onJobCreated(companyId: number, job: JobLike & { status?: string | null }, actorId?: number | null) {
  if (job.status === "Completed") return;
  if (job.type === "Breakdown" && (job.priority === "Critical" || job.priority === "High")) {
    void notify(companyId, { roles: LEAD_ROLES }, {
      kind: "breakdown", urgent: job.priority === "Critical",
      title: `${job.priority} breakdown: ${job.title}`,
      body: [job.id, job.assetId, job.assigneeId ? null : "nobody assigned yet"].filter(Boolean).join(" · "),
      link: `/jobs/${encodeURIComponent(job.id)}`,
    }, actorId);
  }
  if (job.assigneeId) return onJobAssigned(companyId, job, actorId);
  void notify(companyId, { roles: LEAD_ROLES }, {
    kind: "job_unassigned", title: `New job needs assigning: ${job.title}`, body: [job.id, jobLine(job)].filter(Boolean).join(" · "), link: `/jobs/${encodeURIComponent(job.id)}`,
  }, actorId);
}

export async function onRequestConverted(companyId: number, r: { id: string; title: string; requestedBy: string }, job: JobLike, actorId?: number | null) {
  const requester = await userIdByName(companyId, r.requestedBy);
  if (requester) {
    void notify(companyId, { ids: [requester] }, {
      kind: "request_update", title: `Your request is now job ${job.id}`, body: r.title, link: `/jobs/${encodeURIComponent(job.id)}`,
    }, actorId);
  }
  onJobAssigned(companyId, job, actorId);
}

export async function onRequestRejected(companyId: number, r: { id: string; title: string; requestedBy: string; rejectionReason?: string | null }, actorId?: number | null) {
  const requester = await userIdByName(companyId, r.requestedBy);
  if (!requester) return;
  void notify(companyId, { ids: [requester] }, {
    kind: "request_update", title: `Request not actioned: ${r.title}`, body: [r.id, r.rejectionReason].filter(Boolean).join(" · "), link: "/request-portal",
  }, actorId);
}

/** A supplier was added: tell everyone who can approve it (Procurement users and Admins). */
export async function onSupplierAdded(companyId: number, s: { id: string; name: string; createdBy?: string | null }, actorId?: number | null) {
  const approvers = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.companyId, companyId), sql`(${users.procurement} = true or ${users.role} in ('Admin', 'PlatformAdmin'))`));
  if (!approvers.length) return;
  void notify(companyId, { ids: approvers.map((u) => u.id) }, {
    kind: "supplier_approval", title: `Supplier awaiting approval: ${s.name}`,
    body: [s.id, s.createdBy ? `added by ${s.createdBy}` : null].filter(Boolean).join(" · "), link: "/suppliers?status=Pending",
  }, actorId);
}

/**
 * A job was completed: a fixed breakdown tells the leads how long it was down, and whoever
 * raised the request behind it hears that it's done.
 */
export async function onJobCompleted(companyId: number, job: JobLike & { createdAt: Date; completedAt?: Date | null }, actorId?: number | null) {
  try {
    if (job.type === "Breakdown") {
      const hours = ((job.completedAt ?? new Date()).getTime() - job.createdAt.getTime()) / 3_600_000;
      const down = hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `${Math.round(hours * 10) / 10} h` : `${Math.round(hours / 24)} days`;
      void notify(companyId, { roles: LEAD_ROLES }, {
        kind: "breakdown", title: `Breakdown fixed: ${job.title}`,
        body: [job.id, job.assetId, `${down} from raised to fixed`].filter(Boolean).join(" · "),
        link: `/jobs/${encodeURIComponent(job.id)}`,
      }, actorId);
    }
    const reqs = await db.select({ id: maintenanceRequests.id, title: maintenanceRequests.title, requestedBy: maintenanceRequests.requestedBy })
      .from(maintenanceRequests).where(and(eq(maintenanceRequests.companyId, companyId), eq(maintenanceRequests.jobId, job.id)));
    for (const r of reqs) {
      const id = await userIdByName(companyId, r.requestedBy);
      if (!id) continue;
      void notify(companyId, { ids: [id] }, {
        kind: "request_update", title: `Fixed: ${r.title}`, body: `Your request ${r.id} was completed as job ${job.id}.`,
        link: `/jobs/${encodeURIComponent(job.id)}`,
      }, actorId);
    }
  } catch (err) {
    console.error("[notify] job completed:", (err as Error).message);
  }
}

/* -------------------------------------------------------------------- low stock, as it happens */

const stockAlerted = new Map<string, { level: "low" | "out"; at: number }>();
const STOCK_REALERT_MS = 12 * 3_600_000;

/**
 * Called by the stock ledger when a movement takes a part down to its minimum or to zero.
 * Waits a moment and re-reads the part, so a movement that was rolled back sends nothing,
 * and alerts once per part per level (low, then out) every 12 hours at most.
 */
export function queueStockCheck(companyId: number, partId: string, storeRoomId: string | null = null) {
  setTimeout(() => {
    void (async () => {
      const [part] = await db.select({ id: inventory.id, name: inventory.name, stock: inventory.stock, minStock: inventory.minStock, unit: inventory.unit, reorderQty: inventory.reorderQty })
        .from(inventory).where(and(eq(inventory.companyId, companyId), eq(inventory.id, partId)));
      if (!part) return;
      // In a store room, that room's stock and minimum count, and the alert names the room.
      let p = part;
      let where = "";
      if (storeRoomId) {
        const [room] = await db.select({ stock: partStock.stock, minStock: partStock.minStock, reorderQty: partStock.reorderQty, name: storeRooms.name })
          .from(partStock).innerJoin(storeRooms, and(eq(storeRooms.companyId, partStock.companyId), eq(storeRooms.id, partStock.storeRoomId)))
          .where(and(eq(partStock.companyId, companyId), eq(partStock.partId, partId), eq(partStock.storeRoomId, storeRoomId)));
        if (!room) return;
        p = { ...part, stock: room.stock, minStock: room.minStock, reorderQty: room.reorderQty };
        where = room.name;
      }
      const level = p.stock <= 0 ? "out" : p.minStock > 0 && p.stock <= p.minStock ? "low" : null;
      const key = `${companyId}:${partId}:${storeRoomId ?? ""}`;
      if (!level) { stockAlerted.delete(key); return; }
      const last = stockAlerted.get(key);
      if (last && last.level === level && Date.now() - last.at < STOCK_REALERT_MS) return;
      stockAlerted.set(key, { level, at: Date.now() });
      await notify(companyId, { roles: LEAD_ROLES }, {
        kind: "stock_low", urgent: level === "out",
        title: `${level === "out" ? "Out of stock" : "Low stock"}: ${p.name}${where ? ` (${where})` : ""}`,
        body: [p.id, `${p.stock} ${p.unit ?? ""} left`.replace(/\s+left/, " left"), p.minStock > 0 ? `minimum ${p.minStock}` : null, p.reorderQty ? `reorder ${p.reorderQty}` : null].filter(Boolean).join(" · "),
        link: `/inventory?stock=low&q=${encodeURIComponent(p.id)}`,
        tag: `stock_low:${p.id}:${storeRoomId ?? ""}`,
      });
    })().catch((err) => console.error("[notify] stock check:", (err as Error).message));
  }, 2000).unref?.();
}

/* -------------------------------------------------------------------- morning: overdue jobs */

export async function sendOverdueDigest(companyId: number, today: string) {
  const overdue = await db.select({ id: jobs.id, title: jobs.title, type: jobs.type, assigneeId: jobs.assigneeId, dueDate: jobs.dueDate })
    .from(jobs).where(and(eq(jobs.companyId, companyId), ne(jobs.status, "Completed"), sql`${jobs.dueDate} is not null and left(${jobs.dueDate}::text, 10) < ${today}`));
  if (!overdue.length) return 0;
  const byPerson = new Map<number, typeof overdue>();
  for (const j of overdue) if (j.assigneeId) byPerson.set(j.assigneeId, [...(byPerson.get(j.assigneeId) ?? []), j]);
  for (const [userId, list] of Array.from(byPerson)) {
    await notify(companyId, { ids: [userId] }, {
      kind: "job_overdue",
      title: list.length === 1 ? `1 job overdue: ${list[0].title}` : `${list.length} of your jobs are overdue`,
      body: list.slice(0, 4).map((j) => `${j.id} ${j.title}`).join(" · ") + (list.length > 4 ? ` and ${list.length - 4} more` : ""),
      link: "/jobs?status=Overdue",
    });
  }
  const pm = overdue.filter((j) => j.type === "Planned").length;
  const bd = overdue.filter((j) => j.type === "Breakdown").length;
  const unassigned = overdue.filter((j) => !j.assigneeId).length;
  await notify(companyId, { roles: LEAD_ROLES }, {
    kind: "job_overdue",
    title: `Team: ${overdue.length} job${overdue.length === 1 ? "" : "s"} overdue`,
    body: [pm ? `${pm} PM` : null, bd ? `${bd} breakdown` : null, overdue.length - pm - bd ? `${overdue.length - pm - bd} other` : null, unassigned ? `${unassigned} unassigned` : null].filter(Boolean).join(" · "),
    link: "/jobs?status=Overdue",
  });
  return overdue.length;
}

/* -------------------------------------------------------------------- end of day: utilisation recap */

const pctText = (u: number | null) => (u === null ? "no shift" : `${Math.round(u * 100)}%`);
const hrs = (n: number) => `${Math.round(n * 10) / 10} h`;

export async function sendDayRecap(companyId: number, today: string) {
  const { engineeringKpis } = await import("../kpi/kpis");
  const k = await engineeringKpis(companyId, today, today, "Admin");
  const done = await db.select({ assigneeId: jobs.assigneeId, type: jobs.type }).from(jobs)
    .where(and(eq(jobs.companyId, companyId), sql`(${jobs.completedAt} at time zone 'Europe/London')::date = ${today}::date`));
  const raised = await db.select({ type: jobs.type }).from(jobs)
    .where(and(eq(jobs.companyId, companyId), sql`(${jobs.createdAt} at time zone 'Europe/London')::date = ${today}::date`));
  const engineers = k.utilisation.engineers.filter((e) => e.available > 0 || e.booked > 0);
  if (!engineers.length && !done.length) return false; // a day nobody worked: say nothing

  for (const e of engineers) {
    const mine = done.filter((j) => j.assigneeId === e.userId).length;
    await notify(companyId, { ids: [e.userId] }, {
      kind: "util_daily",
      title: `Your day: ${hrs(e.booked)} booked (${pctText(e.utilisation)})`,
      body: [e.available > 0 ? `of ${hrs(e.available)} on shift` : "no shift today", `${mine} job${mine === 1 ? "" : "s"} completed`,
        e.booked > 0 ? `${hrs(e.planned)} planned, ${hrs(e.reactive)} reactive` : "no hours booked yet – book them before you go"].join(" · "),
      link: "/m/me",
    });
  }
  const team = k.utilisation.team;
  const overdue = k.kpis.find((x) => x.key === "overdue")?.value ?? 0;
  const pmDone = done.filter((j) => j.type === "Planned").length;
  const breakdowns = raised.filter((j) => j.type === "Breakdown").length;
  const low = engineers.filter((e) => e.available > 0 && e.booked === 0).map((e) => e.name.split(" ")[0]);
  await notify(companyId, { roles: LEAD_ROLES }, {
    kind: "team_daily",
    title: `Team today: ${pctText(team.utilisation)} utilisation`,
    body: [`${hrs(team.booked)} of ${hrs(team.available)} booked`, `${done.length} jobs done (${pmDone} PM)`,
      `${breakdowns} breakdown${breakdowns === 1 ? "" : "s"} raised`, `${overdue} overdue`,
      low.length ? `no hours booked: ${low.slice(0, 4).join(", ")}${low.length > 4 ? "…" : ""}` : null].filter(Boolean).join(" · "),
    link: "/reports",
  });
  return true;
}

/* -------------------------------------------------------------------- daily: overdue audits and cycle counts, until acknowledged */

const fmtUk = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Each person with overdue audits or cycle counts they haven't acknowledged gets a reminder. */
export async function sendOverdueReminders(companyId: number) {
  const { reminders } = await import("../reminders");
  const people = await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.companyId, companyId));
  let sent = 0;
  for (const who of people) {
    for (const r of await reminders(companyId, who)) {
      if (r.unacknowledged === 0) continue;
      const oldest = r.oldest ? `oldest due ${fmtUk(r.oldest)}` : null;
      if (r.kind === "audits") {
        await notify(companyId, { ids: [who.id] }, {
          kind: "audit_overdue",
          title: `${r.total} asset audit${r.total === 1 ? "" : "s"} overdue`,
          body: [r.items.slice(0, 3).map((i) => i.label).join(", ") + (r.total > 3 ? ` and ${r.total - 3} more` : ""), oldest, "Acknowledge to stop these reminders"].filter(Boolean).join(" · "),
          link: r.link,
        });
      } else {
        await notify(companyId, { ids: [who.id] }, {
          kind: "cycle_count",
          title: `${r.total} bin${r.total === 1 ? "" : "s"} overdue a cycle count`,
          body: [r.never ? `${r.never} never counted` : null, oldest, "Acknowledge to stop these reminders"].filter(Boolean).join(" · "),
          link: r.link,
        });
      }
      sent++;
    }
  }
  return sent;
}

/* -------------------------------------------------------------------- daily stock summary */

export async function stockSummary(companyId: number) {
  const rows = await db.select({ id: inventory.id, name: inventory.name, stock: inventory.stock, minStock: inventory.minStock, unit: inventory.unit })
    .from(inventory).where(and(eq(inventory.companyId, companyId), sql`(${inventory.stock} <= 0 OR (${inventory.minStock} > 0 AND ${inventory.stock} <= ${inventory.minStock}))`));
  const out = rows.filter((r) => r.stock <= 0).sort((a, b) => a.name.localeCompare(b.name));
  const low = rows.filter((r) => r.stock > 0).sort((a, b) => a.stock / Math.max(1, a.minStock) - b.stock / Math.max(1, b.minStock));
  return { out, low };
}

export async function sendStockSummary(companyId: number) {
  const { out, low } = await stockSummary(companyId);
  if (!out.length && !low.length) return { out: 0, low: 0, sent: false };
  const names = [...out.map((p) => `${p.name} (none)`), ...low.map((p) => `${p.name} (${p.stock}/${p.minStock})`)];
  const head = [out.length ? `${out.length} out of stock` : null, low.length ? `${low.length} low` : null].filter(Boolean).join(", ");
  await notify(companyId, {}, {
    kind: "stock_daily",
    title: `Stock: ${head}`,
    body: names.slice(0, 6).join(", ") + (names.length > 6 ? ` and ${names.length - 6} more` : ""),
    link: "/inventory",
  });
  return { out: out.length, low: low.length, sent: true };
}

const ukParts = () => {
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(now));
  return { date, hour };
};

/** Once per company per day, from 07:00 UK time; the run table makes it safe across restarts. */
/** Claims a once-per-day run for a company; false if it has already run today. */
async function claim(companyId: number, kind: string, date: string) {
  const rows = await db.insert(notificationRuns).values({ companyId, kind, runDate: date }).onConflictDoNothing().returning();
  return rows.length > 0;
}

async function dailyTick() {
  const { date, hour } = ukParts();
  if (hour < STOCK_DIGEST_HOUR) return;
  const all = await db.select({ id: companies.id }).from(companies);
  const weekday = !["Sat", "Sun"].includes(new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/London" }).format(new Date()));
  for (const c of all) {
    if (await claim(c.id, "job_overdue", date)) {
      await sendOverdueDigest(c.id, date).catch((err) => console.error("[notify] overdue digest failed:", err.message));
    }
    // Overdue asset audits and cycle counts: every morning until each person acknowledges them.
    if (await claim(c.id, "overdue_reminders", date)) {
      await sendOverdueReminders(c.id).catch((err) => console.error("[notify] overdue reminders failed:", err.message));
    }
    if (weekday && hour >= DAY_RECAP_HOUR && await claim(c.id, "day_recap", date)) {
      await sendDayRecap(c.id, date).catch((err) => console.error("[notify] day recap failed:", err.message));
    }
    const claimed = await db.insert(notificationRuns).values({ companyId: c.id, kind: "stock_daily", runDate: date })
      .onConflictDoNothing().returning();
    if (!claimed.length) continue;
    const r = await sendStockSummary(c.id).catch((err) => { console.error("[notify] stock summary failed:", err.message); return null; });
    if (r?.sent) console.log(`[notify] stock summary for company ${c.id}: ${r.out} out, ${r.low} low`);
  }
  // Keep the bell tidy: read notifications older than 90 days go.
  await db.delete(notifications).where(and(lt(notifications.createdAt, sql`now() - interval '90 days'`), sql`${notifications.readAt} is not null`));
}

let started = false;
export function startNotificationScheduler() {
  if (started || process.env.NOTIFY_SCHEDULER === "off") return;
  started = true;
  const run = () => dailyTick().catch((err) => console.error("[notify] scheduler:", err.message));
  setTimeout(run, 30_000);
  setInterval(run, 5 * 60_000).unref();
}

/* -------------------------------------------------------------------- reading */

export async function listNotifications(companyId: number, userId: number, limit = 40) {
  const [items, [{ unread }]] = await Promise.all([
    db.select().from(notifications).where(and(eq(notifications.companyId, companyId), eq(notifications.userId, userId)))
      .orderBy(desc(notifications.createdAt)).limit(limit),
    db.select({ unread: sql<number>`count(*)::int` }).from(notifications)
      .where(and(eq(notifications.companyId, companyId), eq(notifications.userId, userId), isNull(notifications.readAt))),
  ]);
  return { unread, items: items.map((n) => ({ ...n, mobileLink: mobileLink(n.link) })) };
}

export async function unreadCount(companyId: number, userId: number) {
  const [{ unread }] = await db.select({ unread: sql<number>`count(*)::int` }).from(notifications)
    .where(and(eq(notifications.companyId, companyId), eq(notifications.userId, userId), isNull(notifications.readAt)));
  return unread;
}

export async function markRead(companyId: number, userId: number, id?: number) {
  const conds = [eq(notifications.companyId, companyId), eq(notifications.userId, userId), isNull(notifications.readAt)];
  if (id) conds.push(eq(notifications.id, id));
  await db.update(notifications).set({ readAt: new Date() }).where(and(...conds));
}

