#!/usr/bin/env bash
# Разовая установка UMELO на чистый сервер с Ubuntu/Debian.
#
# Запускать от root:
#   sudo bash deploy/setup.sh
#
# Скрипт ставит Node 20, Nginx, создаёт пользователя umelo, кладёт
# приложение в /var/www/umelo и поднимает сервис. Домен и сертификат
# настраиваются после того, как A-запись в DNS уже указывает на сервер.

set -euo pipefail

APP_DIR=/var/www/umelo
REPO=https://github.com/adilopus/Umelo.git
BRANCH=main

if [ "$(id -u)" -ne 0 ]; then
  echo "Запускать от root: sudo bash deploy/setup.sh" >&2
  exit 1
fi

echo "==> Системные пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx curl ca-certificates gnupg git rsync ufw

echo "==> Node 20"
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key |
    gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs
fi
echo "    node $(node -v), npm $(npm -v)"

echo "==> Пользователь umelo"
if ! id umelo >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /home/umelo --shell /usr/bin/bash umelo
fi

echo "==> Приложение в $APP_DIR"
mkdir -p "$APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --all --prune
else
  sudo -u umelo git clone --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
chown -R umelo:umelo "$APP_DIR"

echo "==> Зависимости и сборка"
sudo -u umelo npm ci --no-audit --no-fund
sudo -u umelo npm run build
# Dev-зависимости после сборки не нужны: освобождаем ~300 МБ.
sudo -u umelo npm prune --omit=dev

echo "==> Сервис"
install -m 644 "$APP_DIR/deploy/umelo.service" /etc/systemd/system/umelo.service
systemctl daemon-reload
systemctl enable --now umelo
sleep 3
systemctl --no-pager --full status umelo | head -n 5 || true

echo "==> Nginx"
install -m 644 "$APP_DIR/deploy/nginx.conf" /etc/nginx/sites-available/umelo
ln -sfn /etc/nginx/sites-available/umelo /etc/nginx/sites-enabled/umelo
rm -f /etc/nginx/sites-enabled/default
if nginx -t; then
  systemctl reload nginx
else
  echo "nginx -t не прошёл: поправьте конфиг и повторите reload" >&2
  exit 1
fi

echo "==> Файрвол"
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw allow 'Nginx Full' >/dev/null 2>&1 || true
ufw --force enable >/dev/null 2>&1 || true
ufw status || true

echo
echo "Готово. Локально приложение отвечает на 127.0.0.1:3000"
curl -fsS -o /dev/null -w "    HTTP %{http_code}\n" http://127.0.0.1:3000/feed || true
echo
echo "Дальше:"
echo "  1. Направьте A-запись домена на IP этого сервера и подождите 5–15 минут."
echo "  2. Замените домен в конфиге Nginx и перезагрузите его:"
echo "       sudo sed -i 's/umelo\\.ru/ваш-домен.ru/g' /etc/nginx/sites-available/umelo"
echo "       sudo nginx -t && sudo systemctl reload nginx"
echo "  3. Выпустите сертификат:"
echo "       sudo certbot --nginx -d ваш-домен.ru -d www.ваш-домен.ru"
echo "  4. Отправьте в main — деплой: sudo bash $APP_DIR/deploy/deploy.sh"