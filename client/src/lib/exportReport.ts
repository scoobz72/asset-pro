/**
 * Report downloads as HTML, PDF or JPG, done in the browser with no extra libraries.
 *
 * - The report element is copied with the same rules as printing: controls marked
 *   `print:hidden` are left out, print-only details (`hidden print:block` etc.) are shown,
 *   and a CMMSHub header (company, report title, date) is added. Exports are always light.
 * - HTML: one standalone file with the app's styles inside, so it opens anywhere and keeps
 *   charts sharp and text selectable.
 * - JPG: the copy is drawn into an image (SVG foreignObject → canvas) at double resolution.
 * - PDF: that image is cut into A4 pages (landscape for wide reports, breaking between lines
 *   of text) and written as a real PDF file, one JPEG per page.
 */

export type ReportFormat = "html" | "pdf" | "jpg";

type Options = { title: string; subtitle?: string | null; companyName?: string | null; logoUrl?: string | null; logoData?: string | null };

const BRAND_NAVY = "#1E2B5F";
const BRAND_ORANGE = "#F28C28";
/** Canvas limits differ by browser; staying under ~16k px tall keeps all of them happy. */
const MAX_CANVAS_PX = 16_000;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function reportFileName(title: string, ext: string) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "report";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  return `${slug}-${day}.${ext}`;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The app's own CSS (Tailwind build etc.). Cross-origin sheets (web fonts) can't be read and are linked instead. */
function collectCss(): { css: string; links: string[] } {
  const parts: string[] = [];
  const links: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      parts.push(Array.from(sheet.cssRules).map((r) => r.cssText).join("\n"));
    } catch {
      if (sheet.href) links.push(sheet.href);
    }
  }
  return { css: parts.join("\n"), links };
}

function headerHtml(o: Options, width: number) {
  const when = new Date().toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/London" });
  const line = [o.companyName, o.title].filter(Boolean).map((s) => escapeHtml(String(s))).join(" · ");
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:2px solid ${BRAND_NAVY};padding:0 0 12px;margin:0 0 18px;width:${width}px;box-sizing:border-box">
  <div style="display:flex;align-items:center;gap:14px">
    ${o.logoData ? `<img src="${o.logoData}" alt="" style="height:44px;max-width:180px;object-fit:contain">` : ""}
    <div style="font:800 ${o.logoData ? 16 : 24}px/1 Arial,Helvetica,sans-serif;letter-spacing:0.5px"><span style="color:${BRAND_NAVY}">CMMS</span><span style="color:${BRAND_ORANGE}">HUB</span></div>
  </div>
  <div style="text-align:right;font:13px/1.4 Arial,Helvetica,sans-serif">
    <div style="font-weight:700;color:${BRAND_NAVY}">${line}</div>
    ${o.subtitle ? `<div style="color:#475569">${escapeHtml(o.subtitle)}</div>` : ""}
    <div style="color:#64748b">${escapeHtml(when)}</div>
  </div>
</div>`;
}

const footerHtml = (width: number) =>
  `<div style="margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;font:11px Arial,Helvetica,sans-serif;color:#64748b;width:${width}px;box-sizing:border-box">CMMSHub · cmmshub.co.uk · a JHAPPHUB product</div>`;

/** Copies the report as it would print, into an off-screen light-themed box sized like the original. */
async function buildCopy(el: HTMLElement, o: Options) {
  const copy = el.cloneNode(true) as HTMLElement;

  // Scrolling areas (wide tables, tall lists) are opened up so every column and row is in the
  // download, and the page is widened by however much the widest one was hiding.
  let extraWidth = 0;
  const origAll = el.querySelectorAll<HTMLElement>("*");
  const copyAll = copy.querySelectorAll<HTMLElement>("*");
  origAll.forEach((o, i) => {
    const c = copyAll[i];
    if (!c) return;
    const st = getComputedStyle(o);
    if (/(auto|scroll|hidden)/.test(st.overflowX) && o.scrollWidth > o.clientWidth + 1) {
      extraWidth = Math.max(extraWidth, o.scrollWidth - o.clientWidth);
      c.style.overflowX = "visible";
    }
    if (/(auto|scroll)/.test(st.overflowY) && o.scrollHeight > o.clientHeight + 1) {
      c.style.overflowY = "visible";
      c.style.maxHeight = "none";
      c.style.height = "auto";
    }
  });
  const width = Math.max(480, Math.round(el.getBoundingClientRect().width + extraWidth));

  copy.querySelectorAll(".print\\:hidden, [data-export-hide]").forEach((n) => n.remove());
  copy.querySelectorAll<HTMLElement>("[class*='print:block'], [class*='print:flex'], [class*='print:grid'], [class*='print:table']").forEach((n) => {
    n.classList.remove("hidden");
    const shown = Array.from(n.classList).find((c) => /^print:(block|flex|grid|table)$/.test(c));
    if (shown) n.style.display = shown.slice(6);
  });
  // Canvases (if any) don't clone their pixels: swap each for a picture of it.
  const srcCanvases = el.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((c, i) => {
    try {
      const img = document.createElement("img");
      img.src = srcCanvases[i]?.toDataURL("image/png") ?? "";
      img.style.cssText = c.style.cssText;
      img.width = c.width; img.height = c.height;
      c.replaceWith(img);
    } catch { c.remove(); }
  });
  // Form fields keep what's typed in them.
  copy.querySelectorAll("input, textarea").forEach((n, i) => {
    const src = el.querySelectorAll("input, textarea")[i] as HTMLInputElement | undefined;
    if (src) (n as HTMLInputElement).setAttribute("value", src.value);
  });
  // Pictures are built in, so the JPG/PDF (which can't fetch anything) still shows them.
  await Promise.all(Array.from(copy.querySelectorAll("img")).map(async (img) => {
    const src = img.getAttribute("src");
    if (!src || src.startsWith("data:")) return;
    try {
      const blob = await (await fetch(src, { credentials: "same-origin" })).blob();
      img.src = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
    } catch { img.remove(); }
  }));

  const box = document.createElement("div");
  box.className = "cmmshub-export";
  box.style.cssText = `position:absolute;left:-100000px;top:0;width:${width + 48}px;padding:24px;box-sizing:border-box;background:#ffffff;color:#0f172a;font-family:Inter,Arial,Helvetica,sans-serif`;
  box.innerHTML = headerHtml(o, width);
  const body = document.createElement("div");
  body.style.width = `${width}px`;
  body.appendChild(copy);
  box.appendChild(body);
  box.insertAdjacentHTML("beforeend", footerHtml(width));
  // Light theme: render outside any `.dark` ancestor.
  document.body.appendChild(box);
  return { box, width: width + 48, height: Math.ceil(box.scrollHeight) };
}

/**
 * Only the CSS rules the copied report uses (plus variables, fonts and the like), so the image
 * stays small. Selectors are tested with their :hover/::before parts taken off.
 */
function usedCss(box: HTMLElement) {
  const keep: string[] = [];
  const matches = (selector: string) => selector.split(",").some((part) => {
    // Escaped colons belong to class names (e.g. .hover\:bg-muted, .\[\&\>svg\]\:size-4); leave those.
    const plain = part.replace(/(?<!\\)::?[a-zA-Z-]+(\([^)]*\))?/g, "").trim();
    if (!plain || plain === "*" || /^(:root|html|body)$/.test(plain)) return true;
    try { return box.matches(plain) || !!box.querySelector(plain); } catch { return true; }
  });
  const walk = (rules: CSSRuleList): string => {
    const out: string[] = [];
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        if (matches(rule.selectorText)) out.push(rule.cssText);
      } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules && (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule || (typeof CSSLayerBlockRule !== "undefined" && rule instanceof CSSLayerBlockRule))) {
        const inner = walk((rule as CSSGroupingRule).cssRules);
        if (inner) out.push(rule.cssText.slice(0, rule.cssText.indexOf("{") + 1) + inner + "}");
      } else if (!(rule instanceof CSSImportRule) && !(rule instanceof CSSFontFaceRule)) {
        out.push(rule.cssText); // @property, @keyframes, @layer order, etc.
      }
    }
    return out.join("\n");
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try { keep.push(walk(sheet.cssRules)); } catch { /* another site's sheet (web fonts) */ }
  }
  return keep.join("\n");
}

async function toCanvas(box: HTMLElement, width: number, height: number) {
  const css = usedCss(box) + "\n.cmmshub-export{position:static !important;left:0 !important}";
  const xhtml = new XMLSerializer().serializeToString(box);
  // CDATA: the app's class names put "&" and ">" in selectors (e.g. [&>svg]), which break XML otherwise.
  const style = `<style xmlns="http://www.w3.org/1999/xhtml"><![CDATA[\n${css.replace(/\]\]>/g, "]] >")}\n]]></style>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="100%" height="100%">${style}${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.decoding = "sync";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("The report couldn't be drawn as an image."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const scale = Math.max(1, Math.min(2, MAX_CANVAS_PX / height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);
  try {
    canvas.toDataURL("image/jpeg", 0.1); // throws if the browser marked the drawing unsafe to read
  } catch {
    throw new Error("This browser can't make a JPG or PDF of the report. Use HTML, or Print → Save as PDF.");
  }
  return canvas;
}

function canvasJpeg(canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the image."))), "image/jpeg", quality));
}

/** Finds a row with no text just above `end` to cut a page on, so lines of text aren't split. */
function cutRow(ctx: CanvasRenderingContext2D, width: number, start: number, end: number) {
  const look = Math.min(Math.round((end - start) * 0.18), end - start - 1);
  if (look < 10) return end;
  const data = ctx.getImageData(0, end - look, width, look).data;
  for (let y = look - 1; y >= 0; y--) {
    let blank = true;
    for (let x = 0; x < width; x += 3) {
      const i = (y * width + x) * 4;
      // Only text and dark marks count: light borders and tinted backgrounds don't block a cut.
      if (Math.min(data[i], data[i + 1], data[i + 2]) < 200) { blank = false; break; }
    }
    if (blank) return end - look + y + 1;
  }
  return end;
}

/** A minimal PDF: one A4 page per JPEG, each scaled to the page width inside the margins. */
async function jpegsToPdf(pages: { jpeg: Uint8Array; w: number; h: number }[], landscape: boolean) {
  const PAGE_W = landscape ? 841.89 : 595.28, PAGE_H = landscape ? 595.28 : 841.89, M = 28;
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (b: Uint8Array | string) => { const u = typeof b === "string" ? enc.encode(b) : b; chunks.push(u); length += u.length; };
  const obj = (n: number, body: () => void) => { offsets[n] = length; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const count = pages.length;
  const pageIds = pages.map((_, i) => 3 + i * 3);
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Count ${count} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`));
  pages.forEach((p, i) => {
    const pageId = 3 + i * 3, contentId = pageId + 1, imageId = pageId + 2;
    const drawW = PAGE_W - M * 2;
    const drawH = (p.h / p.w) * drawW;
    const content = `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${M} ${(PAGE_H - M - drawH).toFixed(2)} cm /Im0 Do Q`;
    obj(pageId, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    obj(contentId, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(imageId, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push("\nendstream");
    });
  });
  const total = 3 + count * 3;
  const xref = length;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}

/** Reports wider than this (CSS px) go on landscape pages so their text stays readable. */
const LANDSCAPE_FROM_PX = 1000;

async function canvasToPdf(canvas: HTMLCanvasElement, cssWidth: number) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const landscape = cssWidth > LANDSCAPE_FROM_PX;
  const PAGE_RATIO = landscape ? (595.28 - 56) / (841.89 - 56) : (841.89 - 56) / (595.28 - 56); // printable height ÷ width
  const sliceH = Math.floor(canvas.width * PAGE_RATIO);
  const pages: { jpeg: Uint8Array; w: number; h: number }[] = [];
  let y = 0;
  while (y < canvas.height) {
    const end = y + sliceH >= canvas.height ? canvas.height : cutRow(ctx, canvas.width, y, y + sliceH);
    const h = Math.max(1, end - y);
    const page = document.createElement("canvas");
    page.width = canvas.width;
    page.height = h;
    page.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    pages.push({ jpeg: new Uint8Array(await (await canvasJpeg(page, 0.88)).arrayBuffer()), w: page.width, h });
    y = end;
  }
  return jpegsToPdf(pages, landscape);
}

function standaloneHtml(box: HTMLElement, o: Options) {
  const { css, links } = collectCss();
  box.style.position = "static";
  box.style.left = "0";
  box.style.margin = "0 auto";
  const title = [o.title, o.companyName].filter(Boolean).join(" – ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${links.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("\n")}
<style>${css.replace(/<\/style/gi, "<\\/style")}</style>
<style>html,body{background:#f1f5f9;margin:0}.cmmshub-export{box-shadow:0 1px 4px rgba(15,23,42,.12);margin:24px auto !important}@media print{html,body{background:#fff}.cmmshub-export{box-shadow:none;margin:0 !important}}</style>
</head>
<body>
${box.outerHTML}
</body>
</html>`;
}

/** Downloads the report element in the chosen format. */
export async function downloadReport(el: HTMLElement, format: ReportFormat, o: Options) {
  // Let any pending layout (charts resizing etc.) settle first.
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  if (o.logoUrl && !o.logoData) {
    try {
      const blob = await (await fetch(o.logoUrl, { credentials: "same-origin" })).blob();
      o = { ...o, logoData: await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); }) };
    } catch { /* no logo: the header still shows CMMSHub */ }
  }
  const { box, width, height } = await buildCopy(el, o);
  try {
    if (format === "html") {
      download(new Blob([standaloneHtml(box, o)], { type: "text/html;charset=utf-8" }), reportFileName(o.title, "html"));
      return;
    }
    const canvas = await toCanvas(box, width, height);
    if (format === "jpg") {
      download(await canvasJpeg(canvas, 0.92), reportFileName(o.title, "jpg"));
    } else {
      download(await canvasToPdf(canvas, width), reportFileName(o.title, "pdf"));
    }
  } finally {
    box.remove();
  }
}
