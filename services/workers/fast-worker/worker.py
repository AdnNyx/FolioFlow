import json
import logging
import signal
import tempfile
import time
from pathlib import Path
from typing import Any

import boto3
import psycopg
import redis

from config import WorkerConfig, load_config
from handlers import ProcessingError, ValidationError, dispatch_tool, validate_pdf_header

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [fast-worker] %(message)s",
)
logger = logging.getLogger("fast-worker")

_running = True


def _handle_stop(signum: int, _frame: Any) -> None:
    global _running
    logger.info("Menerima sinyal %s, menghentikan worker dengan aman...", signum)
    _running = False


def _build_s3_client(cfg: WorkerConfig):
    kwargs: dict[str, Any] = {"region_name": cfg.s3_region}
    if cfg.s3_endpoint:
        kwargs["endpoint_url"] = cfg.s3_endpoint
    if cfg.s3_access_key_id and cfg.s3_secret_access_key:
        kwargs["aws_access_key_id"] = cfg.s3_access_key_id
        kwargs["aws_secret_access_key"] = cfg.s3_secret_access_key
    return boto3.client("s3", **kwargs)


def _update_job_status(
    db_url: str,
    job_id: str,
    status: str,
    output_key: str | None = None,
    cpu_ms: int = 0,
    error_code: str | None = None,
    error_message: str | None = None,
) -> None:
    if not db_url:
        return
    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            if status == "processing":
                cur.execute(
                    "UPDATE jobs SET status = 'processing' WHERE id = %s",
                    (job_id,),
                )
            elif status == "completed":
                cur.execute(
                    """
                    UPDATE jobs
                    SET status = 'completed',
                        output_object_key = %s,
                        cpu_ms = %s,
                        completed_at = NOW()
                    WHERE id = %s
                    """,
                    (output_key, cpu_ms, job_id),
                )
            else:
                cur.execute(
                    """
                    UPDATE jobs
                    SET status = 'failed',
                        error_code = %s,
                        error_message = %s,
                        cpu_ms = %s,
                        completed_at = NOW()
                    WHERE id = %s
                    """,
                    (error_code, (error_message or "")[:500], cpu_ms, job_id),
                )
        conn.commit()


def process_message(cfg: WorkerConfig, s3_client, raw_payload: str) -> None:
    payload = json.loads(raw_payload)
    job_id = str(payload["jobId"])
    tool = str(payload["tool"])
    input_key = str(payload["inputObjectKey"])
    params = payload.get("params") if isinstance(payload.get("params"), dict) else {}

    logger.info("Memulai job id=%s tool=%s", job_id, tool)
    start = time.monotonic()
    _update_job_status(cfg.database_url, job_id, "processing")

    try:
        with tempfile.TemporaryDirectory(prefix="pdf-fast-") as tmp_dir:
            work_dir = Path(tmp_dir)
            input_path = work_dir / "input.pdf"

            s3_client.download_file(cfg.s3_bucket, input_key, str(input_path))
            validate_pdf_header(input_path, cfg.max_input_bytes)

            output_path, content_type = dispatch_tool(
                tool=tool,
                input_path=input_path,
                work_dir=work_dir,
                timeout_seconds=cfg.job_timeout_seconds,
                params=params,
            )

            output_key = f"outputs/{job_id}/{output_path.name}"
            s3_client.upload_file(
                str(output_path),
                cfg.s3_bucket,
                output_key,
                ExtraArgs={"ContentType": content_type},
            )

        cpu_ms = int((time.monotonic() - start) * 1000)
        _update_job_status(
            cfg.database_url, job_id, "completed", output_key=output_key, cpu_ms=cpu_ms
        )
        logger.info("Job selesai id=%s duration_ms=%d", job_id, cpu_ms)
    except ValidationError as exc:
        cpu_ms = int((time.monotonic() - start) * 1000)
        logger.warning("Validasi gagal id=%s code=VALIDATION_ERROR: %s", job_id, exc)
        _update_job_status(
            cfg.database_url, job_id, "failed",
            cpu_ms=cpu_ms, error_code="VALIDATION_ERROR", error_message=str(exc),
        )
    except ProcessingError as exc:
        cpu_ms = int((time.monotonic() - start) * 1000)
        logger.error("Proses gagal id=%s code=PROCESSING_ERROR: %s", job_id, exc)
        _update_job_status(
            cfg.database_url, job_id, "failed",
            cpu_ms=cpu_ms, error_code="PROCESSING_ERROR", error_message=str(exc),
        )
    except Exception as exc:
        cpu_ms = int((time.monotonic() - start) * 1000)
        logger.exception("Error tak terduga id=%s", job_id)
        _update_job_status(
            cfg.database_url, job_id, "failed",
            cpu_ms=cpu_ms, error_code="INTERNAL_ERROR", error_message=type(exc).__name__,
        )


def main() -> None:
    signal.signal(signal.SIGINT, _handle_stop)
    signal.signal(signal.SIGTERM, _handle_stop)

    cfg = load_config()
    rds = redis.Redis.from_url(cfg.redis_url, decode_responses=True)
    s3_client = _build_s3_client(cfg)

    logger.info("fast-worker mendengarkan antrean %s", cfg.queue_name)
    while _running:
        item = rds.brpop(cfg.queue_name, timeout=2)
        if not item:
            continue
        _, raw_payload = item
        process_message(cfg, s3_client, raw_payload)

    logger.info("fast-worker berhenti dengan bersih.")


if __name__ == "__main__":
    main()
