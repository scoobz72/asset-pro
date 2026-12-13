/**
 * Outgoing email through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email).
 * Uses Node's built-in fetch, so no extra package is needed.
 *
 * Settings (.env):
 *   RESEND_API_KEY  API key from resend.com (sending access is enough)
 *   MAIL_FROM       e.g.  CMMSHub <noreply@mycmms.co.uk>  (domain must be verified in Resend)
 *   NOTIFY_EMAIL    where website form submissions go (default info@mycmms.co.uk)
 *
 * If RESEND_API_KEY is not set, emails are skipped with a log line; nothing else fails.
 */
import type { AccessRequest } from "@shared/schema";

const RESEND_URL = "https://api.resend.com/emails";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Strip characters that could break an email header. */
function headerSafe(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim().slice(0, 200);
}

export async function sendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || "CMMSHub <noreply@mycmms.co.uk>";
  if (!apiKey) {
    console.warn(`[email] RESEND_API_KEY not set; not sent: "${headerSafe(opts.subject)}"`);
    return false;
  }
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [opts.to],
        subject: headerSafe(opts.subject),
        html: opts.html,
        text: opts.text,
        ...(opts.replyTo ? { reply_to: opts.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      console.error(`[email] Resend returned ${res.status}: ${detail}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[email] send failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

/** Emails a new waiting-list sign-up to NOTIFY_EMAIL. Never throws. */
export async function notifyWaitlistSignup(r: AccessRequest): Promise<void> {
  const to = process.env.NOTIFY_EMAIL || "info@mycmms.co.uk";
  const rows: [string, string | null | undefined][] = [
    ["Name", r.name],
    ["Job title", r.jobTitle],
    ["Company", r.company],
    ["Company size", r.companySize],
    ["Email", r.email],
    ["Phone", r.phone],
    ["Wants early access", r.earlyAccess ? "Yes" : "No"],
    ["Agreed to updates", r.updatesConsent ? "Yes" : "No"],
    ["Message", r.message],
  ];
  const filled = rows.filter(([, v]) => v);
  const text = filled.map(([k, v]) => `${k}: ${v}`).join("\n")
    + `\n\nSee all sign-ups: ${process.env.APP_URL || "https://cmmshub.co.uk"}/companies`;
  const html = `<h2 style="font-family:Arial,sans-serif">New CMMSHub waiting list sign-up</h2>
<table style="font-family:Arial,sans-serif;font-size:14px;border-collapse:collapse">
${filled.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#555;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0;white-space:pre-wrap">${escapeHtml(String(v))}</td></tr>`).join("\n")}
</table>
<p style="font-family:Arial,sans-serif;font-size:13px;color:#555">Reply to this email to contact ${escapeHtml(r.name)} directly.</p>`;
  const subject = `${r.earlyAccess ? "Waiting list + early access" : "Waiting list"}: ${r.company} (${r.name})`;
  await sendEmail({ to, subject, html, text, replyTo: r.email });
}
