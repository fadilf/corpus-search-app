import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sitePath } from "./paths";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * Where the page files (PDFs or images) live; the database holds each page's key. Set PDF_SOURCE to either
 *   a folder                        e.g. files or file:///srv/scans; relative to the site folder
 *   s3://bucket/optional/prefix     S3 or any S3-compatible store (Cloudflare R2: also set S3_ENDPOINT)
 */
export interface FileStore {
  get(key: string): Promise<Uint8Array | null>;
}

class LocalStore implements FileStore {
  constructor(private root: string) {}
  async get(key: string) {
    const file = path.join(this.root, key);
    if (!file.startsWith(this.root + path.sep)) return null; // keys never escape the root
    try {
      return new Uint8Array(await fs.readFile(file));
    } catch (e: any) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
}

class S3Store implements FileStore {
  private client = new S3Client({
    region: process.env.S3_REGION ?? "auto",
    endpoint: process.env.S3_ENDPOINT || undefined,
  });
  constructor(private bucket: string, private prefix: string) {}
  async get(key: string) {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
      return res.Body ? await res.Body.transformToByteArray() : null;
    } catch (e: any) {
      if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null;
      throw e;
    }
  }
}

let store: FileStore | null = null;
export function getFileStore(): FileStore {
  if (store) return store;
  // Unset: where `corpus import folder` puts them, else the older default.
  const src = process.env.PDF_SOURCE || (existsSync(sitePath("bundle/files")) ? "bundle/files" : "data/pdfs");
  if (!/^[a-z][a-z0-9+.-]+:/i.test(src)) return (store = new LocalStore(sitePath(src)));
  const url = new URL(src);
  if (url.protocol === "file:") store = new LocalStore(sitePath(fileURLToPath(url)));
  else if (url.protocol === "s3:") store = new S3Store(url.hostname, url.pathname.replace(/^\//, "").replace(/([^/])$/, "$1/"));
  else throw new Error(`Unsupported PDF_SOURCE ${src}`);
  return store;
}
