import { cache } from "react";
import NextAuth, { type NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getConfig } from "@/lib/config";
import { sameSecret, sha256 } from "@/lib/passwords";
import { allowAttempt, anyPasswords, clearAttempts, getUser, SHARED_ID, signInExternal, signInPassword, signInShared, userByIdentity, type User } from "@/lib/users";

/**
 * Sign-in with any of: GitHub, Google, an OpenID Connect provider (AUTH_OIDC_*), an email and
 * password (accounts an admin invited; AUTH_LOCAL=0 turns them off), and one password shared by
 * everyone (AUTH_PASSWORD). Who may join is set under `access` in corpus.yaml and by
 * AUTH_ALLOWED_EMAILS. AUTH_DISABLED=1 skips sign-in entirely, and is refused when NODE_ENV=production.
 *
 * The session cookie only names a user; the account is looked up on every request, so disabling
 * someone or changing their role takes effect at once.
 */
const env = process.env;
export const localAccounts = env.AUTH_LOCAL !== "0";

/** The address the request came from, as seen by the nearest proxy. */
async function clientAddress() {
  return (await headers()).get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}

type Provider = Exclude<NextAuthConfig["providers"][number], (...args: any) => any>;
const external: { id: string; name: string; provider: NextAuthConfig["providers"][number] }[] = [];
if (env.AUTH_GITHUB_ID) external.push({ id: "github", name: "GitHub", provider: GitHub });
if (env.AUTH_GOOGLE_ID) external.push({ id: "google", name: "Google", provider: Google });
if (env.AUTH_OIDC_ISSUER) {
  const name = env.AUTH_OIDC_NAME || "single sign-on";
  // idToken: false reads the profile from the userinfo endpoint: some providers leave the email out of the ID token.
  external.push({ id: "oidc", name, provider: { id: "oidc", name, type: "oidc", idToken: false, issuer: env.AUTH_OIDC_ISSUER, clientId: env.AUTH_OIDC_ID, clientSecret: env.AUTH_OIDC_SECRET } as Provider });
}

const providers: NextAuthConfig["providers"] = external.map((e) => e.provider);
if (localAccounts) {
  providers.push(Credentials({
    id: "local",
    credentials: { email: {}, password: {} },
    authorize: async (c) => {
      const user = await signInPassword(c?.email, c?.password, await clientAddress());
      return typeof user === "string" ? null : { id: user.id };
    },
  }));
}
if (env.AUTH_PASSWORD) {
  providers.push(Credentials({
    id: "password",
    credentials: { password: {} },
    authorize: async (c) => {
      const key = `shared-password ${await clientAddress()}`;
      if (typeof c?.password === "string" && c.password && allowAttempt({ [key]: 20 }) && sameSecret(c.password, env.AUTH_PASSWORD!)) {
        clearAttempts(key);
        const user = signInShared();
        return user && { id: user.id };
      }
      await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
      return null;
    },
  }));
}

/** The email address the provider vouches for, or null. Only a verified address may lead to an existing account. */
async function verifiedEmail(provider: string, profile: Record<string, any>, accessToken?: string): Promise<string | null> {
  if (provider === "github") {
    const res = await fetch("https://api.github.com/user/emails", { headers: { Authorization: `Bearer ${accessToken}`, "User-Agent": "corpus-search" } });
    if (!res.ok) throw new Error(`GitHub did not list the account's email addresses (${res.status})`);
    const verified = ((await res.json()) as { email: string; primary: boolean; verified: boolean }[]).filter((e) => e.verified);
    return (verified.find((e) => e.primary) ?? verified[0])?.email ?? null;
  }
  // Some providers, such as Entra ID, never say whether an address is verified; the operator can vouch for theirs.
  const trusted = profile.email_verified === true || profile.email_verified === "true" || (provider === "oidc" && env.AUTH_OIDC_TRUST_EMAIL === "1");
  return trusted && typeof profile.email === "string" ? profile.email : null;
}

const INVITE_COOKIE = "invite";

/** Changes whenever sessions made so far must end. */
const sessionStamp = (user: User) => `${user.sessions}${user.id === SHARED_ID ? `-${sha256(env.AUTH_PASSWORD ?? "").slice(0, 16)}` : ""}`;

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt" },
  pages: { signIn: "/signin", error: "/signin" },
  callbacks: {
    signIn: async ({ account, profile, user }) => {
      if (!account || account.type === "credentials") return true;
      const p = (profile ?? {}) as Record<string, any>;
      const jar = await cookies();
      const result = signInExternal(
        { provider: account.provider, subject: account.providerAccountId, email: await verifiedEmail(account.provider, p, account.access_token), name: user.name },
        { ...getConfig().access, allowed: (env.AUTH_ALLOWED_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean) },
        jar.get(INVITE_COOKIE)?.value,
      );
      if ("denied" in result) return `/signin?error=${result.denied}`;
      if (jar.has(INVITE_COOKIE)) jar.delete(INVITE_COOKIE);
      return true;
    },
    // `account` is set only while signing in.
    jwt: ({ token, account, user }) => {
      if (!account) return token;
      const u = account.type === "credentials" ? getUser(user.id!) : userByIdentity(account.provider, account.providerAccountId);
      return u ? { uid: u.id, stamp: sessionStamp(u) } : null;
    },
    session: ({ session, token }) => ({ expires: session.expires, uid: token.uid, stamp: token.stamp }) as any,
  },
});

/** Remembers an invite while its owner signs in with GitHub, Google or single sign-on. */
export async function rememberInvite(token: string) {
  (await cookies()).set(INVITE_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: (await siteOrigin()).startsWith("https:"), maxAge: 600, path: "/" });
}

/** This site's address, for links to send to people. */
export async function siteOrigin(): Promise<string> {
  if (env.AUTH_URL) return new URL(env.AUTH_URL).origin;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  return `${h.get("x-forwarded-proto")?.split(",")[0] ?? "http"}://${host}`;
}

export const authDisabled = () => {
  if (env.AUTH_DISABLED === "1") {
    if (env.NODE_ENV === "production") throw new Error("AUTH_DISABLED is not allowed in production");
    return true;
  }
  return false;
};

type CurrentUser = Pick<User, "id" | "name" | "email" | "role" | "dailyLimit">;
const DEVELOPER: CurrentUser = { id: "local-dev", name: null, email: null, role: "admin", dailyLimit: null };

/** The signed-in user, or null. */
export const currentUser = cache(async (): Promise<CurrentUser | null> => {
  if (authDisabled()) return DEVELOPER;
  const session = (await auth()) as { uid?: string; stamp?: string } | null;
  const user = session?.uid ? getUser(session.uid) : null;
  if (!user || user.disabled || session!.stamp !== sessionStamp(user)) return null;
  if (user.id === SHARED_ID && !env.AUTH_PASSWORD) return null;
  return user;
});

/** For pages: the signed-in user, or a redirect to sign-in. */
export async function requireUser(callbackPath = "/"): Promise<CurrentUser> {
  return (await currentUser()) ?? redirect(`/signin?callbackUrl=${encodeURIComponent(callbackPath)}`);
}

/** For search and corpus pages: like requireUser, but null for a visitor when anyone may read. */
export async function requireReader(callbackPath: string): Promise<CurrentUser | null> {
  return getConfig().access.read === "public" ? currentUser() : requireUser(callbackPath);
}

/** For admin pages and actions. Others are told the page doesn't exist. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser("/admin");
  return user.role === "admin" ? user : notFound();
}

/** For API routes that serve the corpus: a 401 Response if this visitor may not read it, else null. */
export async function apiGuard(): Promise<Response | null> {
  if (getConfig().access.read === "public" || (await currentUser())) return null;
  return Response.json({ error: "Sign in required" }, { status: 401 });
}

/** Ways to sign in that this site offers. */
export const signInMethods = () => ({
  local: localAccounts && anyPasswords(),
  shared: !!env.AUTH_PASSWORD,
  external: external.map(({ id, name }) => ({ id, name })),
});

/** What the sidebar shows about the account. */
export type Account = { signedIn: boolean; name: string | null; admin: boolean };
export const accountOf = (user: CurrentUser | null): Account =>
  ({ signedIn: !!user, name: user && !authDisabled() ? user.name ?? user.email ?? "Signed in" : null, admin: user?.role === "admin" });
