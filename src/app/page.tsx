import { redirect } from "next/navigation";
import { requireReader } from "@/auth";
import { agentEnabled } from "@/lib/config";

export default async function Home() {
  // Visitors to a public site start with search; the agent needs an account.
  redirect((await requireReader("/")) && agentEnabled() ? "/agent" : "/search");
}
