import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { studioPlatform } from "./src/platform/build";
import { s52TestFiles } from "./src/s52test/plugin";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

/** The build for the volunteers who try the iOS 27 fix on S52 earbuds, see src/s52test/. */
const s52Test = process.env.VITE_S52_TEST === "1";

export default defineConfig({
  base: "./",
  define: { __S52_TEST__: s52Test },
  plugins: [
    s52Test && s52TestFiles(),
    react(),
    tailwindcss(),
    // Version and commit go into problem reports, so maintainers know the exact build.
    studioPlatform({ version: pkg.version, commit: process.env.GITHUB_SHA?.slice(0, 7) ?? null }),
  ],
  build: {
    // Small pictures and fonts stay files: inside a script they delay the start for everyone.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("lucide-react")) return "vendor-icons";
            if (
              id.includes("/react/") ||
              id.includes("/react-dom/") ||
              id.includes("/scheduler/")
            ) {
              return "vendor-react";
            }
            return "vendor";
          }
        },
      },
    },
  },
  test: {
    setupFiles: ["./src/testing/setup.ts"],
    // Some tests wait until simulated earbuds have not answered for as long as Studio allows.
    testTimeout: 30_000,
  },
  server: {
    // A full page reload while the earbuds are connected orphans the Bluetooth RFCOMM
    // port inside Chromium (only a browser restart frees it). Never reload for files
    // the app doesn't import: tsc build info, tests, build output.
    watch: {
      ignored: ["**/*.tsbuildinfo", "**/*.test.ts", "**/dist/**"],
    },
  },
});
