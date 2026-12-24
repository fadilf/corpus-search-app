"use server";

import { revalidatePath } from "next/cache";
import { localAccounts, requireAdmin, signInMethods, siteOrigin } from "@/auth";
import { createLink, inviteUser, removeInvite, updateUser, UserError, type Role } from "@/lib/users";

/** Every action checks for an admin itself: actions can be called without going through the page. */

export type Result = { error?: string; link?: { url: string; email: string; kind: "invite" | "reset" }; key: number };

async function run(fn: (adminId: string) => Promise<Partial<Result>> | Partial<Result> | void): Promise<Result> {
  const admin = await requireAdmin();
  let result: Partial<Result> = {};
  try {
    result = (await fn(admin.id)) ?? {};
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    result = { error: e.message };
  }
  revalidatePath("/admin");
  return { ...result, key: Date.now() };
}

async function link(id: string, email: string): Promise<Partial<Result>> {
  const { token, kind } = createLink(id);
  return { link: { url: `${await siteOrigin()}/join/${token}`, email, kind } };
}

export async function inviteAction(_: unknown, form: FormData): Promise<Result> {
  return run(async () => {
    if (!localAccounts && !signInMethods().external.length) throw new UserError("There is no way for them to sign in: password accounts are off and no provider is set up.");
    const user = inviteUser(String(form.get("email") ?? ""), form.get("admin") ? "admin" : "member");
    return link(user.id, user.email!);
  });
}

export async function linkAction(id: string, email: string): Promise<Result> {
  return run(() => link(id, email));
}

export async function updateAction(id: string, change: { role?: Role; disabled?: boolean; dailyLimit?: number | null }): Promise<Result> {
  return run((admin) => { updateUser(id, change, admin); });
}

export async function removeInviteAction(id: string): Promise<Result> {
  return run(() => { removeInvite(id); });
}
