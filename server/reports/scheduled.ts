/**
 * Scheduled dashboard report emails.
 *
 * Each schedule is sent at 08:00 UK time (or the first check after it): every day,
 * every Monday, or on the 1st of the month. A notification_runs row per schedule and
 * day ("report:<id>") makes sure it is sent at most once a day, even across restarts.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { escapeHtml, sendEmail } from "../email";
import { stockSummary } from "../notify";
import { buildAssetReportEmail } from "./assetReportEmail";
import { buildCustomReportEmail } from "./customReportEmail";
import {
  assets, companies, notificationRuns, reportSchedules,
  type ReportSchedule,
} from "@shared/schema";

export const REPORT_HOUR = 8;
const MAX_LIST = 20;

function ukNow() {
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now); // YYYY-MM-DD
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(now));
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/London" }).format(now);
  return { date, hour, weekday, dayOfMonth: Number(date.slice(8, 10)) };
}

function ukDate(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);
}

export function isDue(frequency: string, now: { weekday: string; dayOfMonth: number }): boolean {
  if (frequency === "daily") return true;
  if (frequency === "weekly") return now.weekday === "Mon";
  if (frequency === "monthly") return now.dayOfMonth === 1;
  return false;
}

const FREQUENCY_LABEL: Record<string, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

/** Builds the report email for one company. */
export async function buildReport(companyId: number, sections: string[], frequency: string) {
  const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
  const summary = await storage.getDashboardSummary(companyId);
  const appUrl = (process.env.APP_URL || "https://cmmshub.co.uk").replace(/\/+$/, "");
  const companyName = company?.name ?? "Your company";
  const today = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(new Date());
  const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

  const html: string[] = [];
  const text: string[] = [];
  const h2 = (t: string) => {
    html.push(`<h2 style="font-size:16px;margin:24px 0 8px;color:#1E2B5F">${escapeHtml(t)}</h2>`);
    text.push("", t.toUpperCase());
  };
  const table = (rows: (string | number)[][], head?: string[]) => {
    const cell = "padding:6px 12px 6px 0;border-bottom:1px solid #eee;text-align:left;vertical-align:top";
    html.push(`<table style="border-collapse:collapse;font-size:14px;width:100%">`
      + (head ? `<tr>${head.map((h) => `<th style="${cell};color:#555;font-weight:600">${escapeHtml(h)}</th>`).join("")}</tr>` : "")
      + rows.map((r) => `<tr>${r.map((c) => `<td style="${cell}">${escapeHtml(String(c))}</td>`).join("")}</tr>`).join("")
      + `</table>`);
    if (head) text.push(head.join(" | "));
    for (const r of rows) text.push(r.join(" | "));
  };

  if (sections.includes("kpis")) {
    h2("Key performance indicators");
    table([
      ["Open jobs", summary.openJobs],
      ["Jobs opened (last 7 days)", `${summary.openedThisWeek} (${signed(summary.openedThisWeek - summary.openedLastWeek)} vs previous 7 days)`],
      ["Jobs completed (last 7 days)", `${summary.completedThisWeek} (${signed(summary.completedThisWeek - summary.completedLastWeek)} vs previous 7 days)`],
      ["Assets down or in maintenance", `${summary.assetsDown} of ${summary.assetsTotal}`],
      ["Parts below minimum stock", summary.lowStock],
      ["MTBF (median time between breakdowns)", summary.mtbfDays == null ? "Not enough data yet" : `${summary.mtbfDays} days`],
      ["MTTR (mean time to repair)", summary.mttrHours == null ? "Not enough data yet" : `${summary.mttrHours} hours`],
    ]);
  }

  if (sections.includes("trends")) {
    h2("Jobs opened and completed, last 7 days");
    table(summary.daily.map((d) => [d.day, d.opened, d.completed]), ["Day", "Opened", "Completed"]);
  }

  if (sections.includes("alerts")) {
    const down = await db.select({ id: assets.id, name: assets.name, status: assets.status })
      .from(assets)
      .where(and(eq(assets.companyId, companyId), inArray(assets.status, ["Down", "Maintenance"])))
      .orderBy(assets.name);
    h2(`Critical alerts: assets down or in maintenance (${down.length})`);
    if (down.length) {
      table(down.slice(0, MAX_LIST).map((a) => [a.id, a.name, a.status]), ["Asset", "Name", "Status"]);
      if (down.length > MAX_LIST) { html.push(`<p style="font-size:13px;color:#555">…and ${down.length - MAX_LIST} more.</p>`); text.push(`…and ${down.length - MAX_LIST} more.`); }
    } else {
      html.push(`<p style="font-size:14px">None.</p>`); text.push("None.");
    }

    const { out, low } = await stockSummary(companyId);
    const stock = [...out.map((p) => [p.id, p.name, "Out of stock", `0 / ${p.minStock}`]), ...low.map((p) => [p.id, p.name, "Low", `${p.stock} / ${p.minStock}`])];
    h2(`Low stock (${stock.length})`);
    if (stock.length) {
      table(stock.slice(0, MAX_LIST), ["Part", "Name", "Status", "Stock / min"]);
      if (stock.length > MAX_LIST) { html.push(`<p style="font-size:13px;color:#555">…and ${stock.length - MAX_LIST} more.</p>`); text.push(`…and ${stock.length - MAX_LIST} more.`); }
    } else {
      html.push(`<p style="font-size:14px">None.</p>`); text.push("None.");
    }
  }

  const title = `${FREQUENCY_LABEL[frequency] ?? ""} maintenance report – ${companyName}`.trim();
  const fullHtml = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:640px">
<p style="margin:0 0 14px;font:800 18px/1 Arial,sans-serif;letter-spacing:0.5px"><span style="color:#1E2B5F">CMMS</span><span style="color:#F28C28">HUB</span></p>
<h1 style="font-size:20px;margin:0 0 4px;color:#1E2B5F">${escapeHtml(title)}</h1>
<p style="margin:0;color:#555;font-size:13px">${escapeHtml(today)}</p>
${html.join("\n")}
<p style="margin-top:24px;font-size:14px"><a href="${escapeHtml(appUrl)}/" style="color:#1d4ed8">Open the dashboard</a></p>
<p style="font-size:12px;color:#777">You get this because a manager at ${escapeHtml(companyName)} added you to a scheduled CMMSHub report. Ask them to remove you, or reply to this email.</p>
</div>`;
  const fullText = [title, today, ...text, "", `Open the dashboard: ${appUrl}/`].join("\n");
  return { subject: `${title} (${today})`, html: fullHtml, text: fullText };
}

/** Sends one schedule now and records the outcome. */
export async function sendScheduledReport(schedule: ReportSchedule): Promise<{ ok: boolean; status: string }> {
  let status: string;
  let ok = false;
  try {
    if (!process.env.RESEND_API_KEY) {
      status = "Not sent: email is not set up on the server (RESEND_API_KEY)";
    } else {
      const report = schedule.reportType === "asset"
        ? await buildAssetReportEmail(schedule.companyId, schedule.params, schedule.sections, schedule.frequency)
        : schedule.reportType === "custom"
          ? await buildCustomReportEmail(schedule.companyId, schedule.params, schedule.frequency)
          : await buildReport(schedule.companyId, schedule.sections, schedule.frequency);
      let sent = 0;
      for (const to of schedule.recipients) {
        if (await sendEmail({ to, subject: report.subject, html: report.html, text: report.text })) sent++;
      }
      ok = sent === schedule.recipients.length;
      status = ok ? `Sent to ${sent} recipient${sent === 1 ? "" : "s"}` : `Sent to ${sent} of ${schedule.recipients.length}; see server log`;
    }
  } catch (err) {
    status = "Not sent: error building the report";
    console.error(`[reports] schedule ${schedule.id}:`, err instanceof Error ? err.message : err);
  }
  await db.update(reportSchedules)
    .set({ lastStatus: status, ...(ok ? { lastSentAt: new Date() } : {}) })
    .where(eq(reportSchedules.id, schedule.id));
  return { ok, status };
}

async function reportTick() {
  const now = ukNow();
  if (now.hour < REPORT_HOUR) return;
  const all = await db.select().from(reportSchedules);
  for (const s of all) {
    if (!isDue(s.frequency, now)) continue;
    // A schedule created today starts from its next due day, not straight away.
    if (ukDate(s.createdAt) === now.date) continue;
    const claimed = await db.insert(notificationRuns)
      .values({ companyId: s.companyId, kind: `report:${s.id}`, runDate: now.date })
      .onConflictDoNothing().returning();
    if (!claimed.length) continue;
    const r = await sendScheduledReport(s);
    console.log(`[reports] schedule ${s.id} (company ${s.companyId}, ${s.frequency}): ${r.status}`);
  }
}

let started = false;
export function startReportScheduler() {
  if (started || process.env.NOTIFY_SCHEDULER === "off") return;
  started = true;
  const run = () => reportTick().catch((err) => console.error("[reports] scheduler:", err instanceof Error ? err.message : err));
  setTimeout(run, 45_000);
  setInterval(run, 5 * 60_000).unref();
}
