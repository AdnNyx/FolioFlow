import {
  jpgToPdf,
  mergePdfs,
  organizePdf,
  rotatePdf,
  splitPdf,
  watermarkPdf,
  type JpgToPdfOptions,
  type OrganizePageOp,
  type WatermarkOptions,
} from "@pdf-saas/pdf-core";

export type WorkerRequest =
  | { id: string; op: "merge"; files: ArrayBuffer[] }
  | { id: string; op: "split"; file: ArrayBuffer; pageIndices: number[] }
  | {
      id: string;
      op: "rotate";
      file: ArrayBuffer;
      angle: 90 | 180 | 270;
      pageIndices?: number[];
    }
  | {
      id: string;
      op: "organize";
      file: ArrayBuffer;
      operations: OrganizePageOp[];
    }
  | {
      id: string;
      op: "jpg_to_pdf";
      images: ArrayBuffer[];
      options?: JpgToPdfOptions;
    }
  | {
      id: string;
      op: "watermark";
      file: ArrayBuffer;
      options: WatermarkOptions;
    };

export type WorkerResponse =
  | { id: string; ok: true; data: ArrayBuffer; durationMs: number }
  | { id: string; ok: false; error: string };

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
}

const ctx = globalThis as unknown as WorkerScopeLike;

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const start = performance.now();

  try {
    let result: Uint8Array;

    if (req.op === "merge") {
      result = await mergePdfs(req.files.map((buf) => new Uint8Array(buf)));
    } else if (req.op === "split") {
      result = await splitPdf(new Uint8Array(req.file), req.pageIndices);
    } else if (req.op === "rotate") {
      result = await rotatePdf(
        new Uint8Array(req.file),
        req.angle,
        req.pageIndices
      );
    } else if (req.op === "organize") {
      result = await organizePdf(new Uint8Array(req.file), req.operations);
    } else if (req.op === "jpg_to_pdf") {
      result = await jpgToPdf(
        req.images.map((buf) => new Uint8Array(buf)),
        req.options
      );
    } else if (req.op === "watermark") {
      result = await watermarkPdf(new Uint8Array(req.file), req.options);
    } else {
      throw new Error("Operasi PDF tidak dikenal.");
    }

    const outBuffer = result.buffer.slice(
      result.byteOffset,
      result.byteOffset + result.byteLength
    ) as ArrayBuffer;

    const durationMs = Math.round(performance.now() - start);
    const payload: WorkerResponse = {
      id: req.id,
      ok: true,
      data: outBuffer,
      durationMs,
    };
    ctx.postMessage(payload, [outBuffer]);
  } catch (err) {
    const payload: WorkerResponse = {
      id: req.id,
      ok: false,
      error:
        err instanceof Error ? err.message : "Gagal memproses dokumen PDF.",
    };
    ctx.postMessage(payload);
  }
};
