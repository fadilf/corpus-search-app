/** `npm run sample`: imports and builds the sample corpus into data-sample/, then starts the app on it. */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "data-sample"), bundle = path.join(out, "bundle");
const env = {
  ...process.env,
  CORPUS_CONFIG: path.join(root, "sample/corpus.yaml"),
  CORPUS_DB: path.join(out, "corpus.db"),
  CORPUS_TREE: path.join(out, "tree"),
  APP_DB: path.join(out, "app.db"),
  PDF_SOURCE: pathToFileURL(path.join(bundle, "files")).href,
  AUTH_DISABLED: "1", // development only: refused by production builds
  AGENT_MOCK: process.env.AGENT_MOCK ?? "1", // set to 0 to use the model configured in .env.local
};
const corpus = (...args: string[]) => {
  const { status } = spawnSync(process.execPath, ["--import", "tsx", "scripts/corpus.ts", ...args, "--bundle", bundle], { cwd: root, env, stdio: "inherit" });
  if (status) process.exit(status);
};
corpus("import", "folder", path.join(root, "sample/files"));
corpus("build", "--out", out);
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", ...process.argv.slice(2)], { cwd: root, env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => app.kill(signal));
app.on("exit", (code) => process.exit(code ?? 0));
