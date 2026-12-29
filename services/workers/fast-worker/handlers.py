import os
import subprocess
import zipfile
from pathlib import Path


class ValidationError(ValueError):
    """Input tidak valid (tidak di-retry oleh worker)."""


class ProcessingError(RuntimeError):
    """Kesalahan saat mengeksekusi tool CLI PDF."""


def validate_pdf_header(input_path: Path, max_bytes: int) -> None:
    """Validasi ukuran file dan magic bytes '%PDF-' sebelum diproses."""
    if not input_path.exists():
        raise ValidationError("Berkas input tidak ditemukan.")
    size = input_path.stat().st_size
    if size == 0:
        raise ValidationError("Berkas input kosong.")
    if size > max_bytes:
        raise ValidationError("Ukuran berkas melebihi batas worker.")
    with input_path.open("rb") as f:
        header = f.read(5)
    if header != b"%PDF-":
        raise ValidationError("Berkas bukan PDF valid (magic bytes tidak cocok).")


def _run_cli(cmd: list[str], timeout_seconds: int) -> None:
    """Eksekusi CLI aman tanpa shell=True dan dengan timeout ketat."""
    try:
        proc = subprocess.run(
            cmd,
            shell=False,
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as exc:
        raise ProcessingError(f"Proses melewati batas waktu {timeout_seconds}s.") from exc
    if proc.returncode != 0:
        raise ProcessingError(
            f"CLI gagal (exit {proc.returncode}): {proc.stderr.decode('utf-8', errors='replace')[:300]}"
        )


def handle_compress_pdf(
    input_path: Path, work_dir: Path, timeout_seconds: int, preset: str = "ebook"
) -> tuple[Path, str]:
    allowed = {"screen", "ebook", "printer", "prepress"}
    safe_preset = preset if preset in allowed else "ebook"
    output_path = work_dir / "compressed.pdf"
    cmd = [
        "gs",
        "-sDEVICE=pdfwrite",
        "-dCompatibilityLevel=1.4",
        f"-dPDFSETTINGS=/{safe_preset}",
        "-dNOPAUSE",
        "-dQUIET",
        "-dBATCH",
        "-dSAFER",
        f"-sOutputFile={output_path}",
        str(input_path),
    ]
    _run_cli(cmd, timeout_seconds)
    return output_path, "application/pdf"


def handle_pdf_to_jpg(
    input_path: Path, work_dir: Path, timeout_seconds: int, dpi: int = 150
) -> tuple[Path, str]:
    safe_dpi = max(72, min(dpi, 300))
    prefix = work_dir / "page"
    cmd = [
        "pdftoppm",
        "-jpeg",
        "-r",
        str(safe_dpi),
        str(input_path),
        str(prefix),
    ]
    _run_cli(cmd, timeout_seconds)

    images = sorted(work_dir.glob("page-*.jpg"))
    if not images:
        raise ProcessingError("Tidak ada halaman JPG yang dihasilkan.")

    zip_path = work_dir / "pages.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for img in images:
            zf.write(img, arcname=img.name)
    return zip_path, "application/zip"


def handle_pdf_to_pdfa(
    input_path: Path, work_dir: Path, timeout_seconds: int
) -> tuple[Path, str]:
    output_path = work_dir / "output-pdfa.pdf"
    cmd = [
        "gs",
        "-dPDFA=2",
        "-dBATCH",
        "-dNOPAUSE",
        "-dQUIET",
        "-dSAFER",
        "-sColorConversionStrategy=RGB",
        "-sDEVICE=pdfwrite",
        "-dPDFACompatibilityPolicy=1",
        f"-sOutputFile={output_path}",
        str(input_path),
    ]
    _run_cli(cmd, timeout_seconds)
    return output_path, "application/pdf"


def dispatch_tool(
    tool: str,
    input_path: Path,
    work_dir: Path,
    timeout_seconds: int,
    params: dict | None = None,
) -> tuple[Path, str]:
    opts = params or {}
    if tool == "compress_pdf":
        return handle_compress_pdf(
            input_path, work_dir, timeout_seconds, str(opts.get("preset", "ebook"))
        )
    if tool == "pdf_to_jpg":
        return handle_pdf_to_jpg(
            input_path, work_dir, timeout_seconds, int(opts.get("dpi", 150))
        )
    if tool == "pdf_to_pdfa":
        return handle_pdf_to_pdfa(input_path, work_dir, timeout_seconds)
    raise ValidationError(f"Alat tidak didukung oleh fast-worker: {tool}")
