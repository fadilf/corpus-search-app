import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDate, formatDate } from "../src/lib/dates.ts";
import { parseRegionId } from "../src/lib/ids.ts";
import { cleanRegionText } from "../src/lib/ocrText.ts";
import { imageKey, parseSourceDate, regionType } from "../scripts/adapters/rice.ts";

test("dates", () => {
  assert.equal(parseSourceDate("November 13 1969"), "1969-11-13");
  assert.equal(parseSourceDate("October 1944"), "1944-10");
  assert.equal(parseSourceDate("1916"), "1916");
  assert.equal(parseSourceDate("undated"), undefined);
  assert.deepEqual(parseDate("1914/1918~"), { start: "1914", end: "1918", year: 1914, yearEnd: 1918, approx: true });
  for (const bad of ["", "~", "13 Nov 1969", "1969-13", "1969-02-30", "1969-2-3", "1918/1914", "1914/1915/1916", "196"]) assert.equal(parseDate(bad), null, bad);
  assert.equal(formatDate("1914/1918~"), "c. 1914–1918");
  assert.equal(formatDate("1912-04~"), "c. Apr 1912");
  assert.equal(formatDate(null), "");
  assert.equal(formatDate("1969-11-13"), "Nov 13, 1969");
  assert.equal(formatDate("1944-10"), "Oct 1944");
});

test("ids and OCR text cleanup", () => {
  assert.deepEqual(parseRegionId("thr19691113.p1.r12"), { item: "thr19691113", page: 1, idx: 12 });
  assert.equal(parseRegionId("../etc/passwd"), null);
  assert.equal(regionType("Section-header"), "headline");
  assert.equal(cleanRegionText("# **RADIO** to cover<br>launch"), "RADIO to cover\nlaunch");
});

// The markup errors below all occurred in real OCR output; the words are invented.
test("OCR cleanup: HTML", () => {
  assert.equal(cleanRegionText("ANN B. EXAMPLE, Northtown<br> CARL D. SAMPLE, Southtown<br> EVE"), "ANN B. EXAMPLE, Northtown\nCARL D. SAMPLE, Southtown\nEVE");
  assert.equal(cleanRegionText("A short comment by XYZ.<sup>[3]</sup> We stopped"), "A short comment by XYZ.[3] We stopped");
  assert.equal(cleanRegionText("the 10<sup>th</sup> <u>annual</u> show<tbc>"), "the 10th annual show");
  assert.equal(cleanRegionText("See you <3<br> A Friend"), "See you <3\nA Friend");
  assert.equal(cleanRegionText("_The Gazette_ is"), "_The Gazette_ is"); // italics are left for the viewer
});

test("OCR cleanup: LaTeX glyphs and escaped parentheses", () => {
  assert.equal(cleanRegionText("\\(\\blacksquare\\) Chair of the Committee"), "■ Chair of the Committee");
  assert.equal(cleanRegionText("\\(\\blacktriangleright\\) Checking Accounts"), "▶ Checking Accounts");
  assert.equal(cleanRegionText("\\(\\bullet\\unknown\\) Cooks"), "• Cooks");
  assert.equal(cleanRegionText("EXAMPLE, ADAM B., JR. Northtown<br> \\(B.S. in p.E.\\)"), "EXAMPLE, ADAM B., JR. Northtown\n(B.S. in p.E.)");
  assert.equal(cleanRegionText("High of 98\\(^\\circ\\) today"), "High of 98° today");
  assert.equal(cleanRegionText("\\(\\Phi\\Beta\\Kappa\\) members"), "ΦΒΚ members");
  assert.equal(cleanRegionText("\\(\\includegraphics{}\\text{Figure 1: The}\\)"), "Figure 1: The");
  assert.equal(cleanRegionText("RATING: \\*\\*\\* (OUT OF FIVE)"), "RATING: \\*\\*\\* (OUT OF FIVE)"); // Markdown escapes stay
  assert.equal(cleanRegionText("\\(\\bullet\\Bring your own lunch"), "• Bring your own lunch");
  assert.equal(cleanRegionText("\\(\\bulletThe Hawks win"), "• The Hawks win");
  assert.equal(cleanRegionText("\\(\\bullet\\rangle Chess Tournament"), "•⟩ Chess Tournament");
  assert.equal(cleanRegionText("For sale: lamp $20, chair $50."), "For sale: lamp $20, chair $50.");
});

test("OCR cleanup: LaTeX tables become rows", () => {
  assert.equal(
    cleanRegionText("\\begin{tabular}{ccc}\n& **Conference** & **Overall**\\\\ North State & 5-1 & 18-4\\\\ Hilltop & 4-2 & 12-9\\\\\n\\end{tabular}"),
    "Conference | Overall\nNorth State | 5-1 | 18-4\nHilltop | 4-2 | 12-9",
  );
  assert.equal(
    cleanRegionText("\\begin{tabular{cc}\n\\multicolumn{2}{c}{**Business Staff**}\\\\\nAssistant Business Manager & Susan\\\\\n\\end{ular}"),
    "Business Staff\nAssistant Business Manager | Susan",
  );
  assert.equal(
    cleanRegionText("\\begin{tabularular}{cc}\nZX80 & \\multimultirow{2}*}{$199. 95} \\\\\nAT\\&T & \\multirow{2}{*}{10\\%}\\\\\\endtabular"),
    "ZX80 | $199. 95\nAT&T | 10%",
  );
  assert.equal(cleanRegionText("\\begin{tabular{tabular}{ccc}\nHilltop..... & 000 & 110–2 \\\\"), "Hilltop..... | 000 | 110–2");
});

test("Rice PDF names pad page numbers to the item's page-count width by default", () => {
  const t = "{item}-{pagePadded}.pdf";
  assert.equal(imageKey(t, { collection: "thresher", item: "thr19160115", page: 1, numPages: 4 }), "thr19160115-1.pdf");
  assert.equal(imageKey(t, { collection: "campanile", item: "campanile1916rice", page: 1, numPages: 212 }), "campanile1916rice-001.pdf");
  assert.equal(imageKey("{collection}/{item}/{page:4}.pdf", { collection: "thresher", item: "thr1", page: 7, numPages: 8 }), "thresher/thr1/0007.pdf");
});
