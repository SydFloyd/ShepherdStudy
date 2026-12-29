import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig, type Plugin } from "vite";
import vinext from "vinext";

const prismaWasmEntry = fileURLToPath(
  new URL("./node_modules/.prisma/client/wasm.js", import.meta.url)
);

// Prisma 6 inlines @prisma/internals' package manifest in the edge compiler.
// Drop its npm file exclusions (including the native engine glob) and dev
// dependencies. The compiler uses the version, which stays intact.
const prismaEdgeMetadata: Plugin = {
  name: "prisma-edge-metadata",
  apply: "build",
  transform(code, id) {
    if (!id.endsWith("/@prisma/client/runtime/wasm-compiler-edge.js")) return;
    return code.replace(/,files:\["README\.md","dist",[^\]]+\],devDependencies:\{[^{}]+\}/, "");
  }
};

function shepherdData(): Plugin {
  return {
    name: "shepherd-data",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle() {
      // Only publish the runtime artifacts, never the source/download directories.
      for (const path of [
        "knowledge-tree.json",
        "semantic/neighbors.bin",
        "semantic/tree-coords.json",
        "semantic/verse-meta.json",
        "crossrefs/crossrefs.bin",
        "crossrefs/meta.json"
      ]) {
        this.emitFile({
          type: "asset",
          fileName: `_shepherd-data/${path}`,
          source: readFileSync(new URL(`./data/${path}`, import.meta.url))
        });
      }
    }
  };
}

export default defineConfig({
  resolve: {
    alias: [{ find: /^@prisma\/client$/, replacement: prismaWasmEntry }]
  },
  plugins: [
    vinext(),
    prismaEdgeMetadata,
    cloudflare({
      viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] }
    }),
    shepherdData()
  ]
});
