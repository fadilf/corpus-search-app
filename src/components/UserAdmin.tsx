"use client";

import { useActionState, useState, useTransition } from "react";
import { inviteAction, linkAction, removeInviteAction, updateAction, type Result } from "@/app/admin/actions";
import type { UserListing } from "@/lib/users";

const METHOD: Record<string, string> = { password: "Password", github: "GitHub", google: "Google", oidc: "Single sign-on" };
const date = (t: number) => new Date(t).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });

/** The outcome of the last action: a problem, or a link to pass on. Links are shown once, because only a hash is stored. */
function Outcome({ result }: { result: Result | null }) {
  const [copied, setCopied] = useState(0);
  if (result?.error) return <p className="notice error" role="alert">{result.error}</p>;
  if (!result?.link) return null;
  const { url, email, kind } = result.link;
  return (
    <div className="notice" role="status">
      <p style={{ margin: "0 0 8px" }}>
        {kind === "invite" ? <>Send this invite to <b>{email}</b>.</> : <>Send this password-reset link to <b>{email}</b>. Their current password works until they use it.</>}{" "}
        Anyone with the link can use it. It works once, for 7 days, and won&rsquo;t be shown again.
      </p>
      <div className="copy-row">
        <input readOnly value={url} aria-label="Link" onFocus={(e) => e.target.select()} />
        <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(result.key), () => {})}>{copied === result.key ? "Copied" : "Copy"}</button>
      </div>
    </div>
  );
}

export function UserAdmin({ users, me, sharedId, defaultLimit, canReset }: { users: UserListing[]; me: string; sharedId: string; defaultLimit: number; canReset: boolean }) {
  const [invited, invite, inviting] = useActionState<Result | null, FormData>(inviteAction, null);
  const [changed, setChanged] = useState<Result | null>(null);
  const [busy, start] = useTransition();
  const act = (fn: () => Promise<Result>) => start(async () => {
    try { setChanged(await fn()); } catch { setChanged({ error: "That didn't work. Reload the page and try again.", key: Date.now() }); }
  });
  const latest = (invited?.key ?? 0) > (changed?.key ?? 0) ? invited : changed;

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <form action={invite} className="invite">
        <label>Invite by email<input name="email" type="email" required autoComplete="off" /></label>
        <label className="check"><input type="checkbox" name="admin" /> Admin</label>
        <button className="btn btn-primary" type="submit" disabled={inviting}>Create invite link</button>
      </form>
      <Outcome result={latest} />
      <div className="users" role="region" aria-label="Users" tabIndex={0}>
        <table>
          <thead><tr><th>User</th><th>Signs in with</th><th>Last sign-in</th><th>Questions, 24 h</th><th>Daily limit</th><th>Role</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {users.length === 0 && <tr><td colSpan={7}>No users yet.</td></tr>}
            {users.map((u) => {
              const who = u.name ?? u.email ?? u.id;
              return (
                <tr key={u.id} className={u.disabled ? "off" : undefined}>
                  <td><b>{who}</b>{u.id === me && " (you)"}{u.email && u.email !== who && <div className="muted">{u.email}</div>}{u.disabled && <div className="muted">Disabled</div>}</td>
                  <td>{u.id === sharedId ? "Shared password" : u.pending ? "Invited, not joined" : u.methods.map((m) => METHOD[m] ?? m).join(", ")}</td>
                  <td>{u.lastLogin ? date(u.lastLogin) : "Never"}</td>
                  <td>{u.usedToday}</td>
                  <td>
                    <input className="limit" type="number" min={0} step={1} aria-label={`Daily limit for ${who}`} placeholder={String(defaultLimit)} defaultValue={u.dailyLimit ?? ""} key={u.dailyLimit} disabled={busy}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                      onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== u.dailyLimit && e.target.validity.valid) act(() => updateAction(u.id, { dailyLimit: v })); }} />
                  </td>
                  <td>
                    {u.id === sharedId ? "Member" : (
                      <select aria-label={`Role of ${who}`} value={u.role} disabled={busy || u.id === me} onChange={(e) => { const role = e.target.value as "member" | "admin"; act(() => updateAction(u.id, { role })); }}>
                        <option value="member">Member</option><option value="admin">Admin</option>
                      </select>
                    )}
                  </td>
                  <td>
                    <div className="row-actions">
                      {u.email && !u.disabled && (u.pending || (canReset && u.hasPassword)) && <button type="button" className="btn" disabled={busy} onClick={() => act(() => linkAction(u.id, u.email!))}>{u.pending ? "New invite link" : "Password link"}</button>}
                      {u.pending && !u.disabled ? <button type="button" className="btn" disabled={busy} onClick={() => act(() => removeInviteAction(u.id))}>Remove</button>
                        : u.id !== me && <button type="button" className="btn" disabled={busy} onClick={() => act(() => updateAction(u.id, { disabled: !u.disabled }))}>{u.disabled ? "Enable" : "Disable"}</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
