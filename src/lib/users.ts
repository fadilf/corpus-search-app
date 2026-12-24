import { randomBytes } from "node:crypto";
import { appDb } from "./app-db";
import type { CorpusConfig } from "./config";
import { hashPassword, passwordProblem, sha256, verifyPassword } from "./passwords";

/** Accounts: who may sign in, by which means, and what an admin can change. Nothing here depends on the web framework. */

export type Role = "member" | "admin";
export type User = {
  id: string; email: string | null; name: string | null; role: Role; invited: boolean;
  hasPassword: boolean; sessions: number; disabled: boolean; dailyLimit: number | null; lastLogin: number | null;
};

/** A problem to show to the person, as opposed to a fault. */
export class UserError extends Error {}

/** Everyone who signs in with AUTH_PASSWORD is this one user. */
export const SHARED_ID = "shared";
/** How the shared user's conversations were filed before accounts existed. */
const SHARED_OLD_OWNER = "Archive user";

const DAY = 24 * 60 * 60 * 1000;
const INVITE_DAYS = 7;

const row = (r: any): User | null => !r ? null : {
  id: r.id, email: r.email, name: r.name, role: r.role, invited: !!r.invited, hasPassword: !!r.password,
  sessions: r.sessions, disabled: !!r.disabled, dailyLimit: r.daily_limit, lastLogin: r.last_login,
};

export function normalEmail(email: unknown): string | null {
  const e = typeof email === "string" ? email.trim().toLowerCase() : "";
  return e.length <= 254 && /^[^\s@,]+@[^\s@,]+$/.test(e) ? e : null;
}

export const getUser = (id: string) => row(appDb().prepare("SELECT * FROM users WHERE id = ?").get(id));
export const findByEmail = (email: string) => row(appDb().prepare("SELECT * FROM users WHERE email = ?").get(normalEmail(email)));

function insertUser(u: { id?: string; email: string | null; name?: string | null; role?: Role; invited: boolean }): User {
  const id = u.id ?? randomBytes(12).toString("base64url");
  appDb().prepare("INSERT INTO users (id, email, name, role, invited, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, u.email, u.name ?? null, u.role ?? "member", u.invited ? 1 : 0, Date.now());
  return getUser(id)!;
}

/**
 * Records a sign-in. Conversations from before accounts existed, filed under an email address, go to
 * whoever signs in with a provider that has verified it; an address an admin typed in is not enough.
 */
function signedIn(id: string, name?: string | null, verified?: string | null): User {
  const db = appDb();
  db.prepare("UPDATE users SET last_login = ?, name = COALESCE(name, ?) WHERE id = ?").run(Date.now(), name?.trim() || null, id);
  for (const table of ["chats", "turns"]) {
    if (id === SHARED_ID) db.prepare(`UPDATE ${table} SET owner = ? WHERE owner = ?`).run(id, SHARED_OLD_OWNER);
    else if (verified) db.prepare(`UPDATE ${table} SET owner = ? WHERE owner LIKE '%@%' AND lower(owner) = ?`).run(id, verified);
  }
  return getUser(id)!;
}

// --- signing in ---

/** The part of corpus.yaml's `access` that decides who may join without an invite. */
export type SignupRules = Pick<CorpusConfig["access"], "signup" | "domains"> & { /** AUTH_ALLOWED_EMAILS */ allowed?: string[] };

function admitted(email: string | null, { signup, domains, allowed = [] }: SignupRules): boolean {
  if (signup === "open") return true;
  if (!email) return false;
  const inDomain = (d: string) => email.endsWith(`@${d.replace(/^@/, "").toLowerCase()}`);
  if (signup === "domain" && domains.some(inDomain)) return true;
  return allowed.some((a) => (a.startsWith("@") ? inDomain(a) : normalEmail(a) === email));
}

export type Denied = "NotInvited" | "Disabled" | "LinkUsed";

/**
 * Signs in someone GitHub, Google or an OpenID Connect provider has identified, creating the
 * account if they may join. `email` must be null unless the provider has verified it: it decides
 * whose account and conversations they get.
 */
export function signInExternal(who: { provider: string; subject: string; email: string | null; name?: string | null }, rules: SignupRules, inviteToken?: string): { user: User } | { denied: Denied } {
  const db = appDb();
  return db.transaction((): { user: User } | { denied: Denied } => {
    const email = normalEmail(who.email);
    const link = db.prepare("INSERT INTO identities (provider, subject, user_id) VALUES (?, ?, ?)");
    const known = db.prepare("SELECT user_id FROM identities WHERE provider = ? AND subject = ?").pluck().get(who.provider, who.subject) as string | undefined;
    let user = known ? getUser(known) : null;
    if (!user && inviteToken) {
      user = userForLink(inviteToken, "invite");
      if (!user) return { denied: "LinkUsed" };
      link.run(who.provider, who.subject, user.id);
    }
    if (!user && email) {
      user = findByEmail(email);
      if (user && !user.disabled) link.run(who.provider, who.subject, user.id);
    }
    if (user?.disabled) return { denied: "Disabled" };
    // People let in by a rule must still satisfy it; admins and invited people don't depend on one.
    if (user ? !user.invited && user.role !== "admin" && !admitted(email, rules) : !admitted(email, rules)) return { denied: "NotInvited" };
    if (!user) {
      user = insertUser({ email, name: who.name, invited: false });
      link.run(who.provider, who.subject, user.id);
    }
    // They have an account now, so an unused invite is done with. A reset link stays.
    db.prepare("DELETE FROM links WHERE user_id = ? AND kind = 'invite'").run(user.id);
    return { user: signedIn(user.id, who.name, email) };
  }).immediate();
}

export const userByIdentity = (provider: string, subject: string) =>
  row(appDb().prepare("SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.subject = ?").get(provider, subject));

const WINDOW = 15 * 60 * 1000;
/** Counts a sign-in attempt; false when there have been too many in 15 minutes. Counted before checking, so parallel guesses count too. */
export function allowAttempt(limits: Record<string, number>): boolean {
  const db = appDb(), now = Date.now();
  return db.transaction(() => {
    db.prepare("DELETE FROM attempts WHERE at <= ?").run(now - WINDOW);
    const count = db.prepare("SELECT COUNT(*) FROM attempts WHERE key = ?").pluck();
    const ok = Object.entries(limits).every(([key, max]) => (count.get(key) as number) < max);
    if (ok) for (const key of Object.keys(limits)) db.prepare("INSERT INTO attempts (key, at) VALUES (?, ?)").run(key, now);
    return ok;
  }).immediate();
}
export function clearAttempts(...keys: string[]) {
  for (const key of keys) appDb().prepare("DELETE FROM attempts WHERE key = ?").run(key);
}

/** Checks an email and password. `client` is the address the request came from. */
export async function signInPassword(email: unknown, password: unknown, client: string): Promise<User | "wrong" | "slow-down"> {
  const e = normalEmail(email);
  if (!e || typeof password !== "string" || !password) return "wrong";
  // The first limit stops one guesser; the second stops many, while making it hard to lock someone else out.
  const keys = { [`${e} ${client}`]: 10, [e]: 50 };
  if (!allowAttempt(keys)) return "slow-down";
  const stored = appDb().prepare("SELECT id, password, disabled FROM users WHERE email = ?").get(e) as any;
  if (!(await verifyPassword(password, stored?.password ?? null)) || stored.disabled) return "wrong";
  clearAttempts(...Object.keys(keys));
  return signedIn(stored.id);
}

export function signInShared(): User | null {
  const user = getUser(SHARED_ID) ?? insertUser({ id: SHARED_ID, email: null, name: "Archive user", invited: true });
  return user.disabled ? null : signedIn(SHARED_ID);
}

/** Whether anyone signs in with an email and password, so the form is worth showing. */
export const anyPasswords = () => appDb().prepare("SELECT 1 FROM users WHERE password IS NOT NULL LIMIT 1").get() !== undefined;

// --- links ---

export type LinkKind = "invite" | "reset";

/** Makes a single-use link token: an invite if the person has never been able to sign in, else a password reset. Replaces any earlier one. */
export function createLink(userId: string): { token: string; kind: LinkKind } {
  const db = appDb();
  const user = getUser(userId);
  if (!user) throw new UserError("There is no such user.");
  if (!user.email) throw new UserError("This account has no email address, so it can't have a password.");
  if (user.disabled) throw new UserError("This account is disabled. Enable it first.");
  // An admin who used a link themselves would be in the account. Someone with a password would notice it had changed; others wouldn't.
  if (!user.hasPassword && !isPending(user)) throw new UserError("This person signs in with a provider, so there is no password to reset.");
  const kind: LinkKind = isPending(user) ? "invite" : "reset";
  const token = randomBytes(24).toString("base64url");
  db.prepare("INSERT OR REPLACE INTO links (user_id, token_hash, kind, expires_at) VALUES (?, ?, ?, ?)").run(userId, sha256(token), kind, Date.now() + INVITE_DAYS * DAY);
  return { token, kind };
}

const isPending = (u: User) => !u.hasPassword && u.id !== SHARED_ID && !appDb().prepare("SELECT 1 FROM identities WHERE user_id = ?").get(u.id);

/** The user a link is for; null if it was used, replaced, has expired, or the account is disabled. */
export function userForLink(token: string, kind?: LinkKind): (User & { linkKind: LinkKind }) | null {
  const r = appDb().prepare("SELECT u.*, l.kind FROM links l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.expires_at > ? AND u.disabled = 0").get(sha256(token), Date.now()) as any;
  return r && (!kind || r.kind === kind) ? { ...row(r)!, linkKind: r.kind } : null;
}

/** Uses a link to set a password, which ends the user's other sessions. */
export async function usePasswordLink(token: string, password: string, name?: string): Promise<User> {
  const problem = passwordProblem(password);
  if (problem) throw new UserError(problem);
  if (!userForLink(token)) throw new UserError("This link has expired or was already used. Ask for a new one.");
  const hash = await hashPassword(password);
  const db = appDb();
  return db.transaction(() => {
    const user = userForLink(token); // again: hashing took a moment, and links work once
    if (!user) throw new UserError("This link has expired or was already used. Ask for a new one.");
    db.prepare("DELETE FROM links WHERE user_id = ?").run(user.id);
    db.prepare("UPDATE users SET password = ?, sessions = sessions + 1, name = COALESCE(?, name) WHERE id = ?").run(hash, name?.trim().slice(0, 100) || null, user.id);
    return getUser(user.id)!;
  }).immediate();
}

// --- administration ---

/** Adds someone by email. The admin vouches for the address: whoever proves they own it gets this account. */
export function inviteUser(email: string, role: Role = "member"): User {
  const e = normalEmail(email);
  if (!e) throw new UserError(`"${email}" is not an email address.`);
  if (findByEmail(e)) throw new UserError(`${e} already has an account.`);
  return insertUser({ email: e, role, invited: true });
}

export type UserListing = User & { pending: boolean; usedToday: number; methods: string[] };

export function listUsers(): UserListing[] {
  const db = appDb();
  const used = db.prepare("SELECT COUNT(*) FROM turns WHERE owner = ? AND at > ?").pluck();
  const providers = db.prepare("SELECT DISTINCT provider FROM identities WHERE user_id = ? ORDER BY provider").pluck();
  return (db.prepare("SELECT * FROM users ORDER BY COALESCE(name, email), id").all() as any[]).map((r) => {
    const u = row(r)!;
    return { ...u, pending: isPending(u), usedToday: used.get(u.id, Date.now() - DAY) as number, methods: [...(u.hasPassword ? ["password"] : []), ...(providers.all(u.id) as string[])] };
  });
}

/** Changes a user. `by` is the admin's own id, so that they can't lock themselves out. */
export function updateUser(id: string, change: { role?: Role; disabled?: boolean; dailyLimit?: number | null }, by?: string): User {
  const db = appDb();
  return db.transaction(() => {
    const user = getUser(id);
    if (!user) throw new UserError("There is no such user.");
    const { role = user.role, disabled = user.disabled, dailyLimit = user.dailyLimit } = change;
    if (role !== "member" && role !== "admin") throw new UserError("Unknown role.");
    if (dailyLimit !== null && !(Number.isInteger(dailyLimit) && dailyLimit >= 0)) throw new UserError("The daily limit must be a whole number, 0 or more.");
    if (id === SHARED_ID && role === "admin") throw new UserError("The shared password can't have admin rights.");
    const losesAdmin = user.role === "admin" && !user.disabled && (role !== "admin" || disabled);
    if (losesAdmin && id === by) throw new UserError("You can't remove your own admin rights or disable yourself. Ask another admin.");
    if (losesAdmin && !db.prepare("SELECT 1 FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?").get(id)) throw new UserError("This is the only admin.");
    db.prepare("UPDATE users SET role = ?, disabled = ?, daily_limit = ? WHERE id = ?").run(role, disabled ? 1 : 0, dailyLimit, id);
    // Disabling ends sessions for good: enabling again doesn't revive them. It also cancels an open link.
    if (disabled && !user.disabled) {
      db.prepare("UPDATE users SET sessions = sessions + 1 WHERE id = ?").run(id);
      db.prepare("DELETE FROM links WHERE user_id = ?").run(id);
    }
    return getUser(id)!;
  }).immediate();
}

/** Withdraws an invite nobody has used. */
export function removeInvite(id: string) {
  const user = getUser(id);
  if (!user || !isPending(user)) throw new UserError("Only unused invites can be removed. Disable the account instead.");
  appDb().prepare("DELETE FROM users WHERE id = ?").run(id);
}
