#!/usr/bin/env bash
# Installs or updates ZER0 on Debian 13:
#   curl -fsSL https://raw.githubusercontent.com/Ichilka/ZER0/main/install.sh | sudo bash
set -euo pipefail

main() {
  [ "$(id -u)" = 0 ] || { echo "Run this as root (with sudo)."; exit 1; }
  command -v apt-get >/dev/null && command -v systemctl >/dev/null || { echo "ZER0's installer needs Debian 13 (or another apt system with systemd)."; exit 1; }
  export DEBIAN_FRONTEND=noninteractive
  echo "== Tools to fetch and build ZER0"
  apt-get update -qq
  apt-get install -y -qq git ca-certificates curl nodejs npm >/dev/null </dev/null
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) || (a === 20 && b >= 19) ? 0 : 1)' \
    || { echo "ZER0 needs Node 20.19 or newer to build. Debian 13 has it."; exit 1; }

  local src
  src="$(mktemp -d)"
  trap "rm -rf '$src'" EXIT
  echo "== Download ZER0"
  git clone -q --depth 1 --branch "${ZER0_VERSION:-main}" "${ZER0_REPO:-https://github.com/Ichilka/ZER0.git}" "$src"
  git -C "$src" log -1 --format='%h %cs' > "$src/VERSION"
  echo "== Build the web app"
  (cd "$src/web" && npm ci --no-audit --no-fund --loglevel=error </dev/null && npm run -s build </dev/null)
  bash "$src/deploy/install.sh" </dev/null
}

main "$@"
