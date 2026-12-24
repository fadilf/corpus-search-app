import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "users-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.APP_DB = path.join(dir, "app.db");
import { appDb } from "../src/lib/app-db.ts";
import { createChat, dailyLimits, listChats, loadChat, takeTurn } from "../src/lib/chats.ts";
import { parseConfig } from "../src/lib/config.ts";
import { allowAttempt, createLink, findByEmail, getUser, inviteUser, listUsers, removeInvite, SHARED_ID, signInExternal, signInPassword, signInShared, updateUser, usePasswordLink, userForLink, type SignupRules } from "../src/lib/users.ts";

beforeEach(() => { for (const t of ["chats", "turns", "links", "identities", "users", "attempts"]) appDb().exec(`DELETE FROM ${t}`); });

const INVITE: SignupRules = { signup: "invite", domains: [] };
const OPEN: SignupRules = { signup: "open", domains: [] };
const google = (subject: string, email: string | null, name = "Someone") => ({ provider: "google", subject, email, name });
const ok = (r: ReturnType<typeof signInExternal>) => { assert.ok("user" in r, JSON.stringify(r)); return r.user; };
const denied = (r: ReturnType<typeof signInExternal>) => ("denied" in r ? r.denied : `allowed ${r.user.id}`);

test("closed by default: only invited people, listed addresses and allowed domains get in", () => {
  assert.equal(denied(signInExternal(google("1", "a@x.org"), INVITE)), "NotInvited");
  assert.equal(listUsers().length, 0);
  const invited = inviteUser(" Ann@X.org ");
  assert.equal(ok(signInExternal(google("1", "ANN@x.org"), INVITE)).id, invited.id);
  const domain: SignupRules = { signup: "domain", domains: ["Uni.edu"] };
  assert.ok(ok(signInExternal(google("2", "b@uni.edu"), domain)));
  assert.equal(denied(signInExternal(google("3", "b@evil-uni.edu"), domain)), "NotInvited");
  assert.equal(denied(signInExternal(google("4", "b@sub.uni.edu"), domain)), "NotInvited");
  assert.equal(denied(signInExternal(google("5", null), domain)), "NotInvited");
  assert.ok(ok(signInExternal(google("6", "c@y.org"), { ...INVITE, allowed: ["C@y.org"] })));
  assert.ok(ok(signInExternal(google("7", null), OPEN)));
});

test("someone let in by a rule is refused once it no longer covers them; invited people are not", () => {
  const list = { ...INVITE, allowed: ["@x.org"] };
  ok(signInExternal(google("1", "a@x.org"), list));
  assert.equal(denied(signInExternal(google("1", "a@x.org"), INVITE)), "NotInvited");
  inviteUser("b@x.org");
  ok(signInExternal(google("2", "b@x.org"), list));
  ok(signInExternal(google("2", "b@x.org"), INVITE));
});

test("two sign-in methods join one account by verified email; an unverified one never does", () => {
  const a = ok(signInExternal(google("1", "a@x.org"), OPEN));
  assert.equal(ok(signInExternal({ provider: "github", subject: "9", email: "a@x.org" }, OPEN)).id, a.id);
  const stranger = ok(signInExternal({ provider: "oidc", subject: "7", email: null, name: "a@x.org" }, OPEN));
  assert.notEqual(stranger.id, a.id);
  assert.equal(ok(signInExternal(google("1", "new@x.org"), OPEN)).id, a.id, "the provider's own id outlasts a changed email");
});

test("chats from before accounts go to the owner of the verified email, and to nobody else", () => {
  createChat("oldchat-1", "Ann@x.org", "Hers");
  createChat("oldchat-2", "bob@x.org", "His");
  createChat("oldchat-3", "Archive user", "Shared");
  takeTurn("Ann@x.org", { user: 5, site: 5 });
  assert.equal(listChats(ok(signInExternal(google("0", null, "Ann@x.org"), OPEN)).id).length, 0);
  const ann = ok(signInExternal(google("1", "ann@x.org"), OPEN));
  assert.deepEqual(listChats(ann.id).map((c) => c.title), ["Hers"]);
  assert.equal(listUsers().find((u) => u.id === ann.id)!.usedToday, 1);
  assert.deepEqual(listChats(signInShared()!.id).map((c) => c.title), ["Shared"]);
  assert.equal(loadChat("oldchat-2", ann.id), null);
});

test("invite links: choose a password or connect a provider, once", async () => {
  const u = inviteUser("a@x.org", "admin");
  const { token, kind } = createLink(u.id);
  assert.equal(kind, "invite");
  assert.equal(userForLink(token)!.id, u.id);
  assert.ok(!JSON.stringify(appDb().prepare("SELECT * FROM links").all()).includes(token), "only a hash is stored");
  await assert.rejects(usePasswordLink(token, "short"), /at least 10/);
  // Two uses at once: one wins.
  const both = await Promise.allSettled([usePasswordLink(token, "correct horse", "Ann"), usePasswordLink(token, "battery staple")]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(userForLink(token), null);

  // Connecting a provider account whose own address is different, or unverified.
  const v = inviteUser("b@x.org");
  const second = createLink(v.id).token;
  assert.equal(ok(signInExternal(google("5", "other@gmail.com"), INVITE, second)).id, v.id);
  assert.equal(denied(signInExternal(google("6", "third@gmail.com"), INVITE, second)), "LinkUsed");
});

test("nobody gets into a provider account, or old chats, through an address an admin typed in", async () => {
  const u = ok(signInExternal(google("1", "a@x.org"), OPEN));
  assert.throws(() => createLink(u.id), /no password to reset/);
  createChat("oldchat-1", "b@x.org", "Private");
  const b = inviteUser("b@x.org");
  await usePasswordLink(createLink(b.id).token, "correct horse");
  await signInPassword("b@x.org", "correct horse", "ip");
  assert.equal(listChats(b.id).length, 0);
  ok(signInExternal(google("2", "b@x.org"), INVITE));
  assert.equal(listChats(b.id).length, 1);
});

test("links expire, are replaced by newer ones, and stop with the account", () => {
  const u = inviteUser("a@x.org");
  const first = createLink(u.id).token, second = createLink(u.id).token;
  assert.equal(userForLink(first), null);
  assert.ok(userForLink(second));
  updateUser(u.id, { disabled: true });
  assert.equal(userForLink(second), null);
  assert.throws(() => createLink(u.id), /disabled/);
  updateUser(u.id, { disabled: false });
  assert.equal(userForLink(second), null, "enabling doesn't revive the link");
  const third = createLink(u.id).token;
  appDb().prepare("UPDATE links SET expires_at = ?").run(Date.now() - 1);
  assert.equal(userForLink(third), null);
});

test("a reset link can't be used to connect a provider, and signing in doesn't cancel it", async () => {
  const u = inviteUser("a@x.org");
  await usePasswordLink(createLink(u.id).token, "correct horse");
  const { token, kind } = createLink(u.id);
  assert.equal(kind, "reset");
  assert.equal(denied(signInExternal(google("1", "evil@x.org"), INVITE, token)), "LinkUsed");
  ok(signInExternal(google("2", "a@x.org"), INVITE));
  const before = getUser(u.id)!.sessions;
  await usePasswordLink(token, "battery staple");
  assert.equal(getUser(u.id)!.sessions, before + 1, "other sessions end");
  assert.equal(await signInPassword("a@x.org", "correct horse", "ip"), "wrong");
  assert.equal((await signInPassword("A@x.org", "battery staple", "ip") as any).id, u.id);
});

test("password sign-in: wrong, unknown and disabled look the same; guessing is limited per address", async () => {
  const u = inviteUser("a@x.org");
  await usePasswordLink(createLink(u.id).token, "correct horse");
  assert.equal(await signInPassword("nobody@x.org", "correct horse", "ip"), "wrong");
  assert.equal(await signInPassword("a@x.org", undefined, "ip"), "wrong");
  const guesses = await Promise.all(Array.from({ length: 12 }, () => signInPassword("a@x.org", "wrong wrong", "bad ip")));
  assert.equal(guesses.filter((g) => g === "slow-down").length, 2);
  assert.equal(await signInPassword("a@x.org", "correct horse", "bad ip"), "slow-down");
  assert.equal(typeof await signInPassword("a@x.org", "correct horse", "good ip"), "object", "others can still get in");
  updateUser(u.id, { disabled: true });
  assert.equal(await signInPassword("a@x.org", "correct horse", "other ip"), "wrong");
  assert.ok(allowAttempt({ k: 1 }));
  assert.ok(!allowAttempt({ k: 1 }));
  appDb().prepare("UPDATE attempts SET at = at - 1000 * 60 * 16").run();
  assert.ok(allowAttempt({ k: 1 }));
});

test("admin changes: the last admin and yourself are protected, disabling ends sessions", () => {
  const a = inviteUser("a@x.org", "admin"), b = inviteUser("b@x.org");
  assert.throws(() => updateUser(a.id, { role: "member" }), /only admin/);
  assert.throws(() => updateUser(a.id, { disabled: true }), /only admin/);
  updateUser(b.id, { role: "admin" });
  assert.throws(() => updateUser(a.id, { disabled: true }, a.id), /yourself/);
  assert.equal(updateUser(b.id, { disabled: true }, a.id).sessions, 2);
  assert.equal(denied(signInExternal(google("1", "b@x.org"), OPEN)), "Disabled");
  assert.throws(() => updateUser(a.id, { dailyLimit: -1 }), /whole number/);
  assert.throws(() => updateUser(a.id, { role: "root" as any }), /Unknown role/);
  signInShared();
  assert.throws(() => updateUser(SHARED_ID, { role: "admin" }), /shared password/);
  assert.throws(() => createLink(SHARED_ID), /no email/);
  updateUser(SHARED_ID, { disabled: true });
  assert.equal(signInShared(), null);
  assert.throws(() => inviteUser("A@x.org"), /already has an account/);
  assert.throws(() => inviteUser("nonsense"), /not an email/);
  removeInvite(a.id);
  assert.equal(findByEmail("a@x.org"), null);
});

test("daily limits: per user, then for the whole site", () => {
  const limits = { user: 2, site: 3 };
  assert.deepEqual([1, 2, 3].map(() => takeTurn("u1", limits)), [null, null, "user"]);
  assert.deepEqual([1, 2].map(() => takeTurn("u2", limits)), [null, "site"]);
  assert.equal(takeTurn("u3", { user: 0, site: 9 }), "user");
  appDb().prepare("UPDATE turns SET at = at - 86400001").run();
  assert.equal(takeTurn("u1", limits), null);

  const config = { user_per_day: 40, site_per_day: 500 };
  delete process.env.AGENT_DAILY_LIMIT;
  assert.deepEqual(dailyLimits(null, config), { user: 40, site: 500 });
  process.env.AGENT_DAILY_LIMIT = "7";
  assert.equal(dailyLimits(null, config).user, 7);
  assert.equal(dailyLimits(0, config).user, 0);
  process.env.AGENT_DAILY_LIMIT = "forty";
  assert.throws(() => dailyLimits(null, config), /whole number/);
  delete process.env.AGENT_DAILY_LIMIT;
});

test("access settings", () => {
  const base = "name: X\ncollections: { a: { name: A } }\n";
  assert.deepEqual(parseConfig(base).access, { read: "signin", signup: "invite", domains: [], limits: { user_per_day: 40, site_per_day: 500 } });
  assert.equal(parseConfig(`${base}access: { limits: { site_per_day: 9 } }`).access.limits.user_per_day, 40);
  assert.throws(() => parseConfig(`${base}access: { signup: domain }`), /needs at least one entry/);
  assert.throws(() => parseConfig(`${base}access: { read: everyone }`));
});
