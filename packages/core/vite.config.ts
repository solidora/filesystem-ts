import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    exports: {
      // Internal: the "." export loads it where node:fs may be missing.
      exclude: ["index.web"],
      customExports: (exports) => {
        const web = { import: "./dist/index.web.mjs", require: "./dist/index.web.cjs" };
        return { ...exports, ".": { workerd: web, browser: web, ...exports["."] } };
      },
    },
    clean: true,
    entry: ["src/index.ts", "src/index.web.ts", "src/deterministic.ts"],
    format: ["esm", "cjs"],
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {},
  resolve: {
    tsconfigPaths: true,
  },
});
