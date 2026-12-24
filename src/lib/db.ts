import Database from "better-sqlite3";
import { sitePath } from "./paths";
import { SCHEMA_VERSION } from "./schema";

let db: Database.Database | null = null;

/** Read-only handle on the corpus database built by `npm run corpus -- build`. */
export function getDb(): Database.Database {
  if (!db) {
    const file = sitePath(process.env.CORPUS_DB || "data/corpus.db");
    const opened = new Database(file, { readonly: true, fileMustExist: true });
    const version = opened.pragma("user_version", { simple: true });
    if (version !== SCHEMA_VERSION) {
      opened.close();
      throw new Error(`${file} was built by another version of this app. Rebuild it: npm run corpus -- build`);
    }
    db = opened;
    db.pragma("query_only = ON");
    db.pragma("mmap_size = 1073741824");
  }
  return db;
}
