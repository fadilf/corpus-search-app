import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { renderImage, renderPdfPage, type RenderOptions } from "../src/lib/render.ts";
import { makePdf } from "./make-pdf.ts";

// A 600 × 800 pt page; OCR pixels are 4 per point. PDF y runs upwards, OCR y downwards.
const OCR = { renderW: 2400, renderH: 3200 };
const BOX = { x0: 400, y0: 800, x1: 1200, y1: 1200 }; // the red rectangle below, in OCR pixels
const RED = "1 0 0 rg 100 500 200 100 re f";
const page = (extra: Partial<Parameters<typeof makePdf>[0]> = {}) => makePdf({ mediaBox: [0, 0, 600, 800], content: RED, ...extra });

async function render(pdf: Uint8Array, opts: Partial<RenderOptions> = {}) {
  const img = await renderPdfPage(pdf, { ...OCR, format: "png", ...opts });
  const { data, info } = await sharp(img.data).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  return { ...img, w: info.width, h: info.height, at };
}
const red = [255, 0, 0], white = [255, 255, 255];

test("render: whole page at the asked width, with colours and position right", async () => {
  const r = await render(page(), { width: 600 });
  assert.deepEqual([r.w, r.h, r.contentType], [600, 800, "image/png"]);
  assert.deepEqual([r.at(105, 205), r.at(295, 295)], [red, red]);
  assert.deepEqual([r.at(95, 250), r.at(305, 250), r.at(200, 195), r.at(200, 305)], [white, white, white, white]);
});

test("render: a crop is exactly the box, plus padding clamped to the page", async () => {
  const exact = await render(page(), { box: BOX });
  assert.deepEqual([exact.w, exact.h], [800, 400]);
  assert.deepEqual([exact.at(1, 1), exact.at(798, 398)], [red, red]);
  const padded = await render(page(), { box: BOX, pad: 40 });
  assert.deepEqual([padded.w, padded.h], [880, 480]);
  assert.deepEqual([padded.at(37, 240), padded.at(43, 240), padded.at(836, 240), padded.at(843, 240)], [white, red, red, white]);
  const edge = await render(page(), { box: { x0: 0, y0: 0, x1: 100, y1: 100 }, pad: 50 });
  assert.deepEqual([edge.w, edge.h], [150, 150]);
});

test("render: rotated pages and offset crop boxes use the page as displayed", async () => {
  // Rotated 90° clockwise, the 600 × 800 page shows as 800 × 600 and the rectangle spans x 500–600, y 100–300.
  const turned = await render(page({ page: "/Rotate 90" }), { renderW: 3200, renderH: 2400, width: 800 });
  assert.deepEqual([turned.w, turned.h], [800, 600]);
  assert.deepEqual([turned.at(505, 105), turned.at(595, 295), turned.at(495, 200), turned.at(550, 305)], [red, red, white, white]);
  // Cropped to exactly the rectangle.
  const cropped = await render(page({ page: "/CropBox [100 500 300 600]" }), { renderW: 200, renderH: 100 });
  assert.deepEqual([cropped.w, cropped.h, cropped.at(1, 1), cropped.at(198, 98)], [200, 100, red, red]);
});

test("render: a JPEG scan is drawn, and output is JPEG by default", async () => {
  const jpeg = await sharp({ create: { width: 60, height: 80, channels: 3, background: "#0000ff" } }).jpeg().toBuffer();
  const pdf = page({ content: "600 0 0 800 0 0 cm /Im Do", image: { dict: "/Width 60 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", data: jpeg } });
  const r = await render(pdf, { width: 300, format: undefined });
  assert.equal(r.contentType, "image/jpeg");
  const [red8, , blue8] = r.at(150, 200);
  assert.ok(blue8 > 240 && red8 < 15);
});

test("render: a file that isn't a PDF is an error, and later renders still work", async () => {
  await assert.rejects(renderPdfPage(new TextEncoder().encode("not a pdf"), OCR), /could not open the PDF/);
  assert.deepEqual((await render(page(), { width: 600 })).at(200, 250), red);
});

test("render: pages stored as image files crop and scale like PDFs", async () => {
  // 300 × 400 file, OCR space 4× larger, with a red block at x 50–150, y 100–150 of the file.
  const block = await sharp({ create: { width: 100, height: 50, channels: 3, background: "#ff0000" } }).png().toBuffer();
  const file = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#ffffff" } }).composite([{ input: block, left: 50, top: 100 }]).tiff({ compression: "lzw" }).toBuffer();
  const go = async (opts: RenderOptions) => {
    const { data, info } = await sharp((await renderImage(file, { format: "png", ...opts })).data).raw().toBuffer({ resolveWithObject: true });
    return { w: info.width, h: info.height, at: (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)] };
  };
  const ocr = { renderW: 1200, renderH: 1600 };
  const crop = await go({ ...ocr, box: { x0: 200, y0: 400, x1: 600, y1: 600 } });
  assert.deepEqual([crop.w, crop.h, crop.at(20, 20), crop.at(380, 180)], [400, 200, red, red]);
  const edge = await go({ ...ocr, box: { x0: 1100, y0: 1500, x1: 1400, y1: 1700 }, pad: 16 });
  assert.deepEqual([edge.w, edge.h, edge.at(5, 5)], [116, 116, white]);
  const whole = await go({}); // no size known: the file's own
  assert.deepEqual([whole.w, whole.h, whole.at(100, 125)], [300, 400, red]);
});
