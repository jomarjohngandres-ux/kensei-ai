import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const sha = process.env.GITHUB_SHA ?? "local";

export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: "es2020",
    sourcemap: false,
    rollupOptions: { output: { manualChunks: { react: ["react", "react-dom"], supabase: ["@supabase/supabase-js"], markdown: ["marked", "dompurify"] } } },
  },
  plugins: [
    react(),
    { name: "kensei-version", generateBundle() { this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ version: pkg.version, sha }) }); } },
    VitePWA({
      registerType: "autoUpdate",
      manifest: { name: "KENSEI AI", short_name: "KENSEI", description: "Your Intelligence. Your World.", theme_color: "#000000", background_color: "#000000", display: "standalone", icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }] },
      workbox: {
        maximumFileSizeToCacheInBytes: 3e6,
        globIgnores: ["version.json"],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.endsWith("/version.json"), handler: "NetworkOnly" }],
      },
    }),
  ],
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
} as any);
