import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn, signInMethods } from "@/auth";
import { getConfig } from "@/lib/config";

const ERRORS: Record<string, string> = {
  NotInvited: "This account doesn't have access. Ask whoever runs this site for an invite.",
  AccessDenied: "This account doesn't have access. Ask whoever runs this site for an invite.",
  Disabled: "This account has been disabled.",
  LinkUsed: "That invite has expired or was already used. Ask for a new one.",
  CredentialsSignin: "That didn't match, or there were too many attempts. Check it and try again in a few minutes.",
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string; done?: string }> }) {
  const { callbackUrl, error, done } = await searchParams;
  // Only same-site paths are honoured as a return address.
  const target = callbackUrl && /^\/(?![/\\])/.test(callbackUrl) ? callbackUrl : "/";
  const { name, description, access } = getConfig();
  const { local, shared, external } = signInMethods();

  async function withCredentials(provider: "local" | "password", form: FormData) {
    "use server";
    try {
      await signIn(provider, { email: form.get("email"), password: form.get("password"), redirectTo: target });
    } catch (e) {
      // A wrong password throws an AuthError; success throws Next's redirect, which must pass through.
      if (e instanceof AuthError) redirect(`/signin?error=${e.type}&callbackUrl=${encodeURIComponent(target)}`);
      throw e;
    }
  }

  return (
    <main className="center">
      <div className="card">
        <h1>{name}</h1>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>{description ? `${description} ` : ""}{access.read === "public" ? "Sign in to use the agent." : "Sign in to continue."}</p>
        {error && <p className="notice error" role="alert">{ERRORS[error] ?? "Sign-in failed. Try again."}</p>}
        {done && !error && <p className="notice" role="status">Your password is set. Sign in with it below.</p>}
        {!local && !shared && !external.length && <p className="notice">Nobody can sign in here yet. If you run this site, create the first account: <code>npm run corpus -- user add you@example.org --admin</code></p>}
        {external.map((p) => (
          <form key={p.id} action={async () => { "use server"; await signIn(p.id, { redirectTo: target }); }}>
            <button className="btn btn-primary" type="submit">Continue with {p.name}</button>
          </form>
        ))}
        {local && (
          <form action={withCredentials.bind(null, "local")}>
            <label>Email<input name="email" type="email" autoComplete="username" required /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className="btn btn-primary" type="submit">Sign in</button>
            <p className="hint">Forgot your password? Ask whoever runs this site for a reset link.</p>
          </form>
        )}
        {shared && (
          <form action={withCredentials.bind(null, "password")}>
            <label>{local || external.length ? "Shared password" : "Password"}<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className="btn btn-primary" type="submit">{local ? "Sign in with shared password" : "Sign in"}</button>
          </form>
        )}
        {access.read === "public" && <a href="/search">Search without signing in</a>}
      </div>
    </main>
  );
}
