# Развёртывание UMELO на своём сервере

Схема: Nginx (443) → `127.0.0.1:3000` → `next start` под systemd.
Наружу открыты только 22, 80 и 443; порт приложения наружу не выставлен.

Зачем: на Netlify бесплатный план даёт 300 кредитов на цикл, а цикл идёт с 27-го
по 27-е — это примерно два продакшен-деплоя в месяц на весь проект. На своём
сервере деплои бесплатны и без ограничений.

## 1. Что нужно на сервере

- Ubuntu 22.04/24.04 или Debian 12, **без панели** ispmanager/Vesta
- 1 vCPU, 2 ГБ RAM, 20+ ГБ SSD
- Публичный IPv4 и root по SSH
- Свой домен. `umelo.netlify.app` не переезжает — это домен Netlify

## 2. Установка

```bash
git clone https://github.com/adilopus/Umelo.git /tmp/umelo
sudo bash /tmp/umelo/deploy/setup.sh
```

Скрипт поставит Node 20, Nginx, создаст пользователя `umelo`, разложит
приложение в `/var/www/umelo`, соберёт его и запустит сервис.

## 3. Домен и сертификат

A-запись домена должна указывать на IP сервера (ждать 5–15 минут), затем:

```bash
sudo sed -i 's/umelo\.ru/ваш-домен.ru/g' /etc/nginx/sites-available/umelo
sudo nginx -t && sudo systemctl reload nginx
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d ваш-домен.ru -d www.ваш-домен.ru
```

Certbot сам добавит блок 443 и редирект с 80 на HTTPS, а также таймер
автопродления. Проверить: `sudo certbot renew --dry-run`.

## 4. Деплой

```bash
sudo bash /var/www/umelo/deploy/deploy.sh
```

Скрипт подтягивает `main`, ставит зависимости, собирает, перезапускает сервис
и проверяет `/feed`. Ошибка сборки или падение сервиса показываются с логами,
а не молча.

## 5. Если что-то пошло не так

```bash
systemctl status umelo          # состояние
journalctl -u umelo -f         # логи вживую
sudo systemctl restart umelo   # перезапуск без пересборки
```

Откатить на предыдущий коммит:

```bash
cd /var/www/umelo && git log --oneline -5
git reset --hard <нужный-коммит> && sudo -u umelo npm ci && sudo -u umelo npm run build && sudo systemctl restart umelo
```

## 6. Переменные окружения

Базовому приложению ничего не нужно: данные в мок-сторе, внешней базы нет.
Файл `/var/www/umelo/.env.local` в git не попадает:

```bash
sudo -u umelo touch /var/www/umelo/.env.local
sudo chmod 600 /var/www/umelo/.env.local
sudo systemctl restart umelo
```

### ИИ-помощник

Помощник работает через любой OpenAI-совместимый API. Пока переменных нет,
панель открывается и честно пишет «не подключён» — интерфейс не ломается.

```bash
sudo -u umelo tee -a /var/www/umelo/.env.local >/dev/null <<'EOF'
AI_API_KEY=ваш-ключ
AI_BASE_URL=https://api.openai.com/v1
AI_MODEL=gpt-4o-mini
EOF
sudo systemctl restart umelo
```

- `AI_API_KEY` — ключ провайдера. Можно вместо него `OPENAI_API_KEY`.
- `AI_BASE_URL` — адрес API. Для OpenRouter: `https://openrouter.ai/api/v1`,
  для Groq: `https://api.groq.com/openai/v1`, для локального Ollama:
  `http://127.0.0.1:11434/v1`.
- `AI_MODEL` — имя модели у выбранного провайдера.

Ключ остаётся на сервере: браузер обращается только к `/api/assistant`.
Ограничение частоты — 20 сообщений за 10 минут с одного адреса.

## 7. Netlify оставляем как страховку

Пока идёт проверка, не отключайте сайт на Netlify: он работает на версии с
объединением разделов. Если VPS окажется хуже — достаточно вернуть A-запись
домена обратно. Деплои на Netlify при этом заблокированы по кредитам, сам сайт
жив.

## Замечание про service worker

Приложение регистрирует service worker и кэширует статику. Если после смены
домена или деплоя в браузере осталась старая версия — это кэш SW, а не сервер:
достаточно обновить страницу с очисткой кэша. При смене домена это происходит
один раз и само проходит.