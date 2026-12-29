import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import {
  jpgToPdf,
  mergePdfs,
  organizePdf,
  rotatePdf,
  splitPdf,
  watermarkPdf,
} from "../dist/index.js";

// Gambar JPEG 1x1 piksel valid (base64 minimal)
const TINY_JPG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

async function makeSamplePdf(pageSizes) {
  const doc = await PDFDocument.create();
  for (const [w, h] of pageSizes) {
    doc.addPage([w, h]);
  }
  return doc.save();
}

describe("@pdf-saas/pdf-core", () => {
  it("mergePdfs menggabungkan halaman dari beberapa PDF", async () => {
    const a = await makeSamplePdf([[200, 300]]);
    const b = await makeSamplePdf([
      [400, 500],
      [600, 700],
    ]);
    const out = await mergePdfs([a, b]);
    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPageCount(), 3);
  });

  it("splitPdf hanya mengambil indeks halaman valid", async () => {
    const src = await makeSamplePdf([
      [200, 200],
      [300, 300],
      [400, 400],
    ]);
    const out = await splitPdf(src, [2, 0]);
    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPageCount(), 2);
    assert.equal(doc.getPage(0).getWidth(), 400);
    assert.equal(doc.getPage(1).getWidth(), 200);
  });

  it("rotatePdf memutar halaman yang dipilih", async () => {
    const src = await makeSamplePdf([
      [200, 300],
      [200, 300],
    ]);
    const out = await rotatePdf(src, 90, [1]);
    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPage(0).getRotation().angle, 0);
    assert.equal(doc.getPage(1).getRotation().angle, 90);
  });

  it("organizePdf menyusun ulang, menghapus, dan merotasi halaman", async () => {
    const src = await makeSamplePdf([
      [100, 100],
      [200, 200],
      [300, 300],
    ]);
    const out = await organizePdf(src, [
      { sourceIndex: 2, rotate: 180 },
      { sourceIndex: 0 },
    ]);
    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPageCount(), 2);
    assert.equal(doc.getPage(0).getWidth(), 300);
    assert.equal(doc.getPage(0).getRotation().angle, 180);
    assert.equal(doc.getPage(1).getWidth(), 100);
    assert.equal(doc.getPage(1).getRotation().angle, 0);
  });

  it("jpgToPdf mengonversi gambar JPEG ke PDF (dimensi asli & pageSize)", async () => {
    const jpg = Uint8Array.from(Buffer.from(TINY_JPG_BASE64, "base64"));
    const outNative = await jpgToPdf([jpg, jpg]);
    const docNative = await PDFDocument.load(outNative);
    assert.equal(docNative.getPageCount(), 2);

    const outA4 = await jpgToPdf([jpg], {
      pageSize: { width: 595, height: 842 },
      margin: 24,
    });
    const docA4 = await PDFDocument.load(outA4);
    assert.equal(docA4.getPage(0).getWidth(), 595);
    assert.equal(docA4.getPage(0).getHeight(), 842);
  });

  it("watermarkPdf menambahkan watermark teks tanpa merusak jumlah halaman", async () => {
    const src = await makeSamplePdf([
      [595, 842],
      [595, 842],
    ]);
    const out = await watermarkPdf(src, {
      text: "RAHASIA",
      opacity: 0.2,
      angle: 45,
    });
    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPageCount(), 2);
    assert.ok(out.byteLength > src.byteLength);
  });
});
