/** The licenses of everything a build contains, as one text. Called by pack.mjs. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const LICENSE_FILE = /^(licen[cs]e|notice|copying)/i;
const rule = "=".repeat(80);
const read = (f) => readFileSync(f, "utf8").trim();
const licenseTexts = (dir) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && LICENSE_FILE.test(e.name)).map((e) => read(path.join(dir, e.name)));

/** bundled: paths of source files that esbuild put into corpus.mjs. out: the packed app. */
export function thirdPartyNotices(bundled, out) {
  const lock = JSON.parse(read("package-lock.json")).packages;
  // Everything installed for production, and development packages that ended up in the bundle.
  const dirs = new Set(Object.keys(lock).filter((k) => k && !lock[k].dev && existsSync(k)));
  for (const f of bundled) {
    const dir = f.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (dir) dirs.add(dir);
  }
  const seen = new Set(), parts = [];
  for (const dir of [...dirs].sort()) {
    const pkg = JSON.parse(read(path.join(dir, "package.json")));
    const id = `${pkg.name} ${pkg.version}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const license = lock[dir]?.license ?? pkg.license;
    if (!license) throw new Error(`${id} names no license`);
    const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    const texts = licenseTexts(dir);
    if (pkg.name.startsWith("@img/sharp-libvips-")) texts.push(read(path.join(dir, "README.md")), `Versions: ${JSON.stringify(JSON.parse(read(path.join(dir, "versions.json"))))}\nSource code and build scripts: https://github.com/lovell/sharp-libvips\nThe libraries are separate shared files in this package's lib folder and can be replaced.`);
    parts.push(`${rule}\n${id}\nLicense: ${license}${repo ? `\n${repo.replace(/^git\+/, "")}` : ""}\n\n${texts.join("\n\n") || "(The package comes without a license text.)"}`);
  }
  // Next.js carries copies of other packages; tracing leaves their license files behind.
  const compiled = "next/dist/compiled", inApp = path.join(out, "node_modules", compiled);
  for (const name of existsSync(inApp) ? readdirSync(inApp).sort() : []) {
    for (const sub of name.startsWith("@") ? readdirSync(path.join(inApp, name)).map((s) => `${name}/${s}`) : [name]) {
      const dir = path.join("node_modules", compiled, sub);
      const texts = existsSync(dir) ? licenseTexts(dir) : [];
      if (texts.length) parts.push(`${rule}\n${sub} (inside next)\n\n${texts.join("\n\n")}`);
    }
  }
  for (const [name, file] of [["GNU Lesser General Public License 3", "LGPL-3.0"], ["GNU General Public License 3, which the LGPL refers to", "GPL-3.0"]]) parts.push(`${rule}\n${name}\n\n${read(`licenses/${file}.txt`)}`);
  parts.push(`${rule}\nApache License 2.0, for packages above under that license that come without its text\n\n${read("LICENSE")}`);
  return `This build of corpus-search contains the software below, under the licenses given.\n\n${parts.join("\n\n")}\n`;
}
