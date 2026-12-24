#!/usr/bin/env bash
# Installs or updates ZER0 on Debian 13. Run as root from the unpacked package.
# Code goes in /opt/zer0, your data in /var/lib/zer0. An update never changes your data.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$SRC/web/dist/index.html" ] && [ -f "$SRC/server/requirements.txt" ] || { echo "This package is incomplete."; exit 1; }

echo "== System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 python3-venv ca-certificates curl espeak-ng libgomp1 >/dev/null
python3 -c 'import sys; sys.exit(sys.version_info < (3, 12))' || { echo "ZER0 needs Python 3.12 or newer (Debian 13)."; exit 1; }

echo "== User and folders"
id zer0 >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/zer0 --shell /usr/sbin/nologin zer0
install -d -m 755 /opt/zer0
install -d -m 700 -o zer0 -g zer0 /var/lib/zer0 /var/lib/zer0/data /var/lib/zer0/brains /var/lib/zer0/claude
if [ ! -f /etc/zer0.env ]; then
  cat > /etc/zer0.env <<'ENV'
ZER0_SERVICE=1
ZER0_DATA=/var/lib/zer0/data
ZER0_BRAINS=/var/lib/zer0/brains
ZER0_FOLDERS=/var/lib/zer0/brains
ZER0_CLAUDE_HOME=/var/lib/zer0/claude
ZER0_HOSTS=127.0.0.1,localhost
ENV
fi
chmod 644 /etc/zer0.env

echo "== ZER0 (a few minutes the first time)"
rm -rf /opt/zer0/app.new /opt/zer0/venv.new
mkdir /opt/zer0/app.new
cp -r "$SRC/server" "$SRC/web" "$SRC/sample-vault" "$SRC/deploy" /opt/zer0/app.new/
[ ! -f "$SRC/VERSION" ] || cp "$SRC/VERSION" /opt/zer0/app.new/
chown -R root:root /opt/zer0/app.new
chmod -R u=rwX,go=rX /opt/zer0/app.new
# The new version gets its own Python folder, so the old one still works if this fails.
stamp="$(date +%Y%m%d%H%M%S)"
python3 -m venv "/opt/zer0/venv-$stamp"
"/opt/zer0/venv-$stamp/bin/pip" install -q --disable-pip-version-check -r /opt/zer0/app.new/server/requirements.txt -c /opt/zer0/app.new/server/constraints.txt
chmod -R go=rX "/opt/zer0/venv-$stamp"
claude=("/opt/zer0/venv-$stamp"/lib/python3*/site-packages/claude_agent_sdk/_bundled/claude)
runuser -u zer0 -- env HOME=/var/lib/zer0 CLAUDE_CONFIG_DIR=/var/lib/zer0/claude "${claude[0]}" --version || { echo "Claude Code doesn't run on this server's processor. Nothing was switched over."; exit 1; }

echo "== Voice files (about 600 MB, the first time only)"
(cd /opt/zer0/app.new/server && runuser -u zer0 -- env HOME=/var/lib/zer0 ZER0_DATA=/var/lib/zer0/data PYTHONDONTWRITEBYTECODE=1 "/opt/zer0/venv-$stamp/bin/python" -m zer0.models) \
  || echo "The voice files did not download. ZER0 works without them; try later with: zer0 voice"

echo "== Start"
old_venv="$(readlink /opt/zer0/venv || true)"
systemctl stop zer0 2>/dev/null || true
rm -rf /opt/zer0/app.old
[ ! -d /opt/zer0/app ] || mv /opt/zer0/app /opt/zer0/app.old
mv /opt/zer0/app.new /opt/zer0/app
ln -sfn "/opt/zer0/venv-$stamp" /opt/zer0/venv
install -m 755 /opt/zer0/app/deploy/zer0 /usr/local/bin/zer0
ln -sfn /usr/local/bin/zer0 /usr/bin/zer0  # "pct exec" does not look in /usr/local/bin
install -m 644 /opt/zer0/app/deploy/zer0.service /etc/systemd/system/zer0.service
systemctl daemon-reload
systemctl enable -q zer0
systemctl restart zer0
for _ in $(seq 30); do
  if curl -fs -m 2 http://127.0.0.1:8460/api/auth >/dev/null; then
    for v in /opt/zer0/venv-*; do [ "$v" = "/opt/zer0/venv-$stamp" ] || rm -rf "$v"; done
    echo "ZER0 is running."
    echo "To open it from your other devices, run one of:"
    echo "  zer0 connect                  a private https address through Tailscale"
    echo "  zer0 proxy NAME PROXY-IP      your own reverse proxy"
    echo "Then run 'zer0 code' for the setup code, open the address, and add your Claude API key."
    exit 0
  fi
  sleep 1
done
echo "ZER0 did not start:"
journalctl -u zer0 -n 20 --no-pager || true
if [ -d /opt/zer0/app.old ] && [ -n "$old_venv" ]; then
  echo "Going back to the version you had."
  systemctl stop zer0 || true
  rm -rf /opt/zer0/app && mv /opt/zer0/app.old /opt/zer0/app
  ln -sfn "$old_venv" /opt/zer0/venv
  install -m 644 /opt/zer0/app/deploy/zer0.service /etc/systemd/system/zer0.service
  systemctl daemon-reload
  systemctl start zer0 || true
fi
exit 1
