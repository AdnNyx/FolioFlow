import type { OrganizePageOp } from "@pdf-saas/pdf-core";

/**
 * Mengubah string rentang halaman berbasis 1 (contoh: "1-3, 5")
 * menjadi array indeks unik berbasis 0 ([0, 1, 2, 4]).
 */
export function parsePageRanges(raw: string): number[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];

  const result = new Set<number>();
  const parts = cleaned.split(",");

  for (const part of parts) {
    const token = part.trim();
    if (!token) continue;

    if (token.includes("-")) {
      const [startStr, endStr] = token.split("-").map((s) => s.trim());
      const start = Number.parseInt(startStr, 10);
      const end = Number.parseInt(endStr, 10);
      if (Number.isNaN(start) || Number.isNaN(end) || start < 1 || end < start) {
        throw new Error(`Rentang halaman tidak valid: "${token}".`);
      }
      for (let p = start; p <= end; p++) {
        result.add(p - 1);
      }
    } else {
      const page = Number.parseInt(token, 10);
      if (Number.isNaN(page) || page < 1) {
        throw new Error(`Nomor halaman tidak valid: "${token}".`);
      }
      result.add(page - 1);
    }
  }

  return Array.from(result).sort((a, b) => a - b);
}

/**
 * Mengubah spesifikasi susun ulang halaman (contoh: "3:90, 1, 2:180")
 * menjadi array OrganizePageOp berbasis 0.
 * Halaman yang tidak ditulis akan otomatis dihapus dari output.
 */
export function parseOrganizeSpecs(raw: string): OrganizePageOp[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];

  const ops: OrganizePageOp[] = [];
  const validAngles = new Set([0, 90, 180, 270]);

  for (const part of cleaned.split(",")) {
    const token = part.trim();
    if (!token) continue;

    const [pageStr, angleStr] = token.split(":").map((s) => s.trim());
    const page = Number.parseInt(pageStr, 10);
    if (Number.isNaN(page) || page < 1) {
      throw new Error(`Nomor halaman tidak valid: "${token}".`);
    }

    let rotate: 0 | 90 | 180 | 270 = 0;
    if (angleStr !== undefined && angleStr !== "") {
      const parsedAngle = Number.parseInt(angleStr, 10);
      if (!validAngles.has(parsedAngle)) {
        throw new Error(
          `Sudut rotasi pada "${token}" harus 0, 90, 180, atau 270.`
        );
      }
      rotate = parsedAngle as 0 | 90 | 180 | 270;
    }

    ops.push({ sourceIndex: page - 1, rotate });
  }

  return ops;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
