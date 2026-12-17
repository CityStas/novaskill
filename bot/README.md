# NovaSkill bot — Telegram webhook → Google Sheets

Cloudflare Worker (ES module, без зависимостей). Принимает сообщения Telegram через webhook и дописывает email в лист **«Задача 2»** Google-таблицы.

Бот: https://t.me/iloyou1620_bot
Воркер: https://novaskill-bot.sekadist.workers.dev

## Маршруты

| Маршрут | Назначение |
|---|---|
| `POST /webhook/telegram` | Webhook Telegram. Без корректного `X-Telegram-Bot-Api-Secret-Token` → `401` |
| `POST /admin/setup` | `setWebhook` + `getWebhookInfo`. Заголовок `X-Admin-Secret` = `TELEGRAM_WEBHOOK_SECRET` |
| всё остальное | `404` |

## Логика

- Только `update.message` с `text`. `edited_message`, `channel_post`, `callback_query`, `my_chat_member` и т.п. → `200`, без записи.
- `/start`, `/help` → приветствие «Отправьте один email, например name@example.com».
- Валидный email (SPEC §5.2): trim, lowercase, ≤ 254 символов, без пробелов/управляющих символов внутри, строгий regex, локальная часть ≤ 64, метки домена ≤ 63, TLD ≥ 2 букв, первый символ не `= + - @`.
- Невалидный ввод / не-текст / несколько адресов → подсказка, в таблицу не пишется.
- Запись: `spreadsheets.values.append` в `'Задача 2'!A:D`, `valueInputOption=RAW`, `insertDataOption=INSERT_ROWS`, строка `[МСК YYYY-MM-DD HH:mm:ss, email, telegram, update_id]`.
- Ошибка Sheets → `500` (Telegram повторит доставку), пользователю generic-ответ, детали только в лог (email маскируется `t***@example.com`).
- Rate limit: ≤ 10 сообщений/мин на `chat_id`. Счётчик в памяти изолята + зеркало в KV (`rl:<chat_id>`, `expirationTtl` ≥ 60 с — требование Cloudflare KV); сверх лимита — без записи, один ответ «Слишком много сообщений. Подождите минуту.», дальше молча.
- Идемпотентность: `update_id` в KV с TTL 24 ч — повторная доставка не создаёт дубль.
- Ответы без `parse_mode`, `chat_id` берётся только из `update.message.chat.id`.

## Секреты (wrangler secret put)

| Имя | Значение |
|---|---|
| `TELEGRAM_BOT_TOKEN` | токен от BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | случайные 32+ байта hex; тот же передаётся в `setWebhook` |
| `GOOGLE_SPREADSHEET_ID` | ID Google-таблицы |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `client_email` сервисного аккаунта |
| `GOOGLE_PRIVATE_KEY` | `private_key` из JSON-ключа (можно с литералами `\n`) |

KV: биндинг `BOT_KV` в `wrangler.toml`.

## Деплой

```powershell
cd F:\Pets\Projects\freel\LENIVINS\bot
npm test                       # 18 тестов: валидация, webhook-сценарии, rate limit, 401, идемпотентность
npx wrangler deploy            # https://novaskill-bot.sekadist.workers.dev
```

## Установка webhook

```powershell
$sec = (Get-Content F:\Pets\Projects\freel\LENIVINS-secrets\webhook-secret.txt -Raw).Trim()
Invoke-RestMethod -Method Post -Uri "https://novaskill-bot.sekadist.workers.dev/admin/setup" -Headers @{ "X-Admin-Secret" = $sec } | ConvertTo-Json -Depth 5
```

Роут сам вызывает `setWebhook` (`allowed_updates=["message"]`, `drop_pending_updates=true`) и возвращает `getWebhookInfo` без секрета.

## Структура

```
bot/
├── src/index.js        обработчик Worker
├── test/               node --test (helpers + симуляция webhook с моком fetch/KV)
├── wrangler.toml       name, main, KV BOT_KV
├── package.json        type: module, скрипты test/deploy
└── README.md
```
