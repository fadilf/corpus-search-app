/**
 * Cleanup of the OCR model's region text before it is stored and indexed.
 *
 * The model writes Markdown (bold, headings, italics), stray HTML (<br>, <sup>, its own <tbc>/<x_…> tokens)
 * and LaTeX: tables as \begin{tabular}, bullets and other glyphs as \(\bullet\), literal parentheses as \( \).
 * What comes out keeps the words and line structure, turns LaTeX glyphs into Unicode and tables into
 * " | "-separated rows, and leaves inline italics (_x_) for the viewer to render.
 */

const SYMBOLS: Record<string, string> = {
  // bullets and shapes the model uses for list markers and decorations
  bullet: "•", cdot: "·", circ: "◦", bigcirc: "○", star: "⋆", bigstar: "★", ast: "∗",
  blacksquare: "■", square: "□", Box: "□", blacklozenge: "◆", lozenge: "◊", diamond: "◇", Diamond: "◇",
  blacktriangle: "▲", blacktriangleup: "▲", blacktriangledown: "▼", blacktriangleright: "▶", blacktriangleleft: "◀",
  triangle: "△", triangleup: "△", triangledown: "▽", triangleright: "▷", triangleleft: "◁",
  diamondsuit: "♦", heartsuit: "♥", spadesuit: "♠", clubsuit: "♣", checkmark: "✓", dagger: "†", ddagger: "‡",
  // arrows
  rightarrow: "→", to: "→", leftarrow: "←", gets: "←", uparrow: "↑", downarrow: "↓", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", longrightarrow: "⟶", longleftarrow: "⟵", mapsto: "↦",
  // typography
  mathsection: "§", S: "§", P: "¶", copyright: "©", textcopyright: "©", textregistered: "®", texttrademark: "™",
  pounds: "£", textsterling: "£", euro: "€", cent: "¢", textcent: "¢", yen: "¥", degree: "°", textdegree: "°",
  dots: "…", ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱", prime: "′", dprime: "″",
  textbar: "|", textbackslash: "\\", backslash: "\\", textasciitilde: "~", textendash: "–", textemdash: "—",
  quad: " ", qquad: " ",
  // math
  times: "×", div: "÷", pm: "±", mp: "∓", neq: "≠", ne: "≠", leq: "≤", le: "≤", geq: "≥", ge: "≥",
  approx: "≈", sim: "~", simeq: "≃", equiv: "≡", propto: "∝", infty: "∞", partial: "∂", nabla: "∇",
  sum: "∑", prod: "∏", int: "∫", sqrt: "√", in: "∈", notin: "∉", ni: "∋", subset: "⊂", supset: "⊃",
  subseteq: "⊆", supseteq: "⊇", cup: "∪", cap: "∩", sqcup: "⊔", sqcap: "⊓", wedge: "∧", land: "∧", vee: "∨",
  lor: "∨", neg: "¬", forall: "∀", exists: "∃", emptyset: "∅", varnothing: "∅", perp: "⊥", parallel: "∥",
  angle: "∠", oplus: "⊕", otimes: "⊗", odot: "⊙", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋",
  lceil: "⌈", rceil: "⌉", ell: "ℓ", hbar: "ℏ", aleph: "ℵ", Re: "ℜ", Im: "ℑ", mid: "|",
  // Greek (honor societies, units, and the occasional decorative glyph)
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο",
  pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ",
  varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Alpha: "Α", Beta: "Β", Gamma: "Γ", Delta: "Δ", Epsilon: "Ε", Zeta: "Ζ", Eta: "Η", Theta: "Θ", Iota: "Ι",
  Kappa: "Κ", Lambda: "Λ", Mu: "Μ", Nu: "Ν", Xi: "Ξ", Omicron: "Ο", Pi: "Π", Rho: "Ρ", Sigma: "Σ", Tau: "Τ",
  Upsilon: "Υ", Phi: "Φ", Chi: "Χ", Psi: "Ψ", Omega: "Ω",
  // the model's placeholder for a glyph it could not read
  unknown: "",
};

/** Commands whose last brace argument is the text to keep: \textbf{x} → x. */
const UNWRAP = /\\(?:text(?:bf|it|rm|sc|sf|tt|up|normal|md|sl)?|math(?:rm|bf|it|cal|sf|tt|bb|frak|scr|normal)|emph|underline|overline|operatorname|boldsymbol|bm|mbox|hbox|fbox|boxed|hat|widehat|bar|tilde|widetilde|vec|dot|ddot|acute|grave|breve|check|textsuperscript|textsubscript)\s*\{([^{}]*)\}/g;
/** \includegraphics and the model's misspellings of it (\includagraphics, \includetraphics, …) */
const GRAPHICS = /\\includ[a-z]*(?:\[[^\]\n]*\])?(?:\{[^{}\n]*\})?/g;
const SIZING = /\\(?:left|right|big|Big|bigg|Bigg)[lr]?(?![a-zA-Z])\.?/g;
const SYMBOL = /\\([a-zA-Z]+)(?![a-zA-Z])/g;
/** Glyph commands the model often runs into the next word: \bulletThe, \blacksquareLetters. */
const GLUED = /^(blacktriangle(?:right|left|up|down)?|blacksquare|bullet|unknown)(?=[a-zA-Z]{2})/;
const GLYPHS = "•■▶◀▲▼◦·⋆★◇◆□";

function symbol(m: string, name: string): string {
  if (name in SYMBOLS) return SYMBOLS[name];
  const glued = GLUED.exec(name);
  if (glued) return (SYMBOLS[glued[1]] ? SYMBOLS[glued[1]] + " " : "") + name.slice(glued[1].length);
  if (/^[A-Z][a-z]+$/.test(name)) return " " + name; // a stray backslash before a word: \(\bullet\Get her number
  return m;
}

/** Math spacing (\, \; \!), applied only inside math: outside it "\!" is a Markdown escape. */
const SPACING = /\\[,;:! ]/g;

function latexToText(s: string): string {
  let prev;
  s = s.replace(GRAPHICS, "");
  do { prev = s; s = s.replace(UNWRAP, "$1"); } while (s !== prev); // nested: \textbf{\textit{x}}
  do { prev = s; s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1/$2"); } while (s !== prev);
  return s
    .replace(SIZING, "")
    .replace(/\^\s*\{?\s*\\circ\s*\}?/g, "°") // ^\circ is a degree sign
    .replace(/\\(?:text[a-z]*|math[a-z]*|emph|underline|overline)\s*\{/g, "") // left unclosed when a region is cut off
    .replace(SYMBOL, symbol);
}

/**
 * \( … \) and \[ … \]: around a LaTeX command it is math (\(\bullet\) → •); around plain text it is the model
 * escaping printed parentheses or brackets (\(B.S. in P.E.\) → (B.S. in P.E.)).
 */
function inlineMath(s: string): string {
  const one = (open: string, close: string) => (_: string, inner: string) => {
    if (!/\\[a-zA-Z]|\^/.test(inner)) return open + inner + close;
    return latexToText(inner.replace(SPACING, " ")).replace(/[\^_{}]/g, "").trim();
  };
  return s
    .replace(/\\\(((?:(?!\\\)).){0,300}?)\\\)/gs, one("(", ")"))
    .replace(/\\\[((?:(?!\\\]).){0,300}?)\\\]/gs, one("[", "]"));
}

const TABLE_RE = /\\begin\{?tab|\\end\{?tab|\\multi/;
export const isLatexTable = (s: string) => TABLE_RE.test(s) || (s.includes("\\\\") && s.includes("&"));

/** A LaTeX tabular (often malformed: \begin{tabularular}, \mulmulticolumn, missing braces) → rows of " | "-joined cells. */
function tableToText(s: string): string {
  return s
    .replace(/\n/g, " ") // rows end at \\, not at newlines
    .replace(/\\begin(?:\{?[a-zA-Z0-9]*tab[a-zA-Z0-9]*\}?)*\{?[a-zA-Z0-9]*\}?(?:\{[lcrpmbx|@ ]*\}?)?/g, "") // also \begin{tabular{tabular}{ccc}
    .replace(/\\end[a-zA-Z]*(?:\{[a-zA-Z]*\}?)?/g, "")
    .replace(/\\(?:hline|toprule|midrule|bottomrule|cline\{[^}]*\}|cmidrule(?:\([^)]*\))?\{[^}]*\})/g, "")
    // \multirow{2}{*}{X}, \multicolumn{3}{c}{X} and misspellings: drop the command and its count/spec arguments, keep {X}
    .replace(/\\mul[a-zA-Z]*(?:\s*(?:\{\s*[\d*]*\s*\}|\{\s*[|lcrpmb]{1,4}\s*\}|\[[^\]]*\]|\*(?=[{}])))*/g, "")
    .split(/\\\\/)
    .map((row) =>
      row
        .split(/(?<!\\)&/)
        .map((cell) => latexToText(inlineMath(cell)).replace(/\\([$%&])/g, "$1").replace(/[{}]/g, "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" | "),
    )
    .filter(Boolean)
    .join("\n");
}

/** Strips the markup the OCR model emits, keeping the words. */
export function cleanRegionText(text: string): string {
  let s = text
    .replace(/<(?:tbc|unknown)>?/gi, "") // the model's placeholders, sometimes unclosed
    .replace(/<\/?(?:sup|sub|u|i|b|em|strong|span|font|a)\b[^<>\n]*>/gi, "") // inline formatting: "10<sup>th</sup>" → "10th"
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^<>\n]*>/gi, " "); // everything else, including the model's <x_…>/<class_…> tokens
  s = isLatexTable(s) ? tableToText(s) : latexToText(inlineMath(s));
  return s
    // math the model opened or closed around a glyph but never finished: "\\(• Chess Tournament"
    .replace(new RegExp(`\\\\\\(\\s*(?=[${GLYPHS}])`, "g"), "")
    .replace(new RegExp(`(?<=[${GLYPHS}])\\s*\\\\\\)`, "g"), "")
    .replace(/\*\*|__/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
