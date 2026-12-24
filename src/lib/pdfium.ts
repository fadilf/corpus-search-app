import { readFile } from "node:fs/promises";
import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import { appPath } from "./paths";

/** The parts of the module used here that the package's own types leave out. */
export type Pdfium = WrappedPdfiumModule & { pdfium: { HEAPU8: Uint8Array; HEAPF32: Float32Array; HEAP32: Int32Array; HEAPF64: Float64Array } };

let pdfium: Promise<Pdfium> | null = null;
/** PDFium (WebAssembly), loaded once per process. A failed load is retried on the next call. */
export function getPdfium(): Promise<Pdfium> {
  pdfium ??= (async () => {
    // Read from node_modules at runtime; next.config.ts adds the file to the standalone build.
    const file = appPath("node_modules/@embedpdf/pdfium/dist/pdfium.wasm");
    const wasm = await readFile(file);
    const m = (await init({ wasmBinary: new Uint8Array(wasm).buffer })) as Pdfium;
    m.PDFiumExt_Init();
    return m;
  })().catch((e) => { pdfium = null; throw e; });
  return pdfium;
}

/** Opens a PDF, passes the document handle to fn and closes it again. */
export function withPdf<T>(m: Pdfium, pdf: Uint8Array, fn: (doc: number) => T): T {
  const { malloc, free } = m.pdfium.wasmExports;
  // PDFium reads from this buffer until the document is closed.
  const file = malloc(pdf.length);
  if (!file) throw new Error("Out of memory loading PDF");
  let doc = 0;
  try {
    m.pdfium.HEAPU8.set(pdf, file); // read HEAPU8 afresh each time: it is replaced when memory grows
    doc = m.FPDF_LoadMemDocument(file, pdf.length, "");
    if (!doc) {
      const code = m.FPDF_GetLastError();
      throw new Error(code === 4 ? "The PDF is password-protected" : `PDFium could not open the PDF (error ${code})`);
    }
    return fn(doc);
  } finally {
    if (doc) m.FPDF_CloseDocument(doc);
    free(file);
  }
}
