import { defineConfig, type Plugin } from "vite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mvmServer } from "./scripts/mvm-server.ts";

/** an /assets/* path that is not in public/ answers 404. Vite's SPA fallback would answer 200 text/html (index.html), so a
 *  missing .json or .glb would fail later as a parse error, far from the cause */
const missingAssets404: Plugin = {
  name: "pb-missing-assets-404",
  configureServer(s) {
    s.middlewares.use((req, res, next) => {
      const url = (req.url ?? "").split("?")[0];
      if (!url.startsWith("/assets/")) return next();
      let file = "";
      try { file = join(import.meta.dirname, "public", decodeURIComponent(url)); } catch { /* bad escape: no such file */ }
      if (file && existsSync(file)) return next();
      res.statusCode = 404;
      res.end("Not Found");
    });
  },
};

// absolute: a "**/mvm/**" also matches a checkout under a folder named mvm, and no edit would reach the page
const root = import.meta.dirname.replaceAll("\\", "/");

export default defineConfig({
  plugins: [missingAssets404, mvmServer()],
  // no page reload under a recording or an unsaved scene: an edit to src/ loads with F5. After npm run extract, restart the server
  server: { host: "127.0.0.1", port: 8000, hmr: false, watch: { ignored: [`${root}/public/assets/**`, `${root}/mvm/**`] } },
  optimizeDeps: { exclude: ["@dimforge/rapier3d-compat"] },
});
