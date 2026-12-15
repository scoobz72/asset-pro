/**
 * Menu counters: how many items are new in each section since the person last opened it.
 * Their own items don't count. The first time someone is seen, every section starts at 0.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { menuSeen } from "@shared/schema";

export const MENU_SECTIONS = ["requests", "jobs", "ppm", "purchase-orders", "invoices", "transactions"] as const;
export type MenuSection = (typeof MENU_SECTIONS)[number];

/** One count per section: items after `since`, not made by this person. */
function countSql(section: MenuSection, companyId: number, since: Date, user: { id: number; name: string }) {
  switch (section) {
    case "requests":
      return sql`select count(*)::int as n from maintenance_requests where company_id = ${companyId} and created_at > ${since} and requested_by is distinct from ${user.name}`;
    case "jobs":
      return sql`select count(*)::int as n from jobs where company_id = ${companyId} and created_at > ${since}`;
    case "ppm":
      // PM jobs raised by a PPM schedule.
      return sql`select count(*)::int as n from jobs where company_id = ${companyId} and pm_schedule_id is not null and created_at > ${since}`;
    case "purchase-orders":
      // Raised, or submitted for approval, by someone else.
      return sql`select count(*)::int as n from purchase_orders where company_id = ${companyId}
        and (created_at > ${since} or submitted_at > ${since}) and created_by_id is distinct from ${user.id}`;
    case "invoices":
      return sql`select count(*)::int as n from supplier_invoices where company_id = ${companyId} and entered_at > ${since} and entered_by is distinct from ${user.name}`;
    case "transactions":
      return sql`select count(*)::int as n from stock_transactions where company_id = ${companyId} and created_at > ${since} and user_id is distinct from ${user.name}`;
  }
}

export async function menuCounts(companyId: number, user: { id: number; name: string }): Promise<Record<MenuSection, number>> {
  const seen = await db.select().from(menuSeen).where(and(eq(menuSeen.companyId, companyId), eq(menuSeen.userId, user.id)));
  const at = new Map(seen.map((s) => [s.section, s.seenAt]));
  const missing = MENU_SECTIONS.filter((s) => !at.has(s));
  if (missing.length) {
    const now = new Date();
    await db.insert(menuSeen).values(missing.map((section) => ({ companyId, userId: user.id, section, seenAt: now }))).onConflictDoNothing();
    for (const s of missing) at.set(s, now);
  }
  const out = {} as Record<MenuSection, number>;
  await Promise.all(MENU_SECTIONS.map(async (section) => {
    const result = await db.execute(countSql(section, companyId, at.get(section)!, user));
    const row = ((result as any).rows ?? result)[0] as { n: number } | undefined;
    out[section] = Number(row?.n ?? 0);
  }));
  return out;
}

export async function markSeen(companyId: number, userId: number, section: MenuSection) {
  await db.insert(menuSeen).values({ companyId, userId, section, seenAt: new Date() })
    .onConflictDoUpdate({ target: [menuSeen.companyId, menuSeen.userId, menuSeen.section], set: { seenAt: new Date() } });
}
