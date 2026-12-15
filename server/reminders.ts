/**
 * Overdue reminders that stay until acknowledged: asset audits past their scheduled date, and
 * bins overdue (or never counted) for their inventory cycle check. Each person acknowledges for
 * themselves; acknowledging covers the items overdue at that moment, so a newly overdue item
 * brings the reminder back. Shown as a banner (desktop and mobile), a menu badge, and a daily
 * notification until acknowledged.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { assetAudits, assets, reminderAcks, TRIAGE_ROLES } from "@shared/schema";
import { cycleList } from "./stock/cycle";

export const REMINDER_KINDS = ["audits", "cycle"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];
type Person = { id: number; name: string; role: string };

const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
const isLead = (role: string) => (TRIAGE_ROLES as readonly string[]).includes(role);
const sameName = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

export type OverdueItem = { id: string; label: string; date: string | null };

/** Open audits past their scheduled date: Leads and above see all, others the ones assigned to them. */
async function overdueAudits(companyId: number, who: Person): Promise<OverdueItem[]> {
  const today = ukToday();
  const rows = await db.select({
    id: assetAudits.id, assetId: assetAudits.assetId, assetName: assets.name,
    scheduledDate: assetAudits.scheduledDate, assignedTo: assetAudits.assignedTo,
  }).from(assetAudits)
    .leftJoin(assets, and(eq(assets.companyId, assetAudits.companyId), eq(assets.id, assetAudits.assetId)))
    .where(and(eq(assetAudits.companyId, companyId), inArray(assetAudits.status, ["Pending", "Scheduled"])));
  return rows
    .filter((a) => a.scheduledDate && a.scheduledDate < today)
    .filter((a) => isLead(who.role) || sameName(a.assignedTo, who.name))
    .sort((a, b) => (a.scheduledDate ?? "").localeCompare(b.scheduledDate ?? ""))
    .map((a) => ({ id: a.id, label: `${a.assetName ?? a.assetId}${a.assignedTo ? ` (${a.assignedTo})` : ""}`, date: a.scheduledDate }));
}

/** Bins overdue or never counted, for Leads and above (who run the stock takes). */
async function overdueBins(companyId: number, who: Person): Promise<OverdueItem[]> {
  if (!isLead(who.role)) return [];
  return (await cycleList(companyId))
    .filter((b) => b.status === "Overdue" || b.status === "Never counted")
    .map((b) => ({ id: b.binId, label: `${b.binId} · ${b.storeRoomName}`, date: b.dueDate }));
}

export type Reminder = {
  kind: ReminderKind;
  /** Everything overdue now. */
  total: number;
  /** Overdue items this person hasn't acknowledged; the reminder shows while this is above 0. */
  unacknowledged: number;
  never: number;
  oldest: string | null;
  items: OverdueItem[];
  link: string;
};

export async function reminders(companyId: number, who: Person): Promise<Reminder[]> {
  const [audits, bins, acks] = await Promise.all([
    overdueAudits(companyId, who),
    overdueBins(companyId, who),
    db.select().from(reminderAcks).where(and(eq(reminderAcks.companyId, companyId), eq(reminderAcks.userId, who.id))),
  ]);
  const acked = new Map(acks.map((a) => [a.kind, new Set(a.ackedIds)]));
  const build = (kind: ReminderKind, items: OverdueItem[], link: string): Reminder => {
    const seen = acked.get(kind) ?? new Set<string>();
    const dated = items.map((i) => i.date).filter((d): d is string => !!d).sort();
    return {
      kind, total: items.length, unacknowledged: items.filter((i) => !seen.has(i.id)).length,
      never: items.filter((i) => !i.date).length, oldest: dated[0] ?? null, items: items.slice(0, 50), link,
    };
  };
  return [build("audits", audits, "/audits?status=overdue"), build("cycle", bins, "/stock-take?mode=cycle")];
}

/** Acknowledges everything overdue now for this person (the reminder returns for new ones). */
export async function acknowledge(companyId: number, who: Person, kind: ReminderKind) {
  const ids = (kind === "audits" ? await overdueAudits(companyId, who) : await overdueBins(companyId, who)).map((i) => i.id);
  await db.insert(reminderAcks).values({ companyId, userId: who.id, kind, ackedIds: ids, ackedAt: new Date() })
    .onConflictDoUpdate({ target: [reminderAcks.companyId, reminderAcks.userId, reminderAcks.kind], set: { ackedIds: ids, ackedAt: new Date() } });
}
