import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";

export interface OrganizePageOp {
  /** Indeks halaman sumber (berbasis 0). */
  sourceIndex: number;
  /** Tambahan rotasi searah jarum jam dalam kelipatan 90 derajat. */
  rotate?: 0 | 90 | 180 | 270;
}

export interface JpgToPdfOptions {
  /** Ukuran halaman dalam satuan PDF point. Jika kosong, mengikuti dimensi asli gambar. */
  pageSize?: { width: number; height: number };
  /** Margin dalam point saat pageSize ditentukan (default: 24). */
  margin?: number;
}

export interface WatermarkOptions {
  text: string;
  /** Ukuran font dalam point (default: 42). */
  fontSize?: number;
  /** Transparansi teks 0..1 (default: 0.25). */
  opacity?: number;
  /** Sudut rotasi teks dalam derajat (default: 45). */
  angle?: number;
  /** Warna RGB bernilai 0..1 (default: abu-abu netral). */
  color?: { r: number; g: number; b: number };
  /** Indeks halaman target berbasis 0. Jika kosong, diterapkan ke semua halaman. */
  pageIndices?: number[];
}

/**
 * Menggabungkan beberapa berkas PDF menjadi satu berkas biner (Tier 1: Client/Node).
 */
export async function mergePdfs(inputs: Uint8Array[]): Promise<Uint8Array> {
  if (inputs.length === 0) {
    throw new Error("Minimal satu file PDF diperlukan untuk merge.");
  }
  const merged = await PDFDocument.create();
  for (const bytes of inputs) {
    const src = await PDFDocument.load(bytes);
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((page) => merged.addPage(page));
  }
  return merged.save();
}

/**
 * Memisahkan halaman tertentu (indeks berbasis 0) ke PDF baru.
 */
export async function splitPdf(
  input: Uint8Array,
  pageIndices: number[]
): Promise<Uint8Array> {
  const src = await PDFDocument.load(input);
  const out = await PDFDocument.create();
  const total = src.getPageCount();
  const validIndices = pageIndices.filter((i) => i >= 0 && i < total);
  if (validIndices.length === 0) {
    throw new Error("Tidak ada indeks halaman valid untuk split.");
  }
  const copied = await out.copyPages(src, validIndices);
  copied.forEach((page) => out.addPage(page));
  return out.save();
}

/**
 * Memutar seluruh atau sebagian halaman PDF sebesar kelipatan 90 derajat.
 */
export async function rotatePdf(
  input: Uint8Array,
  angle: 90 | 180 | 270,
  pageIndices?: number[]
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(input);
  const pages = doc.getPages();
  const targets = pageIndices ?? pages.map((_, idx) => idx);
  for (const idx of targets) {
    const page = pages[idx];
    if (!page) continue;
    const current = page.getRotation().angle;
    page.setRotation(degrees((current + angle) % 360));
  }
  return doc.save();
}

/**
 * Menyusun ulang, menghapus (dengan tidak menyertakan indeks), dan merotasi halaman PDF.
 */
export async function organizePdf(
  input: Uint8Array,
  operations: OrganizePageOp[]
): Promise<Uint8Array> {
  if (operations.length === 0) {
    throw new Error("Minimal satu halaman harus disertakan pada organizePdf.");
  }
  const src = await PDFDocument.load(input);
  const total = src.getPageCount();
  const validOps = operations.filter(
    (op) => op.sourceIndex >= 0 && op.sourceIndex < total
  );
  if (validOps.length === 0) {
    throw new Error("Tidak ada indeks halaman valid untuk organizePdf.");
  }

  const out = await PDFDocument.create();
  const copied = await out.copyPages(
    src,
    validOps.map((op) => op.sourceIndex)
  );
  copied.forEach((page, i) => {
    const delta = validOps[i].rotate ?? 0;
    if (delta !== 0) {
      const current = page.getRotation().angle;
      page.setRotation(degrees((current + delta) % 360));
    }
    out.addPage(page);
  });
  return out.save();
}

/**
 * Mengonversi satu atau beberapa gambar JPEG menjadi satu berkas PDF.
 */
export async function jpgToPdf(
  images: Uint8Array[],
  options: JpgToPdfOptions = {}
): Promise<Uint8Array> {
  if (images.length === 0) {
    throw new Error("Minimal satu gambar JPEG diperlukan untuk jpgToPdf.");
  }
  const doc = await PDFDocument.create();
  const margin = options.margin ?? 24;

  for (const bytes of images) {
    const img = await doc.embedJpg(bytes);
    if (options.pageSize) {
      const { width, height } = options.pageSize;
      const page = doc.addPage([width, height]);
      const availW = Math.max(1, width - margin * 2);
      const availH = Math.max(1, height - margin * 2);
      const scale = Math.min(availW / img.width, availH / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      page.drawImage(img, {
        x: (width - drawW) / 2,
        y: (height - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    } else {
      const page = doc.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
  }
  return doc.save();
}

/**
 * Menambahkan watermark teks pada seluruh atau sebagian halaman PDF.
 */
export async function watermarkPdf(
  input: Uint8Array,
  options: WatermarkOptions
): Promise<Uint8Array> {
  const text = options.text.trim();
  if (!text) {
    throw new Error("Teks watermark tidak boleh kosong.");
  }
  const doc = await PDFDocument.load(input);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontSize = options.fontSize ?? 42;
  const opacity = options.opacity ?? 0.25;
  const angle = options.angle ?? 45;
  const c = options.color ?? { r: 0.45, g: 0.45, b: 0.45 };

  const pages = doc.getPages();
  const targets = options.pageIndices ?? pages.map((_, idx) => idx);
  const textWidth = font.widthOfTextAtSize(text, fontSize);
  const textHeight = font.heightAtSize(fontSize);

  for (const idx of targets) {
    const page = pages[idx];
    if (!page) continue;
    const { width, height } = page.getSize();
    const rad = (angle * Math.PI) / 180;
    const x =
      width / 2 - (textWidth / 2) * Math.cos(rad) + (textHeight / 2) * Math.sin(rad);
    const y =
      height / 2 - (textWidth / 2) * Math.sin(rad) - (textHeight / 2) * Math.cos(rad);

    page.drawText(text, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(c.r, c.g, c.b),
      opacity,
      rotate: degrees(angle),
    });
  }
  return doc.save();
}
