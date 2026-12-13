/**
 * "Ask a question" for the Report Designer. Claude turns the question into a report
 * specification (it never sees the company's data, only the list of fields and the
 * names of lines, sites, categories and engineers); the server then validates and runs it.
 * Needs ANTHROPIC_API_KEY in .env. ANTHROPIC_MODEL is optional.
 */
import {
  AGGREGATES, CHART_TYPES, DATE_BUCKETS, DATE_PRESETS, FILTER_OPS, REPORT_SOURCES, SOURCE_KEYS,
  reportSpecSchema, type ReportSpec,
} from "@shared/reportDesigner";
import { knownValues } from "./designer";

export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY;
const MODEL = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";

export class AiReportError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const TOOL = {
  name: "build_report",
  description: "Build the report that answers the user's question.",
  input_schema: {
    type: "object",
    required: ["source", "explanation"],
    properties: {
      explanation: { type: "string", description: "One short sentence telling the user what the report shows, in plain English." },
      source: { type: "string", enum: SOURCE_KEYS },
      title: { type: "string", description: "Short report title" },
      columns: { type: "array", items: { type: "string" }, description: "Field keys to list (when not grouping)" },
      filters: {
        type: "array",
        items: {
          type: "object", required: ["field", "op"],
          properties: {
            field: { type: "string" },
            op: { type: "string", enum: FILTER_OPS },
            value: { description: "string, number, or array of strings for 'in'" },
          },
        },
      },
      date: {
        type: "object",
        properties: {
          field: { type: "string", description: "A date field of the source; omit for the source's main date" },
          preset: { type: "string", enum: DATE_PRESETS },
          from: { type: "string", description: "YYYY-MM-DD, only with preset 'custom'" },
          to: { type: "string", description: "YYYY-MM-DD, only with preset 'custom'" },
        },
      },
      groupBy: { type: "string", description: "Field key to summarise by (one row per value), or omit for a list" },
      dateBucket: { type: "string", enum: DATE_BUCKETS, description: "When grouping by a date field" },
      measures: {
        type: "array",
        items: { type: "object", required: ["agg"], properties: { agg: { type: "string", enum: AGGREGATES }, field: { type: "string" } } },
        description: "When grouping: what to calculate per group. count needs no field.",
      },
      sort: { type: "object", properties: { field: { type: "string", description: "field key, or 'count', or 'sum:fieldKey' etc. when grouping" }, dir: { type: "string", enum: ["asc", "desc"] } } },
      limit: { type: "integer" },
      chart: { type: "string", enum: CHART_TYPES, description: "bar for comparisons, line for trends over time, pie for shares, none for plain lists" },
    },
  },
} as const;

function systemPrompt(today: string, values: Awaited<ReturnType<typeof knownValues>>, showCost: boolean) {
  const sources = Object.entries(REPORT_SOURCES).map(([key, s]) => ({
    key, label: s.label, about: s.description, mainDateField: s.dateField,
    fields: (s.fields as { key: string; label: string; type: string; hint?: string }[])
      .filter((f) => showCost || f.type !== "money")
      .map((f) => `${f.key} (${f.type}${f.hint ? `; ${f.hint}` : ""}) = ${f.label}`),
  }));
  return `You build reports for CMMSHub, a maintenance management system used by UK engineering teams.
Always answer by calling the build_report tool exactly once (never reply with text only). Turn the user's request into ONE report. Today is ${today} (UK). Weeks run Monday to Sunday.

Data sources and their fields:
${JSON.stringify(sources, null, 1)}

Names in this company's data (use these exact spellings in filters; if the user says "line 5", pick the line whose name matches best, e.g. "Prod Line 5"):
${JSON.stringify(values)}

Rules:
- "breakdowns" = jobs with type Breakdown; "PM"/"PPM"/"planned" = type Planned; "WR"/"work request" = type Request.
- "open"/"outstanding" jobs = status isNot Completed.
- Use date presets for "this week", "last month", "today" etc.; use preset custom with from/to only for specific dates.
- Use filter op "is" with a value from the names above for exact matches; "contains" only when unsure of the exact name.
- "How many…", "by…", "per…", "top…" questions: use groupBy with count or sum measures and a bar chart. Trends over time: group by a date field with a dateBucket and a line chart.
- "Show me / list" questions: no groupBy; choose useful columns.
- Money fields${showCost ? "" : " are not available to this user; never use them"}.
- If the question can't be answered from these fields, still pick the closest report and say what's missing in the explanation.
- Never invent field names.`;
}

/** Asks Claude for a report spec. Returns the spec and Claude's one-line explanation. */
export async function askForReport(companyId: number, question: string, current: ReportSpec | null | undefined, showCost: boolean, today: string) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AiReportError("The AI assistant isn't set up yet. Add ANTHROPIC_API_KEY to the server's .env file.", 503);
  const values = await knownValues(companyId);
  const messages = [{
    role: "user" as const,
    content: current
      ? `The report on screen is: ${JSON.stringify(current)}\n\nChange or replace it to answer: ${question}`
      : question,
  }];

  const system = systemPrompt(today, values, showCost);
  const send = async (msgs: unknown[]) => {
    let res: Response;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: MODEL(),
          max_tokens: 4000,
          system,
          tools: [TOOL],
          // Some models don't allow a forced tool choice, so let the model call it (the prompt requires it).
          tool_choice: { type: "auto" },
          messages: msgs,
        }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new AiReportError("Couldn't reach the AI service. Try again in a moment.", 502);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`[report-ai] ${res.status} model=${MODEL()} ${body.slice(0, 500)}`);
      let detail = "";
      let kind = "";
      try {
        const e = (JSON.parse(body) as { error?: { message?: string; type?: string } }).error;
        detail = e?.message ?? ""; kind = e?.type ?? "";
      } catch { /* not JSON */ }
      if (res.status === 401 || res.status === 403) throw new AiReportError("The AI service rejected the API key. Check ANTHROPIC_API_KEY in .env (no quotes or spaces) and restart.", 502);
      if (detail.toLowerCase().includes("credit balance")) throw new AiReportError("The Anthropic account has no credit available yet. Check Billing in the Anthropic console (new credit can take a few minutes to apply).", 502);
      if (res.status === 404 || kind === "not_found_error") throw new AiReportError(`The AI model "${MODEL()}" isn't available to this API key. Set ANTHROPIC_MODEL in .env to a model your account can use.`, 502);
      if (res.status === 429) throw new AiReportError("The AI service is busy or a usage limit was reached. Try again shortly.", 503);
      if (res.status === 529 || res.status >= 500) throw new AiReportError("The AI service is overloaded right now. Try again in a minute.", 503);
      throw new AiReportError(`The AI service returned an error: ${detail.slice(0, 200) || `HTTP ${res.status}`}`, 502);
    }
    return await res.json() as { content?: { type: string; name?: string; text?: string; input?: Record<string, unknown>; id?: string }[] };
  };

  let data = await send(messages);
  let call = data.content?.find((c) => c.type === "tool_use" && c.name === "build_report");
  if (!call?.input) {
    // It answered in words instead of building the report: ask once more, plainly.
    const said = data.content?.filter((c) => c.type === "text").map((c) => c.text).join(" ").trim() ?? "";
    data = await send([
      ...messages,
      { role: "assistant", content: said || "I'll build that report." },
      { role: "user", content: "Please build the report now by calling the build_report tool. Pick the closest report if anything is unclear." },
    ]);
    call = data.content?.find((c) => c.type === "tool_use" && c.name === "build_report");
  }
  if (!call?.input) throw new AiReportError("The AI didn't produce a report. Try rewording the question.", 502);
  const { explanation, ...raw } = call.input as { explanation?: string } & Record<string, unknown>;
  const parsed = reportSpecSchema.safeParse(raw);
  if (!parsed.success) {
    console.error("[report-ai] invalid spec", JSON.stringify(raw).slice(0, 500), parsed.error.message);
    throw new AiReportError("The AI built a report I couldn't use. Try rewording the question, or build it with the fields.", 502);
  }
  return { spec: parsed.data, explanation: typeof explanation === "string" ? explanation.slice(0, 400) : "" };
}
