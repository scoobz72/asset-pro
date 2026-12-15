import express, { type Express } from "express";
import fs from "fs";
import path from "path";

/** Pages that search engines may index (keep in step with client/public/sitemap.xml). */
const PUBLIC_PAGES = new Set(["/", "/pricing"]);

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // One privacy policy for all JHAPPHUB apps, hosted on jhapphub.com.
  app.get("/privacy", (_req, res) => res.redirect(301, "https://jhapphub.com/privacy"));

  app.use(express.static(distPath));

  // fall through to index.html if the file doesn't exist.
  // Only the public pages should appear in search results; every other path (sign-in,
  // the app itself, unknown URLs) is the same single-page app, so tell search engines
  // not to index it.
  app.use("/{*path}", (req, res) => {
    if (!PUBLIC_PAGES.has(req.path)) res.setHeader("X-Robots-Tag", "noindex");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
