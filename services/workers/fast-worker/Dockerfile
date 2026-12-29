FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Dependensi sistem: Ghostscript & Poppler untuk compress, PDF/A, dan PDF->JPG
RUN apt-get update && apt-get install -y --no-install-recommends \
    ghostscript \
    poppler-utils \
    && rm -rf /var/lib/apt/lists/*

# User non-root (uid 10001) untuk isolasi worker
RUN groupadd --gid 10001 worker \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin worker

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=worker:worker config.py handlers.py worker.py ./

USER worker

# Jalankan worker; gunakan --read-only --tmpfs /tmp saat produksi
CMD ["python", "worker.py"]
