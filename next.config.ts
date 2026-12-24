import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // Native / WASM modules are loaded from node_modules at runtime rather than bundled.
  serverExternalPackages: ["better-sqlite3", "@embedpdf/pdfium", "sharp"],
  // Read by path at runtime, which file tracing does not see: PDFium for render.ts, ripgrep for the agent, and the default corpus.yaml. The license files travel with it.
  outputFileTracingIncludes: { "*": ["node_modules/@embedpdf/pdfium/dist/pdfium.wasm", "node_modules/@embedpdf/pdfium/LICENSE*", "node_modules/@vscode/ripgrep-*/**", "corpus.yaml"] },
  // The corpus database and PDFs are deployed separately (volume or bucket), never bundled.
  outputFileTracingExcludes: { "*": ["data/**", "data-sample/**", "bundle/**", "site/**"] },
};

export default config;
