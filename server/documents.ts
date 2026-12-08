/**
 * Asset documents and drawings.
 *
 * - Files are stored on disk under FILES_DIR (default ~/assetpro-files), in a folder per
 *   company, with random names. The database keeps the original filename and type.
 * - One uploaded file can be linked to many assets ("copy to similar assets" adds links,
 *   it does not duplicate the file). A file is deleted when its last link is removed.
 * - Everything is scoped to the signed-in user's company.
 * - Only listed file types are accepted, and the type we serve comes from the file's
 *   extension, never from the browser. PDFs and images open in the browser; everything
 *   else downloads.
 */
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { companyOf, requirePrivileged } from "./auth";
import { assets, assetDocuments, documents } from "@shared/schema";
import { DOCUMENT_KINDS, DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } from "@shared/constants";

const FILES_DIR = path.resolve(process.env.FILES_DIR || path.join(os.homedir(), "assetpro-files"));

function extensionOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

/** Keeps a filename readable but safe to store and to put in a header. */
function cleanFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim();
  return (base || "file").slice(0, 200);
}

function filePath(storageKey: string): string {
  const full = path.resolve(FILES_DIR, storageKey);
  if (!full.startsWith(FILES_DIR + path.sep)) throw new Error("Bad storage key");
  return full;
}

const rawUpload = express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES });
function uploadBody(req: Request, res: Response, next: NextFunction) {
  rawUpload(req, res, (err?: any) => {
    if (!err) return next();
    const tooBig = err.status === 413 || err.type === "entity.too.large";
    res.status(tooBig ? 413 : 400).json({
      message: tooBig ? `The file is larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.` : "The upload couldn't be read.",
    });
  });
}

/** One document as the asset screens show it. */
const listColumns = {
  linkId: assetDocuments.id,
  documentId: documents.id,
  assetId: assetDocuments.assetId,
  title: assetDocuments.title,
  kind: assetDocuments.kind,
  filename: documents.filename,
  mimeType: documents.mimeType,
  sizeBytes: documents.sizeBytes,
  uploadedByName: documents.uploadedByName,
  createdAt: assetDocuments.createdAt,
  linkedAssets: sql<number>`(select count(*)::int from asset_documents ad2 where ad2.document_id = ${documents.id})`,
};

async function assetInCompany(companyId: number, assetId: string) {
  const [a] = await db.select({ id: assets.id, category: assets.category, subCategory: assets.subCategory })
    .from(assets).where(and(eq(assets.companyId, companyId), eq(assets.id, assetId)));
  return a;
}

async function linkInCompany(companyId: number, linkId: number) {
  const [l] = await db.select().from(assetDocuments)
    .where(and(eq(assetDocuments.companyId, companyId), eq(assetDocuments.id, linkId)));
  return l;
}

function linkIdOf(req: Request): number {
  const n = Number(req.params.linkId);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/** Assets with the same category and sub-category as the given asset (not including it). */
async function similarAssets(companyId: number, source: { id: string; category: string | null; subCategory: string | null }) {
  if (!norm(source.category)) return [];
  return db.select({ id: assets.id, name: assets.name, locationId: assets.locationId })
    .from(assets)
    .where(and(
      eq(assets.companyId, companyId),
      sql`lower(trim(coalesce(${assets.category}, ''))) = ${norm(source.category)}`,
      sql`lower(trim(coalesce(${assets.subCategory}, ''))) = ${norm(source.subCategory)}`,
      sql`${assets.id} <> ${source.id}`,
    ))
    .orderBy(assets.id);
}

/** Deletes files (and their rows) that no asset links to any more. Never throws. */
export async function removeOrphanDocuments(companyId: number): Promise<void> {
  try {
    const orphans = await db.delete(documents)
      .where(and(
        eq(documents.companyId, companyId),
        notExists(db.select({ one: sql`1` }).from(assetDocuments).where(eq(assetDocuments.documentId, documents.id))),
      ))
      .returning({ storageKey: documents.storageKey });
    for (const o of orphans) {
      await fs.rm(filePath(o.storageKey), { force: true }).catch(() => undefined);
    }
  } catch (err) {
    console.error("[documents] cleanup failed:", err instanceof Error ? err.message : err);
  }
}

const uploadMetaSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  title: z.string().trim().max(200).optional().or(z.literal("")),
  kind: z.enum(DOCUMENT_KINDS).optional().default("Document"),
});
const copySchema = z.object({ assetIds: z.array(z.string().min(1).max(100)).min(1).max(500) });
const updateLinkSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  kind: z.enum(DOCUMENT_KINDS).optional(),
});

export function registerDocumentRoutes(app: Express) {
  // List an asset's documents.
  app.get("/api/assets/:id/documents", async (req, res) => {
    const companyId = companyOf(req);
    const rows = await db.select(listColumns).from(assetDocuments)
      .innerJoin(documents, eq(documents.id, assetDocuments.documentId))
      .where(and(eq(assetDocuments.companyId, companyId), eq(assetDocuments.assetId, String(req.params.id))))
      .orderBy(assetDocuments.kind, assetDocuments.title);
    res.json(rows);
  });

  // Upload: the request body is the file itself; name, title and kind come in the query.
  app.post("/api/assets/:id/documents", uploadBody, async (req, res) => {
    const companyId = companyOf(req);
    const meta = uploadMetaSchema.safeParse(req.query);
    if (!meta.success) return res.status(400).json({ message: "Missing or invalid file name, title or type." });
    const asset = await assetInCompany(companyId, String(req.params.id));
    if (!asset) return res.status(404).json({ message: "Asset not found" });

    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ message: "The file is empty." });
    const filename = cleanFilename(meta.data.filename);
    const ext = extensionOf(filename);
    const type = DOCUMENT_TYPES[ext];
    if (!type) {
      return res.status(400).json({ message: `That file type isn't allowed. Use ${Object.keys(DOCUMENT_TYPES).join(", ")}.` });
    }

    const storageKey = path.join(String(companyId), `${randomUUID()}.${ext}`);
    const full = filePath(storageKey);
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o750 });
    await fs.writeFile(full, body, { mode: 0o640 });

    try {
      const created = await db.transaction(async (tx) => {
        const [doc] = await tx.insert(documents).values({
          companyId, filename, mimeType: type.mime, sizeBytes: body.length, storageKey,
          uploadedByName: req.user!.name,
        }).returning();
        const [link] = await tx.insert(assetDocuments).values({
          companyId, assetId: asset.id, documentId: doc.id,
          title: meta.data.title || filename.replace(/\.[^.]+$/, ""),
          kind: meta.data.kind, addedByName: req.user!.name,
        }).returning();
        return link;
      });
      res.status(201).json(created);
    } catch (err) {
      await fs.rm(full, { force: true }).catch(() => undefined);
      throw err;
    }
  });

  // Open or download the file.
  app.get("/api/documents/:docId/file", async (req, res) => {
    const companyId = companyOf(req);
    const docId = Number(req.params.docId);
    if (!Number.isInteger(docId) || docId <= 0) return res.status(400).json({ message: "Invalid document" });
    const [doc] = await db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.id, docId)));
    if (!doc) return res.status(404).json({ message: "Document not found" });

    const type = DOCUMENT_TYPES[extensionOf(doc.filename)];
    const inline = !!type?.inline && req.query.download === undefined;
    const ascii = doc.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    res.setHeader("Content-Type", type?.mime ?? "application/octet-stream");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.filename)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.sendFile(filePath(doc.storageKey), (err) => {
      if (err && !res.headersSent) res.status(404).json({ message: "The file is missing on the server." });
    });
  });

  // Assets that a document could be copied to: same category and sub-category.
  app.get("/api/asset-documents/:linkId/similar", async (req, res) => {
    const companyId = companyOf(req);
    const link = await linkInCompany(companyId, linkIdOf(req));
    if (!link) return res.status(404).json({ message: "Document not found" });
    const source = await assetInCompany(companyId, link.assetId);
    if (!source) return res.status(404).json({ message: "Asset not found" });
    const matches = await similarAssets(companyId, source);
    const already = matches.length
      ? new Set((await db.select({ assetId: assetDocuments.assetId }).from(assetDocuments)
          .where(and(eq(assetDocuments.companyId, companyId), eq(assetDocuments.documentId, link.documentId),
            inArray(assetDocuments.assetId, matches.map((m) => m.id))))).map((r) => r.assetId))
      : new Set<string>();
    res.json({
      category: source.category, subCategory: source.subCategory,
      assets: matches.map((m) => ({ ...m, hasDocument: already.has(m.id) })),
    });
  });

  // Link the same file to other assets (only ones that match on category and sub-category).
  app.post("/api/asset-documents/:linkId/copy", async (req, res) => {
    const companyId = companyOf(req);
    const parsed = copySchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Choose at least one asset." });
    const link = await linkInCompany(companyId, linkIdOf(req));
    if (!link) return res.status(404).json({ message: "Document not found" });
    const source = await assetInCompany(companyId, link.assetId);
    if (!source) return res.status(404).json({ message: "Asset not found" });
    const allowed = new Set((await similarAssets(companyId, source)).map((m) => m.id));
    const targets = Array.from(new Set(parsed.data.assetIds)).filter((id) => allowed.has(id));
    if (targets.length === 0) return res.status(400).json({ message: "None of those assets match this asset's category and sub-category." });
    const inserted = await db.insert(assetDocuments).values(targets.map((assetId) => ({
      companyId, assetId, documentId: link.documentId, title: link.title, kind: link.kind, addedByName: req.user!.name,
    }))).onConflictDoNothing().returning({ id: assetDocuments.id });
    res.json({ copied: inserted.length, skipped: targets.length - inserted.length });
  });

  // Rename or change the type of one asset's document.
  app.patch("/api/asset-documents/:linkId", async (req, res) => {
    const companyId = companyOf(req);
    const parsed = updateLinkSchema.safeParse(req.body ?? {});
    if (!parsed.success || Object.keys(parsed.data).length === 0) return res.status(400).json({ message: "Nothing to change." });
    const [updated] = await db.update(assetDocuments).set(parsed.data)
      .where(and(eq(assetDocuments.companyId, companyId), eq(assetDocuments.id, linkIdOf(req))))
      .returning();
    if (!updated) return res.status(404).json({ message: "Document not found" });
    res.json(updated);
  });

  // Remove a document from one asset (Managers/Admins). The file goes when no asset uses it.
  app.delete("/api/asset-documents/:linkId", requirePrivileged, async (req, res) => {
    const companyId = companyOf(req);
    const deleted = await db.delete(assetDocuments)
      .where(and(eq(assetDocuments.companyId, companyId), eq(assetDocuments.id, linkIdOf(req))))
      .returning({ id: assetDocuments.id });
    if (!deleted.length) return res.status(404).json({ message: "Document not found" });
    await removeOrphanDocuments(companyId);
    res.status(204).end();
  });
}
