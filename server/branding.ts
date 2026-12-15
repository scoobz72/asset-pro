/**
 * Customer logos: an Admin uploads their company's logo (PNG, JPG or WebP, up to 512 KB);
 * everyone in the company sees it in the app, report downloads, purchase orders and the
 * request portal. SVG isn't accepted, as a picture file that can carry script.
 */
import express, { type Express, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { companyLogos } from "@shared/schema";

export const MAX_LOGO_BYTES = 512 * 1024;
const ADMIN_ROLES = ["Admin", "PlatformAdmin"];

/** Works out the picture type from the file's first bytes, not from what the browser claims. */
function sniff(buf: Buffer): string | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

/** When the company's logo last changed (null = none), for the signed-in user's details. */
export async function companyLogoVersion(companyId: number): Promise<string | null> {
  const [row] = await db.select({ updatedAt: companyLogos.updatedAt }).from(companyLogos).where(eq(companyLogos.companyId, companyId));
  return row ? row.updatedAt.toISOString() : null;
}

export function registerBrandingRoutes(app: Express, companyOf: (req: Request) => number) {
  const raw = express.raw({ type: () => true, limit: MAX_LOGO_BYTES });

  app.get("/api/company/logo", async (req: Request, res: Response) => {
    const [row] = await db.select().from(companyLogos).where(eq(companyLogos.companyId, companyOf(req)));
    if (!row) return res.status(404).json({ message: "No logo uploaded" });
    const etag = `"${row.updatedAt.getTime()}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.headers["if-none-match"] === etag) return res.status(304).end();
    res.type(row.contentType).send(Buffer.from(row.data, "base64"));
  });

  app.put("/api/company/logo", (req, res, next) => {
    if (!ADMIN_ROLES.includes(req.user?.role ?? "")) return res.status(403).json({ message: "Only Admins can change the company logo" });
    raw(req, res, (err?: unknown) => {
      if (err) return res.status(413).json({ message: `The logo must be ${MAX_LOGO_BYTES / 1024} KB or smaller.` });
      next();
    });
  }, async (req, res) => {
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) return res.status(400).json({ message: "Choose a picture to upload." });
    const type = sniff(buf);
    if (!type) return res.status(400).json({ message: "Use a PNG, JPG or WebP picture." });
    const companyId = companyOf(req);
    const now = new Date();
    await db.insert(companyLogos).values({ companyId, contentType: type, data: buf.toString("base64"), updatedAt: now })
      .onConflictDoUpdate({ target: companyLogos.companyId, set: { contentType: type, data: buf.toString("base64"), updatedAt: now } });
    res.json({ logoVersion: now.toISOString() });
  });

  app.delete("/api/company/logo", async (req, res) => {
    if (!ADMIN_ROLES.includes(req.user?.role ?? "")) return res.status(403).json({ message: "Only Admins can change the company logo" });
    await db.delete(companyLogos).where(eq(companyLogos.companyId, companyOf(req)));
    res.status(204).end();
  });
}
