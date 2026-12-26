/**
 * Vite plugin of the S52 test: puts its two packages and its styles into the build. The packages
 * are kept out of `public/`, because everything in there goes into every build, and index.css
 * leaves this folder out. Only used with `VITE_S52_TEST=1`.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { Plugin } from "vite";
import { SIDES, TEST_FILES, type TestFile } from "./files";

/** Stops the build when a file is not the one the test was written for. */
export function readTestFile({ name, sha256 }: TestFile): Uint8Array {
  const bytes = fs.readFileSync(new URL(`./firmware/${name}`, import.meta.url));
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== sha256) throw new Error(`${name} has the SHA-256 ${got}, expected ${sha256}`);
  return bytes;
}

const NO_STYLES = '@source not "./s52test";';

export function s52TestFiles(): Plugin {
  const files = SIDES.map((side) => TEST_FILES[side]);
  return {
    name: "s52-test-files",
    // Before Tailwind reads the same file.
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/src/index.css")) return;
      if (!code.includes(NO_STYLES)) this.error(`index.css has no line ${NO_STYLES}`);
      return code.replace(NO_STYLES, "");
    },
    generateBundle() {
      for (const file of files) {
        this.emitFile({ type: "asset", fileName: `firmware/${file.name}`, source: readTestFile(file) });
      }
    },
    configureServer(server) {
      for (const file of files) {
        server.middlewares.use(`/firmware/${file.name}`, (_, res) => {
          res.setHeader("Content-Type", "application/octet-stream");
          res.end(readTestFile(file));
        });
      }
    },
    // A test address is nobody's way in from a search engine.
    transformIndexHtml: () => [{ tag: "meta", attrs: { name: "robots", content: "noindex" }, injectTo: "head" }],
  };
}
