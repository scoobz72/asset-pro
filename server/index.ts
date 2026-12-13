import express from "express";
import { registerRoutes } from "./routes";
import { startRateRefresh } from "./purchasing/rates";
import { serveStatic } from "./static";
import { createServer } from "http";
import { setupAuth } from "./auth";
import { errorHandler } from "./errors";

const app = express();
const httpServer = createServer(app);

/**
 * One public address. With CANONICAL_HOST=cmmshub.co.uk set, page visits to any other
 * name this server answers to (mycmms.co.uk, www.…) get a permanent redirect to it.
 * Only GET/HEAD are redirected, so nothing posted mid-way is lost; localhost is left alone.
 */
const canonicalHost = process.env.CANONICAL_HOST?.trim().toLowerCase();
if (canonicalHost) {
  app.use((req, res, next) => {
    const host = (req.headers.host ?? "").split(":")[0].toLowerCase();
    if (!host || host === canonicalHost || host === "localhost" || host === "127.0.0.1" || (req.method !== "GET" && req.method !== "HEAD")) return next();
    res.redirect(301, `https://${canonicalHost}${req.originalUrl}`);
  });
}

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

// Request logger. Only method, path, status and timing are logged: response bodies
// may contain personal data and must never be written to the logs.
app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      log(`${req.method} ${path} ${res.statusCode} in ${duration}ms`);
    }
  });

  next();
});

(async () => {
  await setupAuth(app);
  await registerRoutes(httpServer, app);

  app.use(errorHandler);

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      // On the VPS set HOST=127.0.0.1 so only nginx can reach the app.
      host: process.env.HOST || "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`serving on port ${port}`);
      // ECB exchange rates for purchasing: now, then every 6 hours. Never blocks start-up.
      startRateRefresh();
    },
  );
})();
