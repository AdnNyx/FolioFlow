import type {
  JpgToPdfOptions,
  OrganizePageOp,
  WatermarkOptions,
} from "@pdf-saas/pdf-core";
import type { WorkerRequest, WorkerResponse } from "../workers/pdf.worker";

type JobInput =
  | { op: "merge"; files: ArrayBuffer[] }
  | { op: "split"; file: ArrayBuffer; pageIndices: number[] }
  | {
      op: "rotate";
      file: ArrayBuffer;
      angle: 90 | 180 | 270;
      pageIndices?: number[];
    }
  | { op: "organize"; file: ArrayBuffer; operations: OrganizePageOp[] }
  | { op: "jpg_to_pdf"; images: ArrayBuffer[]; options?: JpgToPdfOptions }
  | { op: "watermark"; file: ArrayBuffer; options: WatermarkOptions };

export function runPdfWorker(
  input: JobInput
): Promise<{ blob: Blob; durationMs: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("../workers/pdf.worker.ts", import.meta.url),
    );
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const cleanup = () => {
      worker.terminate();
    };

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;
      cleanup();
      if (msg.ok) {
        resolve({
          blob: new Blob([msg.data], { type: "application/pdf" }),
          durationMs: msg.durationMs,
        });
      } else {
        reject(new Error(msg.error));
      }
    };

    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || "Worker PDF mengalami kegagalan."));
    };

    if (input.op === "merge") {
      const req: WorkerRequest = { id, op: "merge", files: input.files };
      worker.postMessage(req, input.files);
    } else if (input.op === "jpg_to_pdf") {
      const req: WorkerRequest = {
        id,
        op: "jpg_to_pdf",
        images: input.images,
        options: input.options,
      };
      worker.postMessage(req, input.images);
    } else if (input.op === "split") {
      const req: WorkerRequest = {
        id,
        op: "split",
        file: input.file,
        pageIndices: input.pageIndices,
      };
      worker.postMessage(req, [input.file]);
    } else if (input.op === "rotate") {
      const req: WorkerRequest = {
        id,
        op: "rotate",
        file: input.file,
        angle: input.angle,
        pageIndices: input.pageIndices,
      };
      worker.postMessage(req, [input.file]);
    } else if (input.op === "organize") {
      const req: WorkerRequest = {
        id,
        op: "organize",
        file: input.file,
        operations: input.operations,
      };
      worker.postMessage(req, [input.file]);
    } else {
      const req: WorkerRequest = {
        id,
        op: "watermark",
        file: input.file,
        options: input.options,
      };
      worker.postMessage(req, [input.file]);
    }
  });
}
