import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const defaultApi = "https://ein-abend-mit-queen-kai.kaveno1.chatgpt.site/api/screenings";

function htmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Standalone static frontend; the original Vite/Sites worker config is untouched. */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, projectRoot, "PAGES_");
  const configuredBase = process.env.PAGES_BASE_PATH ?? env.PAGES_BASE_PATH ?? "/queen-im-kino/";
  const basePath = configuredBase.endsWith("/") ? configuredBase : `${configuredBase}/`;
  if (!/^\/(?:[\w.-]+\/)*$/.test(basePath) || basePath.split("/").some(part => part === "." || part === "..")) {
    throw new Error("PAGES_BASE_PATH muss ein absoluter Pfad sein, zum Beispiel /queen-im-kino/.");
  }

  const api = new URL(process.env.PAGES_API_URL ?? env.PAGES_API_URL ?? defaultApi);
  if (!["https:", "http:"].includes(api.protocol) || api.search || api.hash || api.username || api.password) {
    throw new Error("PAGES_API_URL muss eine öffentliche HTTP(S)-API-URL ohne Zugangsdaten, Suchparameter oder Fragment sein.");
  }
  const origin = new URL(process.env.PAGES_SITE_ORIGIN ?? env.PAGES_SITE_ORIGIN ?? "https://kavenobiz-a11y.github.io");
  if (!["https:", "http:"].includes(origin.protocol) || origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) {
    throw new Error("PAGES_SITE_ORIGIN muss ein HTTP(S)-Ursprung ohne Pfad sein.");
  }
  const siteUrl = new URL(basePath, origin.origin).href;
  const imageUrl = new URL("images/bohemian-hero.jpg", siteUrl).href;

  return {
    root: fileURLToPath(new URL("./github-pages", import.meta.url)),
    envDir: projectRoot,
    publicDir: fileURLToPath(new URL("./public", import.meta.url)),
    base: basePath,
    plugins: [
      react(),
      {
        name: "queen-pages-metadata",
        transformIndexHtml(html) {
          return html.replaceAll("__QUEEN_PAGES_URL__", htmlAttribute(siteUrl)).replaceAll("__QUEEN_PAGES_IMAGE__", htmlAttribute(imageUrl));
        },
      },
    ],
    define: {
      __QUEEN_BASE_PATH__: JSON.stringify(basePath),
      __QUEEN_SCREENINGS_API__: JSON.stringify(api.href),
    },
    server: { fs: { allow: [projectRoot] } },
    build: {
      outDir: fileURLToPath(new URL("./dist-pages", import.meta.url)),
      emptyOutDir: true,
    },
  };
});
