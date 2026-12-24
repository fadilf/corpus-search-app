/** Command line for setting up a site and running it. See USAGE. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { configPath, loadConfig } from "../src/lib/config.ts";
import { appDbPath } from "../src/lib/app-db.ts";
import { createLink, findByEmail, inviteUser, listUsers, updateUser } from "../src/lib/users.ts";
import { readFolder } from "./adapters/folder.ts";
import { DEFAULT_IMAGE_TEMPLATE, readRice } from "./adapters/rice.ts";
import { buildCorpus } from "./build.ts";
import { readBundle, Report, writeBundle } from "./bundle.ts";
import { checkServices, checkSite, serverFile, type Finding } from "./doctor.ts";
import { init } from "./init.ts";

const USAGE = `Usage: corpus <command>            (in a checkout: npm run corpus -- <command>)

  init                                         asks a few questions, writes corpus.yaml and .env
       [--name "…"] [--collections "A, B"] [--url https://…] [--public] [--provider id] [--model id]
  import folder <folder> [--collection id]     PDFs, images and text files; see docs/folder-import.md
  import rice <OCR repository> [--limit N] [--image-template "${DEFAULT_IMAGE_TEMPLATE}"]
  check                                        lists problems in the imported bundle
  build                                        makes the database from the bundle
  user list
  user add <email> [--admin]                   prints an invite link
  user link <email>                            a new invite or password-reset link
  user admin|member|disable|enable <email>
  doctor [--offline]                           checks the settings, corpus, sign-in and AI provider
  start                                        runs the site (after npm run build)

Everything is read from and written to the site folder: the current one, or --site <folder>, or SITE_DIR.
Other places for the bundle and the built corpus: --bundle <folder>, --out <folder>. Bundle format: docs/bundle-format.md`;

const MARK = { ok: "ok       ", warning: "warning  ", error: "ERROR    " };
const print = (found: Finding[]) => { for (const f of found) console.log(MARK[f.level] + f.text); };

/** Checks the settings, then becomes the web server. */
async function start(): Promise<number> {
  Object.assign(process.env, { NODE_ENV: "production" });
  const problems = checkSite().filter((f) => f.level !== "ok");
  print(problems);
  if (problems.some((f) => f.level === "error")) {
    console.error("Not started. Fix the errors above first.");
    return 1;
  }
  const server = serverFile(process.env.APP_DIR!);
  if (!server) throw new Error("The app has not been built. Run: npm run build");
  process.env.APP_DIR = path.dirname(server);
  await import(pathToFileURL(server).href); // changes the current folder; SITE_DIR keeps pointing at the site
  return 0;
}

/** `corpus user …`; false if the arguments make no sense. */
function users(action: string | undefined, email: string | undefined, admin: boolean): boolean {
  if (action === "list" && !email) {
    for (const u of listUsers()) {
      const state = u.disabled ? "disabled" : u.pending ? "invited, not joined" : u.methods.join(", ") || "shared password";
      console.log([u.email ?? u.name ?? u.id, u.role, state, `${u.usedToday} questions in 24 h`].join("  ·  "));
    }
    console.log(`(${appDbPath()})`);
    return true;
  }
  if (!email || !["add", "link", "admin", "member", "disable", "enable"].includes(action ?? "")) return false;
  const user = action === "add" ? inviteUser(email, admin ? "admin" : "member") : findByEmail(email);
  if (!user) throw new Error(`${email} has no account in ${appDbPath()}. Create one with: user add ${email}`);
  if (action === "admin" || action === "member") updateUser(user.id, { role: action });
  if (action === "disable" || action === "enable") updateUser(user.id, { disabled: action === "disable" });
  if (action === "add" || action === "link") {
    const { token, kind } = createLink(user.id);
    const site = process.env.AUTH_URL ? new URL(process.env.AUTH_URL).origin : "https://<your site>";
    console.log(`${kind === "invite" ? "Invite" : "Password-reset"} link for ${user.email}, valid once for 7 days:\n\n  ${site}/join/${token}\n`);
    if (!process.env.AUTH_URL) console.log("Put your site's address in place of <your site>, or set AUTH_URL.");
  } else console.log(`${user.email}: ${{ admin: "now an admin", member: "now a member", disable: "disabled and signed out", enable: "enabled" }[action as "admin"]}`);
  console.log(`(saved in ${appDbPath()})`);
  return true;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      site: { type: "string" },
      bundle: { type: "string" },
      out: { type: "string" },
      name: { type: "string" },
      collections: { type: "string" },
      url: { type: "string" },
      public: { type: "boolean" },
      provider: { type: "string" },
      model: { type: "string" },
      offline: { type: "boolean" },
      admin: { type: "boolean" },
      collection: { type: "string" },
      limit: { type: "string" },
      "image-template": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || command === "help") { console.log(USAGE); return 0; }

  // Folders on the command line are relative to where it was typed; everything else to the site folder.
  const typed = (p: string) => path.resolve(process.env.INIT_CWD || process.cwd(), p);
  const site = values.site ? typed(values.site) : path.resolve(process.env.SITE_DIR || ".");
  const bundle = values.bundle ? typed(values.bundle) : path.join(site, "bundle");
  const out = values.out ? typed(values.out) : path.join(site, "data");
  const source = rest[1] && typed(rest[1]);
  if (command === "init") fs.mkdirSync(site, { recursive: true });
  if (!fs.existsSync(site)) throw new Error(`There is no folder ${site}. Create it with: corpus init`);
  process.env.SITE_DIR = site;
  process.chdir(site);
  // The same settings the app reads; variables that are already set win.
  for (const file of [".env.local", ".env"]) if (fs.existsSync(file)) process.loadEnvFile(file);
  process.env.SITE_DIR = site;

  if (command === "init" && !rest.length) { await init(values); return 0; }
  if (command === "start" && !rest.length) return start();
  if (command === "doctor" && !rest.length) {
    const found = checkSite();
    print(found);
    if (!values.offline && !found.some((f) => f.text.startsWith("Settings:"))) { const more = await checkServices(); print(more); found.push(...more); }
    return found.some((f) => f.level === "error") ? 1 : 0;
  }

  if (command === "import" && rest[0] === "rice" && source) {
    const limit = values.limit === undefined ? undefined : Number(values.limit);
    if (limit !== undefined && !(limit > 0)) throw new Error("--limit must be a positive number");
    const n = await writeBundle(bundle, readRice(source, { limit, imageTemplate: values["image-template"] }));
    console.log(`imported ${n.items} items, ${n.pages} pages → ${bundle}`);
    return 0;
  }
  if (command === "user" && users(rest[0], rest[1], !!values.admin)) return 0;

  if (command === "import" && rest[0] === "folder" && source) {
    const root = source;
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`${root} is not a folder`);
    if ((bundle + path.sep).startsWith(root + path.sep)) throw new Error("The bundle can't be inside the folder being imported; choose another place with --bundle");
    const notes: string[] = [];
    let blank = 0;
    const entries = async function* () {
      for await (const entry of readFolder(root, { config: loadConfig(configPath()), collection: values.collection, note: (m) => notes.push(m) })) {
        blank += entry.pages.filter((p) => p.image && !p.regions?.some((r) => r.text)).length;
        yield entry;
      }
    };
    const n = await writeBundle(bundle, entries());
    for (const m of notes) console.log(`note  ${m}`);
    if (blank) console.log(`note  ${blank} scanned page${blank === 1 ? " has" : "s have"} no text, so searches can't find ${blank === 1 ? "it" : "them"}. Run OCR first (for PDFs, e.g. OCRmyPDF) and import again`);
    console.log(`imported ${n.items} items, ${n.pages} pages → ${bundle}`);
    return 0;
  }
  if (command === "check" || command === "build") {
    const config = loadConfig(configPath());
    const report = new Report();
    if (command === "build") buildCorpus(bundle, out, config, report, console.log);
    else for (const _ of readBundle(bundle, config, report));
    if (String(report)) console.log(String(report));
    console.log(report.errors ? `${report.errors} error(s)${command === "build" ? ": nothing was built" : ""}` : "bundle OK");
    return report.errors ? 1 : 0;
  }
  console.error(USAGE);
  return 2;
}

// This file runs from scripts/ in a checkout, and next to node_modules once packed.
process.env.APP_DIR ||= fs.existsSync(path.join(import.meta.dirname, "node_modules")) ? import.meta.dirname : path.dirname(import.meta.dirname);

try {
  process.exitCode = await main();
} catch (e: any) {
  console.error(e.message);
  process.exitCode = 1;
}
