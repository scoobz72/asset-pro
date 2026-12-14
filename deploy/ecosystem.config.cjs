// PM2 process file:  pm2 start deploy/ecosystem.config.cjs
//
// The app's settings come from ~/assetpro/.env and ALWAYS win over anything set in the
// shell or in PM2's saved environment. (Node's --env-file never overrides a variable that
// is already set, so a DATABASE_URL exported for another app on this server, e.g.
// PermitHub, would otherwise point this app at the wrong database.)
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

function readEnv(file) {
  const env = {};
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return env; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    env[m[1]] = value;
  }
  return env;
}

module.exports = {
  apps: [
    {
      name: "assetpro",
      cwd: root,
      script: "dist/index.cjs",
      node_args: "--enable-source-maps",
      env: readEnv(path.join(root, ".env")),
      instances: 1,
      autorestart: true,
      max_memory_restart: "500M",
      time: true,
    },
  ],
};
