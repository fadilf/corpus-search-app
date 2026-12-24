import { accountOf, localAccounts, requireAdmin } from "@/auth";
import { CorpusProvider } from "@/components/CorpusContext";
import { Shell } from "@/components/Shell";
import { UserAdmin } from "@/components/UserAdmin";
import { dailyLimits } from "@/lib/chats";
import { agentEnabled, getConfig } from "@/lib/config";
import { getCorpusInfo } from "@/lib/corpus";
import { listUsers, SHARED_ID } from "@/lib/users";

const SIGNUP = { invite: "Only people you invite can join.", domain: "People you invite can join, and so can anyone with an email address at ", open: "Anyone with an account at one of the sign-in providers can join." };

/** Accounts and usage. Conversations are deliberately not shown: admins can't read other people's in the app. */
export default async function AdminPage() {
  const admin = await requireAdmin();
  const { access } = getConfig();
  const limits = dailyLimits(null, access.limits);
  const users = listUsers();
  const total = users.reduce((n, u) => n + u.usedToday, 0);
  return (
    <CorpusProvider value={getCorpusInfo()}>
      <Shell mode={null} account={accountOf(admin)} sideLabel="Navigation" startOpen={false}>
        <main className="wrap">
          <h1 style={{ margin: "0 0 8px", font: "600 24px/1.25 var(--serif)" }}>Users</h1>
          <p style={{ margin: "0 0 20px", color: "var(--ink-2)", maxWidth: 760 }}>
            {SIGNUP[access.signup]}{access.signup === "domain" && `${access.domains.join(", ")}.`}{process.env.AUTH_ALLOWED_EMAILS && access.signup !== "open" && " Addresses in AUTH_ALLOWED_EMAILS can join too."}
            {access.read === "public" ? ` Search is open to everyone${agentEnabled() ? "; the agent needs an account" : ""}.` : ""}
            {agentEnabled() ? ` In the last 24 hours, ${total} of ${access.limits.site_per_day} questions were asked across the site.` : " The agent is turned off (LLM_PROVIDER=none)."}
          </p>
          <UserAdmin me={admin.id} sharedId={SHARED_ID} defaultLimit={limits.user} canReset={localAccounts} users={users} />
        </main>
      </Shell>
    </CorpusProvider>
  );
}
