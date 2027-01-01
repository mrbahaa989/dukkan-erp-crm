#!/usr/bin/env bash
# One command installs one shop on a fresh Ubuntu/Debian server with HTTPS.
#   sudo bash deploy/install.sh                 -> free address based on the server IP
#   sudo bash deploy/install.sh pos.myshop.com  -> your own domain (point its A record here first)
# Running it again updates the code and keeps the data and settings.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

[ "$(id -u)" -eq 0 ] || { echo "شغّل الأمر بـ sudo / Run with sudo"; exit 1; }

if ! command -v docker >/dev/null 2>&1; then
  echo "==> تثبيت Docker"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || { echo "Docker Compose plugin is missing"; exit 1; }

domain="${1:-}"
if [ -z "$domain" ] && [ -f .env.vps ]; then
  domain="$(sed -n 's/^DOMAIN=//p' .env.vps | head -1)"
fi
if [ -z "$domain" ] || [ "$domain" = "pos.example.com" ]; then
  ip="$(curl -4fsS --max-time 10 https://api.ipify.org)" || { echo "Could not detect the public IP; pass a domain."; exit 1; }
  domain="${ip//./-}.sslip.io"
fi

[ -f .env.vps ] || cp .env.vps.example .env.vps
set_var() {
  if grep -q "^$1=" .env.vps; then sed -i "s|^$1=.*|$1=$2|" .env.vps; else echo "$1=$2" >> .env.vps; fi
}
set_var DOMAIN "$domain"
token="$(sed -n 's/^SETUP_TOKEN=//p' .env.vps | head -1)"
if [ -z "$token" ]; then
  token="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  set_var SETUP_TOKEN "$token"
fi
chmod 600 .env.vps

docker compose --env-file .env.vps up -d --build

echo "==> انتظار تشغيل النظام"
for _ in $(seq 1 60); do
  if docker compose --env-file .env.vps exec -T dukkan wget -qO- http://127.0.0.1:3000/health >/dev/null 2>&1; then
    printf '\nتم التركيب ✅\nافتح هذا الرابط لإنشاء حساب المالك (لا تشاركه):\nhttps://%s/#setup=%s\n' "$domain" "$token"
    exit 0
  fi
  sleep 2
done
echo "النظام لم يبدأ. شاهد السجل: docker compose --env-file deploy/.env.vps logs dukkan"
exit 1
