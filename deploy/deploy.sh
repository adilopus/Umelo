#!/usr/bin/env bash
# Обновление UMELO на сервере: подтянуть main, пересобрать, перезапустить.
#
#   sudo bash /var/www/umelo/deploy/deploy.sh
#
# Сборка идёт до перезапуска, поэтому сайт падает меньше чем на секунду:
# старый процесс продолжает отвечать, пока собирается новый.

set -euo pipefail

APP_DIR=/var/www/umelo
BRANCH=main

cd "$APP_DIR"

echo "==> До: $(git rev-parse --short HEAD)"
git fetch origin "$BRANCH" --quiet
git reset --hard "origin/$BRANCH" --quiet
echo "==> После: $(git rev-parse --short HEAD) — $(git log -1 --pretty=%s)"

sudo -u umelo npm ci --no-audit --no-fund
sudo -u umelo npm run build
sudo -u umelo npm prune --omit=dev

systemctl restart umelo
sleep 2

# Сервис поднялся и отвечает — иначе видна причина, а не просто «502».
if ! systemctl is-active --quiet umelo; then
  echo "Сервис не запустился. Логи:" >&2
  journalctl -u umelo -n 30 --no-pager >&2
  exit 1
fi

code=$(curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/feed)
echo "==> Проверка /feed: HTTP $code"
if [ "$code" != "200" ]; then
  journalctl -u umelo -n 30 --no-pager >&2
  exit 1
fi

echo "Готово."