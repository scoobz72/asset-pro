/** Builds the scheduled asset report email (HTML and plain text). */
import { eq } from "drizzle-orm";
import { db } from "../db";
import { escapeHtml } from "../email";
import { assetReport } from "./assetReport";
import { assetReportScopeSchema, companies } from "@shared/schema";

const MAX_ROWS = 25;
const FREQUENCY_LABEL: Record<string, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

const gbp = (n: number | null | undefined) =>
  n === null || n === undefined ? "–" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
const ukDay = (ymd: string | null | undefined) => {
  if (!ymd) return "–";
  const d = new Date(`${ymd}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};
const num = (n: number | null | undefined, suffix = "") => (n === null || n === undefined ? "–" : `${n}${suffix}`);

export async function buildAssetReportEmail(companyId: number, rawParams: unknown, sections: string[], frequency: string) {
  const parsed = assetReportScopeSchema.safeParse(rawParams ?? {});
  const scope = parsed.success ? parsed.data : assetReportScopeSchema.parse({});
  const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
  const r = await assetReport(companyId, scope, { showCost: true });
  const appUrl = (process.env.APP_URL || "https://cmmshub.co.uk").replace(/\/+$/, "");
  const companyName = company?.name ?? "Your company";
  const today = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(new Date());
  const scopeLabel = scope.label || "All assets";

  const html: string[] = [];
  const text: string[] = [];
  const h2 = (t: string) => {
    html.push(`<h2 style="font-size:16px;margin:24px 0 8px;color:#1E2B5F">${escapeHtml(t)}</h2>`);
    text.push("", t.toUpperCase());
  };
  const para = (t: string) => { html.push(`<p style="font-size:14px;margin:4px 0">${escapeHtml(t)}</p>`); text.push(t); };
  const table = (head: string[], rows: (string | number)[][], highlight?: (i: number) => boolean) => {
    const cell = "padding:6px 10px 6px 0;border-bottom:1px solid #eee;text-align:left;vertical-align:top";
    html.push(`<table style="border-collapse:collapse;font-size:13px;width:100%">`
      + `<tr>${head.map((h) => `<th style="${cell};color:#555;font-weight:600">${escapeHtml(h)}</th>`).join("")}</tr>`
      + rows.map((row, i) => `<tr${highlight?.(i) ? ' style="background:#FEF3C7"' : ""}>${row.map((c) => `<td style="${cell}">${escapeHtml(String(c))}</td>`).join("")}</tr>`).join("")
      + `</table>`);
    text.push(head.join(" | "));
    for (const row of rows) text.push(row.join(" | "));
  };
  const more = (total: number) => { if (total > MAX_ROWS) para(`…and ${total - MAX_ROWS} more. Open the report for the full list.`); };

  para(`${scopeLabel} · last ${scope.months} month${scope.months === 1 ? "" : "s"} (${ukDay(r.from)} to ${ukDay(r.to)})`);

  if (sections.includes("summary")) {
    h2("Summary");
    table(["Measure", "Value"], [
      ["Assets covered", r.totals.assets],
      ["Breakdowns in the period", r.totals.breakdowns],
      ["Part replacements", `${r.totals.partReplacements} (${r.totals.partsQuantity} items)`],
      ["Value of parts replaced", gbp(r.totals.partsValue)],
      ["Breakdowns predicted in the next 30 days", r.totals.predictedBreakdowns30],
      ["Parts to order now", r.totals.partsToOrder],
    ]);
  }

  if (sections.includes("assets")) {
    const rows = r.assets.filter((a) => a.breakdownsAllTime > 0);
    h2("Breakdowns and predicted next breakdown");
    if (rows.length === 0) para("No breakdowns recorded on these assets.");
    else {
      table(["Asset", "Breakdowns", "MTBF", "MTTR", "Last", "Predicted next", "Confidence", "Parts value"],
        rows.slice(0, MAX_ROWS).map((a) => [
          `${a.name} (${a.assetId})`, a.breakdowns, num(a.mtbfDays, " days"), num(a.mttrHours, " h"), ukDay(a.lastBreakdown),
          a.predictedNextBreakdown ? `${ukDay(a.predictedNextBreakdown)}${a.predictedOverdue ? " (overdue)" : ""}` : "Not enough history",
          a.confidence ?? "–", gbp(a.partsValue),
        ]),
        (i) => rows[i].predictedOverdue);
      more(rows.length);
    }
  }

  if (sections.includes("parts")) {
    const rows = r.partsReplaced.filter((p) => p.timesReplaced > 0);
    h2("Parts replaced");
    if (rows.length === 0) para("No parts were issued to jobs on these assets in the period.");
    else {
      table(["Asset", "Part", "Times", "Qty", "Value", "Last replaced", "Every", "Next due"],
        rows.slice(0, MAX_ROWS).map((p) => [
          p.assetName, `${p.partName} (${p.partId})`, p.timesReplaced, `${p.quantity} ${p.unit}`.trim(), gbp(p.value),
          ukDay(p.lastReplaced), p.intervalDays === null ? "–" : `~${p.intervalDays} days`, ukDay(p.nextDue),
        ]));
      more(rows.length);
    }
  }

  if (sections.includes("forecast")) {
    const rows = r.predictedUsage;
    h2("Predicted part usage");
    if (rows.length === 0) para("Not enough replacement history yet to predict part usage (each part needs 2+ replacements on an asset).");
    else {
      table(["Part", "On hand", "Next 30 days", "Next 90 days", "Next 12 months", "Lead time", "Status"],
        rows.slice(0, MAX_ROWS).map((u) => [
          `${u.partName} (${u.partId})`, u.onHand, u.next30, u.next90, u.next365, `${u.leadTimeDays} days`, u.orderNow ? "Order now" : "OK",
        ]),
        (i) => rows[i].orderNow);
      more(rows.length);
    }
  }

  const title = `${FREQUENCY_LABEL[frequency] ?? ""} asset report – ${companyName}`.trim();
  const fullHtml = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:760px">
<p style="margin:0 0 14px;font:800 18px/1 Arial,sans-serif;letter-spacing:0.5px"><span style="color:#1E2B5F">CMMS</span><span style="color:#F28C28">HUB</span></p>
<h1 style="font-size:20px;margin:0 0 4px;color:#1E2B5F">${escapeHtml(title)}</h1>
<p style="margin:0;color:#555;font-size:13px">${escapeHtml(today)}</p>
${html.join("\n")}
<p style="margin-top:24px;font-size:14px"><a href="${escapeHtml(appUrl)}/reports?tab=assets" style="color:#1d4ed8">Open the asset report</a></p>
<p style="font-size:12px;color:#777">Predictions are estimates from your recorded breakdowns and part issues. You get this because a manager at ${escapeHtml(companyName)} added you to a scheduled CMMSHub report.</p>
</div>`;
  const fullText = [title, today, ...text, "", `Open the asset report: ${appUrl}/reports?tab=assets`].join("\n");
  return { subject: `${title}: ${scopeLabel} (${today})`, html: fullHtml, text: fullText };
}
