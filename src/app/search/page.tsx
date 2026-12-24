import { Suspense } from "react";
import { accountOf, requireReader } from "@/auth";
import { CorpusProvider } from "@/components/CorpusContext";
import { getCorpusInfo } from "@/lib/corpus";
import { SearchView } from "@/components/SearchView";

export default async function SearchPage() {
  const user = await requireReader("/search");
  return (
    <CorpusProvider value={getCorpusInfo()}>
      <Suspense>
        <SearchView account={accountOf(user)} />
      </Suspense>
    </CorpusProvider>
  );
}
