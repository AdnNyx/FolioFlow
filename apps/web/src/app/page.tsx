"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  formatBytes,
  parseOrganizeSpecs,
  parsePageRanges,
} from "@/lib/page-range";
import { runPdfWorker } from "@/lib/pdf-worker-client";

type ToolTab =
  | "merge"
  | "split"
  | "rotate"
  | "organize"
  | "jpg_to_pdf"
  | "watermark";

type JpgPagePreset = "native" | "a4_portrait" | "a4_landscape";

interface ResultState {
  url: string;
  filename: string;
  sizeBytes: number;
  durationMs: number;
}

const TOOL_LABELS: { id: ToolTab; label: string }[] = [
  { id: "merge", label: "Merge PDF" },
  { id: "split", label: "Split PDF" },
  { id: "rotate", label: "Rotate PDF" },
  { id: "organize", label: "Organize PDF" },
  { id: "jpg_to_pdf", label: "JPG to PDF" },
  { id: "watermark", label: "Watermark" },
];

export default function HomePage() {
  const [tab, setTab] = useState<ToolTab>("merge");
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);

  // Controls
  const [pageRange, setPageRange] = useState("1");
  const [organizeSpec, setOrganizeSpec] = useState("1, 2:90");
  const [angle, setAngle] = useState<90 | 180 | 270>(90);
  const [jpgPreset, setJpgPreset] = useState<JpgPagePreset>("a4_portrait");
  const [wmText, setWmText] = useState("RAHASIA");
  const [wmFontSize, setWmFontSize] = useState(42);
  const [wmOpacity, setWmOpacity] = useState(0.25);
  const [wmAngle, setWmAngle] = useState(45);

  // Status
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isMultiFile = tab === "merge" || tab === "jpg_to_pdf";
  const isImageTab = tab === "jpg_to_pdf";

  useEffect(() => {
    return () => {
      if (result?.url) URL.revokeObjectURL(result.url);
    };
  }, [result]);

  function resetResult() {
    if (result?.url) URL.revokeObjectURL(result.url);
    setResult(null);
    setError(null);
  }

  function handleTabChange(nextTab: ToolTab) {
    setTab(nextTab);
    setFiles([]);
    resetResult();
    if (nextTab === "split") setPageRange("1-2");
    if (nextTab === "rotate" || nextTab === "watermark") setPageRange("");
  }

  function addIncomingFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    resetResult();

    const incoming = Array.from(fileList).filter((f) => {
      const lower = f.name.toLowerCase();
      if (isImageTab) {
        return (
          f.type === "image/jpeg" ||
          lower.endsWith(".jpg") ||
          lower.endsWith(".jpeg")
        );
      }
      return f.type === "application/pdf" || lower.endsWith(".pdf");
    });

    if (incoming.length === 0) {
      setError(
        isImageTab
          ? "Hanya berkas gambar .jpg / .jpeg yang didukung."
          : "Hanya berkas berekstensi .pdf yang didukung."
      );
      return;
    }

    if (isMultiFile) {
      setFiles((prev) => [...prev, ...incoming]);
    } else {
      setFiles([incoming[0]]);
    }
  }

  function moveFile(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= files.length) return;
    setFiles((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    resetResult();
  }

  async function handleProcess() {
    if (files.length === 0) return;
    setProcessing(true);
    resetResult();

    try {
      let workerOut: { blob: Blob; durationMs: number };
      let outputName = "hasil.pdf";

      if (tab === "merge") {
        if (files.length < 2) {
          throw new Error("Pilih minimal 2 file PDF untuk digabungkan.");
        }
        const buffers = await Promise.all(files.map((f) => f.arrayBuffer()));
        workerOut = await runPdfWorker({ op: "merge", files: buffers });
        outputName = "merged.pdf";
      } else if (tab === "split") {
        const indices = parsePageRanges(pageRange);
        if (indices.length === 0) {
          throw new Error("Masukkan rentang halaman, contoh: 1-2, 4.");
        }
        const buf = await files[0].arrayBuffer();
        workerOut = await runPdfWorker({
          op: "split",
          file: buf,
          pageIndices: indices,
        });
        outputName = `split-${files[0].name}`;
      } else if (tab === "rotate") {
        const indices = pageRange.trim() ? parsePageRanges(pageRange) : undefined;
        const buf = await files[0].arrayBuffer();
        workerOut = await runPdfWorker({
          op: "rotate",
          file: buf,
          angle,
          pageIndices: indices,
        });
        outputName = `rotated-${angle}-${files[0].name}`;
      } else if (tab === "organize") {
        const ops = parseOrganizeSpecs(organizeSpec);
        if (ops.length === 0) {
          throw new Error("Masukkan urutan halaman, contoh: 3:90, 1, 2.");
        }
        const buf = await files[0].arrayBuffer();
        workerOut = await runPdfWorker({
          op: "organize",
          file: buf,
          operations: ops,
        });
        outputName = `organized-${files[0].name}`;
      } else if (tab === "jpg_to_pdf") {
        const buffers = await Promise.all(files.map((f) => f.arrayBuffer()));
        const pageSize =
          jpgPreset === "a4_portrait"
            ? { width: 595, height: 842 }
            : jpgPreset === "a4_landscape"
              ? { width: 842, height: 595 }
              : undefined;
        workerOut = await runPdfWorker({
          op: "jpg_to_pdf",
          images: buffers,
          options: pageSize ? { pageSize, margin: 24 } : undefined,
        });
        outputName = "images-to-pdf.pdf";
      } else {
        if (!wmText.trim()) {
          throw new Error("Teks watermark tidak boleh kosong.");
        }
        const indices = pageRange.trim() ? parsePageRanges(pageRange) : undefined;
        const buf = await files[0].arrayBuffer();
        workerOut = await runPdfWorker({
          op: "watermark",
          file: buf,
          options: {
            text: wmText,
            fontSize: wmFontSize,
            opacity: wmOpacity,
            angle: wmAngle,
            pageIndices: indices,
          },
        });
        outputName = `watermarked-${files[0].name}`;
      }

      const url = URL.createObjectURL(workerOut.blob);
      setResult({
        url,
        filename: outputName,
        sizeBytes: workerOut.blob.size,
        durationMs: workerOut.durationMs,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Terjadi kesalahan saat memproses PDF."
      );
    } finally {
      setProcessing(false);
    }
  }

  return (
    <main className="container">
      <header className="header">
        <h1>PDF SaaS — Workspace Lokal</h1>
        <p>
          Enam alat PDF Tier 1 berjalan langsung di perangkat Anda menggunakan{" "}
          <code>@pdf-saas/pdf-core</code>.
        </p>
        <span className="badge">
          Diproses 100% di browser (Web Worker) — file tidak pernah diunggah ke server
        </span>
      </header>

      <nav className="tabs" aria-label="Pilih alat PDF">
        {TOOL_LABELS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`tab ${tab === item.id ? "active" : ""}`}
            onClick={() => handleTabChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <section className="panel">
        <div
          className={`dropzone ${dragOver ? "dragover" : ""}`}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addIncomingFiles(e.dataTransfer.files);
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              fileInputRef.current?.click();
            }
          }}
        >
          <strong>
            {tab === "merge"
              ? "Klik atau seret beberapa file PDF ke sini"
              : tab === "jpg_to_pdf"
                ? "Klik atau seret gambar JPG/JPEG ke sini"
                : "Klik atau seret 1 file PDF ke sini"}
          </strong>
          <span>
            {isMultiFile
              ? "Anda bisa mengatur urutan file sebelum diproses."
              : "Ukuran file besar tetap aman karena tidak melewati bandwidth server."}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept={
              isImageTab ? "image/jpeg,.jpg,.jpeg" : "application/pdf,.pdf"
            }
            multiple={isMultiFile}
            className="file-input"
            onChange={(e) => {
              addIncomingFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {files.length > 0 && (
          <ul className="file-list">
            {files.map((file, idx) => (
              <li className="file-item" key={`${file.name}-${idx}`}>
                <div className="file-meta">
                  <div className="file-name">
                    {isMultiFile ? `${idx + 1}. ${file.name}` : file.name}
                  </div>
                  <div className="file-size">{formatBytes(file.size)}</div>
                </div>
                <div className="file-actions">
                  {isMultiFile && (
                    <>
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={idx === 0}
                        onClick={() => moveFile(idx, -1)}
                        aria-label="Naikkan urutan"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={idx === files.length - 1}
                        onClick={() => moveFile(idx, 1)}
                        aria-label="Turunkan urutan"
                      >
                        ↓
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => removeFile(idx)}
                    aria-label="Hapus file"
                  >
                    Hapus
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {tab === "split" && (
          <div className="controls">
            <div className="field">
              <label htmlFor="split-range">Rentang halaman yang diambil</label>
              <input
                id="split-range"
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="Contoh: 1-3, 5"
              />
              <small>Nomor halaman dimulai dari 1. Pisahkan dengan koma.</small>
            </div>
          </div>
        )}

        {tab === "rotate" && (
          <div className="controls">
            <div className="field">
              <label htmlFor="rotate-angle">Sudut rotasi (searah jarum jam)</label>
              <select
                id="rotate-angle"
                value={angle}
                onChange={(e) =>
                  setAngle(Number(e.target.value) as 90 | 180 | 270)
                }
              >
                <option value={90}>90° ke kanan</option>
                <option value={180}>180° terbalik</option>
                <option value={270}>270° (90° ke kiri)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="rotate-range">Halaman tertentu (opsional)</label>
              <input
                id="rotate-range"
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="Kosongkan untuk semua halaman"
              />
              <small>Contoh: 1, 3-4. Jika kosong, semua halaman diputar.</small>
            </div>
          </div>
        )}

        {tab === "organize" && (
          <div className="controls">
            <div className="field">
              <label htmlFor="organize-spec">
                Urutan &amp; rotasi halaman (format: <code>halaman:sudut</code>)
              </label>
              <input
                id="organize-spec"
                type="text"
                value={organizeSpec}
                onChange={(e) => setOrganizeSpec(e.target.value)}
                placeholder="Contoh: 3:90, 1, 2:180"
              />
              <small>
                Halaman yang tidak ditulis akan dihapus. Sudut opsional: 0, 90,
                180, atau 270.
              </small>
            </div>
          </div>
        )}

        {tab === "jpg_to_pdf" && (
          <div className="controls">
            <div className="field">
              <label htmlFor="jpg-preset">Ukuran halaman PDF</label>
              <select
                id="jpg-preset"
                value={jpgPreset}
                onChange={(e) => setJpgPreset(e.target.value as JpgPagePreset)}
              >
                <option value="a4_portrait">A4 Portrait (margin 24pt)</option>
                <option value="a4_landscape">A4 Landscape (margin 24pt)</option>
                <option value="native">Mengikuti dimensi asli gambar</option>
              </select>
            </div>
          </div>
        )}

        {tab === "watermark" && (
          <div className="controls">
            <div className="field">
              <label htmlFor="wm-text">Teks watermark</label>
              <input
                id="wm-text"
                type="text"
                value={wmText}
                onChange={(e) => setWmText(e.target.value)}
                placeholder="Contoh: RAHASIA"
              />
            </div>
            <div className="field">
              <label htmlFor="wm-size">Ukuran font: {wmFontSize}pt</label>
              <input
                id="wm-size"
                type="range"
                min={14}
                max={96}
                value={wmFontSize}
                onChange={(e) => setWmFontSize(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="wm-opacity">
                Transparansi: {Math.round(wmOpacity * 100)}%
              </label>
              <input
                id="wm-opacity"
                type="range"
                min={0.05}
                max={0.8}
                step={0.05}
                value={wmOpacity}
                onChange={(e) => setWmOpacity(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="wm-angle">Sudut rotasi (derajat)</label>
              <select
                id="wm-angle"
                value={wmAngle}
                onChange={(e) => setWmAngle(Number(e.target.value))}
              >
                <option value={0}>0° mendatar</option>
                <option value={30}>30° miring ringan</option>
                <option value={45}>45° diagonal</option>
                <option value={-45}>-45° diagonal berlawanan</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="wm-range">Halaman tertentu (opsional)</label>
              <input
                id="wm-range"
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="Kosongkan untuk semua halaman"
              />
            </div>
          </div>
        )}

        <button
          type="button"
          className="btn-primary"
          disabled={
            processing ||
            files.length === 0 ||
            (tab === "merge" && files.length < 2)
          }
          onClick={handleProcess}
        >
          {processing
            ? "Memproses di Web Worker..."
            : tab === "merge"
              ? "Gabungkan PDF"
              : tab === "split"
                ? "Pisahkan Halaman"
                : tab === "rotate"
                  ? "Putar Halaman"
                  : tab === "organize"
                    ? "Susun Ulang PDF"
                    : tab === "jpg_to_pdf"
                      ? "Konversi ke PDF"
                      : "Terapkan Watermark"}
        </button>

        {error && <div className="alert-error">{error}</div>}

        {result && (
          <div className="result-box">
            <div className="result-info">
              <strong>{result.filename}</strong>
              <small>
                Ukuran: {formatBytes(result.sizeBytes)} · Waktu proses:{" "}
                {result.durationMs} ms (lokal)
              </small>
            </div>
            <a
              className="btn-download"
              href={result.url}
              download={result.filename}
            >
              Unduh Hasil PDF
            </a>
          </div>
        )}
      </section>
    </main>
  );
}
