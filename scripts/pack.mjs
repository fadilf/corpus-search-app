/** After `next build`: makes .next/standalone a complete app folder, with static files and the corpus command bundled for plain Node. */
import { cpSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { thirdPartyNotices } from "./notices.mjs";

const out = ".next/standalone";
cpSync(".next/static", `${out}/.next/static`, { recursive: true });
// Settings come from the site folder. A copy made at build time would go stale, and holds secrets.
for (const f of readdirSync(out)) if (f.startsWith(".env")) rmSync(`${out}/${f}`);
const { metafile } = await build({
  metafile: true,
  entryPoints: ["scripts/corpus.ts"],
  outfile: `${out}/corpus.mjs`,
  bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning",
  // Native and WebAssembly packages stay in node_modules, where the server has them too.
  external: ["better-sqlite3", "sharp", "@embedpdf/pdfium"],
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
});
for (const f of ["LICENSE", "NOTICE"]) cpSync(f, `${out}/${f}`);
writeFileSync(`${out}/THIRD_PARTY_LICENSES.txt`, thirdPartyNotices(Object.keys(metafile.inputs), out));
