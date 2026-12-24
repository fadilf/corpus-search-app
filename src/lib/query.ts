/**
 * Turns the search box's syntax into a safe SQLite FTS5 MATCH expression.
 *
 *   word           must appear (whole word, case-insensitive)
 *   "two words"    exact phrase
 *   word*          prefix
 *   a OR b         either
 *   -word -"a b"   exclude
 *
 * Every term is emitted as a quoted FTS5 string, so user input can never
 * inject FTS5 operators or cause a syntax error.
 */

export type ParsedQuery =
  | {
      ok: true;
      /** Region-level expression: the whole query applied to a single region (used by the agent's search tool). */
      match: string;
      /** Page-level semantics: every group must match somewhere on the page… */
      groups: string[];
      /** …and no exclusion may match anywhere on the page. */
      negatives: string[];
      /** Any positive term, for finding and highlighting the matching regions on a page. */
      any: string;
      terms: string[];
    }
  | { ok: false; error: string };

type Token =
  | { kind: "term"; text: string; phrase: boolean; prefix: boolean; negated: boolean }
  | { kind: "or" };

const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  const re = /(-?)"([^"]*)"(\*?)|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    if (m[4] !== undefined) {
      let word = m[4];
      if (word === "OR") { tokens.push({ kind: "or" }); continue; }
      let negated = false;
      if (word.startsWith("-") && word.length > 1) { negated = true; word = word.slice(1); }
      let prefix = false;
      if (word.endsWith("*")) { prefix = true; word = word.replace(/\*+$/, ""); }
      // Keep letters, digits and inner punctuation the tokenizer splits on anyway.
      word = word.replace(/["*]/g, "");
      if (!/[\p{L}\p{N}]/u.test(word)) continue;
      tokens.push({ kind: "term", text: word, phrase: false, prefix, negated });
    } else {
      const text = m[2].trim();
      if (!/[\p{L}\p{N}]/u.test(text)) continue;
      tokens.push({ kind: "term", text, phrase: true, prefix: m[3] === "*", negated: m[1] === "-" });
    }
  }
  return tokens;
}

export function parseQuery(input: string): ParsedQuery {
  const tokens = tokenize(input.trim());
  const groups: string[][] = []; // AND of OR-groups
  const negatives: string[] = [];
  const terms: string[] = [];
  let joinNext = false;

  for (const t of tokens) {
    if (t.kind === "or") { if (groups.length) joinNext = true; continue; }
    const expr = quote(t.text) + (t.prefix ? "*" : "");
    if (t.negated) { negatives.push(expr); joinNext = false; continue; }
    terms.push(t.text);
    if (joinNext && groups.length) groups[groups.length - 1].push(expr);
    else groups.push([expr]);
    joinNext = false;
  }

  if (!groups.length) {
    return { ok: false, error: negatives.length ? "Add at least one word to search for, not only exclusions." : "Type something to search for." };
  }
  const groupExprs = groups.map((g) => (g.length > 1 ? `(${g.join(" OR ")})` : g[0]));
  const positive = groupExprs.join(" AND ");
  const match = negatives.length ? `(${positive}) NOT ${negatives.join(" NOT ")}` : positive;
  const any = groups.flat().join(" OR ");
  return { ok: true, match, groups: groupExprs, negatives, any, terms };
}
