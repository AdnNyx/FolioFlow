#!/usr/bin/env bash
set -euo pipefail

echo "1) Mengecek pnpm..."
if ! command -v pnpm >/dev/null 2>&1; then
  npm install -g pnpm@9.15.0
fi

echo "2) Menginstal dependensi monorepo JS/TS..."
pnpm install

echo "3) Sinkronisasi modul Go Control Plane..."
if command -v go >/dev/null 2>&1; then
  (cd services/api && go mod tidy)
else
  echo "   [SKIP] Go belum terpasang. Instal Go 1.23+ lalu jalankan: cd services/api && go mod tidy"
fi

echo "4) Menyiapkan venv Python untuk fast-worker & heavy-worker..."
for w in fast-worker heavy-worker; do
  python3 -m venv "services/workers/$w/.venv"
  "services/workers/$w/.venv/bin/pip" install --upgrade pip
  "services/workers/$w/.venv/bin/pip" install -r "services/workers/$w/requirements.txt"
done

echo "Setup awal selesai."
