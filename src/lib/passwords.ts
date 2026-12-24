import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;

const PARAMS = { N: 2 ** 15, r: 8, p: 3 };
const derive = (password: string, salt: Buffer, { N, r, p } = PARAMS) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize("NFC"), salt, 32, { N, r, p, maxmem: 256 * N * r }, (e, key) => (e ? reject(e) : resolve(key))));

/** What is wrong with a new password, or null. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64"), key.toString("base64")].join("$");
}

/** With no stored hash it takes as long and fails, so timing doesn't show which accounts exist. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (password.length > PASSWORD_MAX) return false;
  if (!stored) { await derive(password, Buffer.alloc(16)); return false; }
  const [, N, r, p, salt, key] = stored.split("$");
  const expected = Buffer.from(key, "base64");
  return timingSafeEqual(await derive(password, Buffer.from(salt, "base64"), { N: Number(N), r: Number(r), p: Number(p) }), expected);
}

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** Constant-time comparison (hashing first makes the lengths equal). */
export const sameSecret = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
