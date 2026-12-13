/** Builds the scheduled email for a saved Report Designer report. */
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { escapeHtml } from "../email";
import { companies, customReportParamsSchema, savedReports } from "@shared/schema";
import { runReport, type ReportColumn } from "./designer";

const MAX_ROWS = 100;
const FREQUENCY_LABEL: Record<string, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

function cell(v: unknown, col: ReportColumn) {
  if (v === null || v === undefined || v === "") return "–";
  if (col.type === "money") return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(v));
  if (col.type === "date" && /^\d{4}-\d{2}-\d{2}/.test(String(v))) {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${String(v).slice(0, 10)}T12:00:00Z`));
  }
  if (typeof v === "number") return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(v);
  return String(v);
}

export async function buildCustomReportEmail(companyId: number, rawParams: unknown, frequency: string) {
  const params = customReportParamsSchema.parse(rawParams);
  const [[company], [saved]] = await Promise.all([
    db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)),
    db.select().from(savedReports).where(and(eq(savedReports.companyId, companyId), eq(savedReports.id, params.savedReportId))),
  ]);
  const appUrl = (process.env.APP_URL || "https://cmmshub.co.uk").replace(/\/+$/, "");
  const companyName = company?.name ?? "Your company";
  const today = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(new Date());
  if (!saved) {
    const title = `${params.label ?? "Scheduled report"} – ${companyName}`;
    const msg = "This scheduled report's saved report has been deleted. Remove the schedule or choose another report.";
    return { subject: `${title} (${today})`, html: `<p>${escapeHtml(msg)}</p>`, text: msg };
  }
  // Scheduled emails go to people a manager chose, so values are included (as for other reports).
  const r = await runReport(companyId, saved.spec, { showCost: true });
  const title = `${FREQUENCY_LABEL[frequency] ?? ""} report: ${saved.name}`.trim();
  const rows = r.rows.slice(0, MAX_ROWS);
  const th = "padding:6px 10px 6px 0;border-bottom:1px solid #eee;text-align:left;color:#555;font-weight:600";
  const td = "padding:6px 10px 6px 0;border-bottom:1px solid #eee;text-align:left;vertical-align:top";
  const table = rows.length === 0 ? `<p>No results for this period.</p>`
    : `<table style="border-collapse:collapse;font-size:13px;width:100%"><tr>${r.columns.map((c) => `<th style="${th}">${escapeHtml(c.label)}</th>`).join("")}</tr>`
      + rows.map((row) => `<tr>${r.columns.map((c) => `<td style="${td}${["number", "money"].includes(c.type) ? ";text-align:right" : ""}">${escapeHtml(cell(row[c.key], c))}</td>`).join("")}</tr>`).join("")
      + `</table>`;
  const more = r.totalRows > rows.length ? `<p style="font-size:13px">Showing ${rows.length} of ${r.totalRows}. Open the report for the rest.</p>` : "";
  const link = `${appUrl}/reports?tab=designer&report=${saved.id}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:900px">
<p style="margin:0 0 14px;font:800 18px/1 Arial,sans-serif;letter-spacing:0.5px"><span style="color:#1E2B5F">CMMS</span><span style="color:#F28C28">HUB</span></p>
<h1 style="font-size:20px;margin:0 0 4px;color:#1E2B5F">${escapeHtml(title)}</h1>
<p style="margin:0;color:#555;font-size:13px">${escapeHtml(companyName)} · ${escapeHtml(today)}</p>
<p style="font-size:13px;color:#555">${escapeHtml(r.description)}${saved.description ? ` · ${escapeHtml(saved.description)}` : ""}</p>
${table}
${more}
<p style="margin-top:20px;font-size:14px"><a href="${escapeHtml(link)}" style="color:#1d4ed8">Open the report</a></p>
<p style="font-size:12px;color:#777">You get this because a manager at ${escapeHtml(companyName)} added you to a scheduled CMMSHub report.</p>
</div>`;
  const text = [title, `${companyName} · ${today}`, r.description, "",
    r.columns.map((c) => c.label).join(" | "),
    ...rows.map((row) => r.columns.map((c) => cell(row[c.key], c)).join(" | ")),
    r.totalRows > rows.length ? `Showing ${rows.length} of ${r.totalRows}.` : "", "", `Open the report: ${link}`].join("\n");
  return { subject: `${title} (${today})`, html, text };
}
