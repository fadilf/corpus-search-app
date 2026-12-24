import type { Metadata } from "next";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { localAccounts, rememberInvite, signIn, signInMethods } from "@/auth";
import { getConfig } from "@/lib/config";
import { PASSWORD_MIN } from "@/lib/passwords";
import { UserError, usePasswordLink, userForLink } from "@/lib/users";

// The address holds a secret: keep it out of Referer headers and search engines.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

/** Where invite and password-reset links lead. Opening one changes nothing, so mail scanners and previews don't use it up. */
export default async function JoinPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  const { name } = getConfig();
  const user = userForLink(token);
  const invite = user?.linkKind === "invite";
  const external = invite ? signInMethods().external : [];

  async function setPassword(form: FormData) {
    "use server";
    if (!localAccounts) throw new Error("Password accounts are turned off");
    const password = String(form.get("password") ?? "");
    let problem = password === form.get("again") ? null : "The two passwords don't match.";
    let email: string | null = null;
    if (!problem) {
      try {
        ({ email } = await usePasswordLink(token, password, String(form.get("name") ?? "")));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        problem = e.message;
      }
    }
    if (problem) redirect(`/join/${token}?error=${encodeURIComponent(problem)}`);
    try {
      await signIn("local", { email, password, redirectTo: "/" });
    } catch (e) {
      if (e instanceof AuthError) redirect("/signin?done=1");
      throw e;
    }
  }

  return (
    <main className="center">
      <div className="card">
        <h1>{name}</h1>
        {!user ? <p className="notice error" role="alert">This link has expired or was already used. Ask for a new one.</p> : (
          <>
            <p style={{ margin: 0, color: "var(--ink-2)" }}>{invite ? "You've been invited to join as " : "Set a new password for "}<b>{user.email}</b>.</p>
            {error && <p className="notice error" role="alert">{error}</p>}
            {external.map((p) => (
              <form key={p.id} action={async () => { "use server"; await rememberInvite(token); await signIn(p.id, { redirectTo: "/" }); }}>
                <button className="btn btn-primary" type="submit">Continue with {p.name}</button>
              </form>
            ))}
            {localAccounts ? (
              <form action={setPassword}>
                {external.length > 0 && <p className="hint">Or choose a password:</p>}
                {invite && <label>Your name (optional)<input name="name" autoComplete="name" maxLength={100} defaultValue={user.name ?? ""} /></label>}
                <input type="hidden" name="username" autoComplete="username" value={user.email ?? ""} readOnly />
                <label>New password<input name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required aria-describedby="rule" /></label>
                <p className="hint" id="rule">At least {PASSWORD_MIN} characters.</p>
                <label>Repeat password<input name="again" type="password" autoComplete="new-password" required /></label>
                <button className="btn btn-primary" type="submit">{invite ? "Create account" : "Set password"}</button>
              </form>
            ) : external.length === 0 && <p className="notice">Password accounts are turned off on this site. Use another way to sign in.</p>}
          </>
        )}
      </div>
    </main>
  );
}
