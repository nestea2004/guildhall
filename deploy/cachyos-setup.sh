#!/usr/bin/env bash
# Guildhall setup for CachyOS (and other Arch-based systems).
#
# Run from the project folder:   ./deploy/cachyos-setup.sh
#
# It installs Docker, writes .env, builds the site and starts it so it
# comes back by itself after a reboot. Run it again any time to update.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

say()  { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

command -v pacman >/dev/null || fail "pacman not found. This script is for CachyOS / Arch Linux."
[ -f docker-compose.yml ] || fail "Run this from the Guildhall project folder."
[ "$(id -u)" -ne 0 ] || fail "Run this as your normal user (it uses sudo when it needs to)."

# ---------------------------------------------------------------- Docker
say "Installing Docker (skips anything already installed)"
sudo pacman -S --needed --noconfirm docker docker-compose docker-buildx

say "Starting Docker and enabling it at boot"
sudo systemctl enable --now docker.service

if ! id -nG "$USER" | grep -qw docker; then
  sudo usermod -aG docker "$USER"
  echo "Added $USER to the docker group (takes effect after you log out and back in)."
fi
# Until the group change applies, use sudo for docker.
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi

# ---------------------------------------------------------------- .env
rand() { head -c 96 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
lan_ip() {
  local ip
  ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
  [ -n "$ip" ] || ip="$(hostname -i 2>/dev/null | awk '{print $1}')"
  echo "$ip"
}

if [ -f .env ]; then
  say "Keeping your existing .env (delete it and re-run to change the setup)"
else
  say "How should people reach the site?"
  echo "  1) Only this computer        http://localhost:3000"
  echo "  2) Devices on my home network http://$(lan_ip):3000"
  echo "  3) The internet, on my own domain with HTTPS"
  read -rp "Choose 1, 2 or 3 [1]: " MODE
  MODE="${MODE:-1}"

  BIND_ADDR=127.0.0.1
  SITE_DOMAIN=""
  case "$MODE" in
    1) WEB="http://localhost:3000"; RT="http://localhost:4000"; SECURE=false ;;
    2) IP="$(lan_ip)"; [ -n "$IP" ] || fail "Couldn't find this computer's network address."
       WEB="http://$IP:3000"; RT="http://$IP:4000"; SECURE=false; BIND_ADDR=0.0.0.0 ;;
    3) read -rp "Domain name (e.g. forums.example.com): " SITE_DOMAIN
       [ -n "$SITE_DOMAIN" ] || fail "A domain name is needed for internet mode."
       WEB="https://$SITE_DOMAIN"; RT="https://$SITE_DOMAIN"; SECURE=true ;;
    *) fail "Please choose 1, 2 or 3." ;;
  esac

  echo
  echo "Battle.net keys come from https://develop.battle.net (redirect URL: $WEB/api/bnet/callback)."
  read -rp "Battle.net client ID (leave empty to use sample characters for now): " BNET_ID
  BNET_SECRET=""; MOCK=true
  if [ -n "$BNET_ID" ]; then
    read -rsp "Battle.net client secret: " BNET_SECRET; echo
    read -rp "Region (us, eu, kr, tw) [us]: " REGION
    MOCK=false
  fi

  umask 077
  cat > .env <<EOF
# Written by deploy/cachyos-setup.sh. Keep this file private.
MODE=$MODE
BIND_ADDR=$BIND_ADDR
SITE_DOMAIN=$SITE_DOMAIN
POSTGRES_PASSWORD=$(rand 32)
APP_SECRET=$(rand 64)
SMTP_URL=
MAIL_FROM=Guildhall <no-reply@${SITE_DOMAIN:-localhost}>
WEB_ORIGIN=$WEB
REALTIME_PUBLIC_URL=$RT
COOKIE_SECURE=$SECURE
BNET_CLIENT_ID=$BNET_ID
BNET_CLIENT_SECRET=$BNET_SECRET
BNET_REGION=${REGION:-us}
BNET_REDIRECT_URI=$WEB/api/bnet/callback
BNET_REFRESH_HOURS=3
BNET_MOCK=$MOCK
EOF
  umask 022
  echo "Saved settings to .env"
fi

# Older .env files (from before the security update) need a few new settings.
if ! grep -q '^APP_SECRET=.\+' .env; then
  sed -i '/^APP_SECRET=/d' .env
  echo "APP_SECRET=$(rand 64)" >> .env
  echo "Added APP_SECRET to .env (used to encrypt 2FA secrets and Battle.net tokens; keep it safe and don't change it)."
fi
grep -q '^SMTP_URL=' .env || echo 'SMTP_URL=' >> .env
grep -q '^MAIL_FROM=' .env || echo 'MAIL_FROM=Guildhall <no-reply@localhost>' >> .env

set -a; . ./.env; set +a
COMPOSE=(-f docker-compose.yml)
[ "${MODE:-1}" = 3 ] && COMPOSE+=(-f docker-compose.public.yml)

# ---------------------------------------------------------------- firewall
open_ports() {
  if command -v ufw >/dev/null && sudo ufw status | grep -q "Status: active"; then
    for p in "$@"; do sudo ufw allow "$p" >/dev/null; done
    echo "Opened ports $* in ufw."
  elif command -v firewall-cmd >/dev/null && sudo firewall-cmd --state >/dev/null 2>&1; then
    for p in "$@"; do sudo firewall-cmd --permanent --add-port="$p" >/dev/null; done
    sudo firewall-cmd --reload >/dev/null
    echo "Opened ports $* in firewalld."
  fi
}
case "${MODE:-1}" in
  2) say "Allowing your network through the firewall"; open_ports 3000/tcp 4000/tcp ;;
  3) say "Allowing web traffic through the firewall";  open_ports 80/tcp 443/tcp 443/udp ;;
esac

# ---------------------------------------------------------------- build + start
say "Building and starting Guildhall (the first build takes a few minutes)"
"${DOCKER[@]}" compose "${COMPOSE[@]}" up -d --build --remove-orphans

say "Waiting for the site to answer"
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 \
     || "${DOCKER[@]}" compose "${COMPOSE[@]}" exec -T web wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    OK=1; break
  fi
  sleep 2
done
[ "${OK:-0}" = 1 ] || fail "The site didn't start. See the logs with: ${DOCKER[*]} compose logs api web"

say "Guildhall is live at $WEB_ORIGIN"
if [ "${MODE:-1}" = 3 ]; then
  cat <<EOF
For HTTPS to work, the internet has to reach this computer:
  - Point $SITE_DOMAIN (an A record) at your home's public IP address.
  - On your router, forward ports 80 and 443 to $(lan_ip).
  The certificate is issued automatically on the first visit.
If your provider blocks those ports or your IP changes often, see "Behind a home
connection" in README.md for a Cloudflare Tunnel alternative.
EOF
fi
echo
if [ -z "${SMTP_URL:-}" ]; then
  echo "Email isn't set up yet, so password-reset emails are written to the log instead"
  echo "(see them with: ${DOCKER[*]} compose logs api | grep -A12 '\[mail\]'). Set SMTP_URL in .env to send real email."
fi
echo "It restarts by itself after a reboot. Useful commands are in README.md (Running live)."
