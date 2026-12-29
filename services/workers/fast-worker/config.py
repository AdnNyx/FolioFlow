import os
from dataclasses import dataclass


@dataclass(frozen=True)
class WorkerConfig:
    redis_url: str
    database_url: str
    queue_name: str
    s3_region: str
    s3_endpoint: str
    s3_bucket: str
    s3_access_key_id: str
    s3_secret_access_key: str
    job_timeout_seconds: int
    max_input_bytes: int


def load_config() -> WorkerConfig:
    return WorkerConfig(
        redis_url=os.getenv("REDIS_URL", "redis://localhost:6379/0"),
        database_url=os.getenv("DATABASE_URL", ""),
        queue_name=os.getenv("FAST_QUEUE_NAME", "pdf:queue:fast"),
        s3_region=os.getenv("S3_REGION", "ap-southeast"),
        s3_endpoint=os.getenv("S3_ENDPOINT", ""),
        s3_bucket=os.getenv("S3_BUCKET", ""),
        s3_access_key_id=os.getenv("S3_ACCESS_KEY_ID", ""),
        s3_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY", ""),
        job_timeout_seconds=int(os.getenv("JOB_TIMEOUT_SECONDS", "60")),
        max_input_bytes=int(os.getenv("MAX_INPUT_BYTES", str(200 * 1024 * 1024))),
    )
