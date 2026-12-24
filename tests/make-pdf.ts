/** Writes a minimal one-page PDF, optionally with one image XObject (/Im) for its content stream to draw. */
export function makePdf(p: {
  content: string;
  mediaBox?: [number, number, number, number];
  /** Extra page entries, e.g. "/Rotate 90" or "/CropBox [0 0 100 100]". */
  page?: string;
  /** dict: the image's entries except Type, Subtype and Length. */
  image?: { dict: string; data: Uint8Array };
}): Uint8Array {
  const stream = (dict: string, data: Uint8Array) =>
    Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")]);
  const objects: Uint8Array[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [${(p.mediaBox ?? [0, 0, 612, 792]).join(" ")}] ${p.page ?? ""} /Contents 4 0 R /Resources << ${p.image ? "/XObject << /Im 5 0 R >>" : ""} >> >>`),
    stream("", Buffer.from(p.content)),
  ];
  if (p.image) objects.push(stream(`/Type /XObject /Subtype /Image ${p.image.dict}`, p.image.data));

  const parts: Uint8Array[] = [Buffer.from("%PDF-1.7\n")];
  let at = parts[0].length;
  const offsets = objects.map((body, i) => {
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from("\nendobj\n")]);
    const start = at;
    parts.push(obj);
    at += obj.length;
    return start;
  });
  parts.push(Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`,
  ));
  return new Uint8Array(Buffer.concat(parts));
}
