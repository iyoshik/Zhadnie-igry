# Полевой Telegram-пульт для «Жадные Игры — RPG OS» (Telegram Serverless / `tgcloud`)

Лёгкий обработчик для связки **iPhone SE 2020 → Telegram Serverless (`tgcloud`, встроенная SQLite) → `Zhadnie-igry`**.

- **Стек:** чистый JavaScript (ESM, Node.js 18+ для CLI `tgcloud`), встроенный `sdk` и `sdk/db` (SQLite), **без сторонних npm-пакетов**, без `fs` и без WebAssembly.
- **Безопасность:** токен бота из `@BotFather` **не хранится в коде репозитория** — он привязывается напрямую в Telegram Serverless (`@BotFather → Serverless`) и локальном профиле CLI `tgcloud`.
- **Формат обмена:** `zhadnie-igry.field-bridge.v1` (полная совместимость с `src/utils/fieldBridge.ts`, `POST /api/field/inbox` и разделом «Полевой контур» в `DataSettingsModal.tsx`).

## Развёртывание (Node.js 18+)

1. В Telegram открой `@BotFather` → выбери своего бота → **Bot Settings → Serverless** и включи Telegram Serverless.
2. Перейди в папку шаблона и авторизуй CLI `tgcloud`:
   ```bash
   cd tgcloud-field-bot
   npx @tgcloud/cli login
   ```
3. При необходимости задай переменные окружения в настройках проекта `tgcloud` (НЕ в коде):
   - `OWNER_CHAT_ID` — твой числовой Telegram ID (чтобы бот отвечал только тебе).
   - `BRIDGE_INBOX_URL` — опциональный HTTPS URL до `/api/field/inbox` (если нужен `/push`).
   - `FIELD_BRIDGE_TOKEN` — опциональный секрет для заголовка `X-Field-Token`.
4. Примени схему встроенной SQLite и выгрузи модули:
   ```bash
   npx @tgcloud/cli migrate
   npx @tgcloud/cli push
   ```
5. Локальный тест обработчика до публикации:
   ```bash
   npx @tgcloud/cli run handlers/message '{"chat":{"id":12345},"message_id":101,"date":1764950000,"text":"Турник 4х6 повт 25 мин #турник"}'
   ```

## Шпаргалка ввода с iPhone SE 2020

- **Факт с цифрами (`T2`):** `Турник 4 подхода 24 повт 25 мин #турник`
- **Фото / скрин (`T3`):** отправь фото с короткой подписью `#турник` или `#еда`
- **Ссылка / артефакт (`T4`):** `https://github.com/... правки этапа 4 #артефакт`
- **Голосовое или видеокружок (`T5`):** запиши кружок/голос с площадки — бот сам отметит `video_voice_verified` (`T5`)
- **Сон:** `#сон 7.5 ч 23:10-06:40`
- **Еда:** `#еда Курица 220г 320 ккал Б:52 Ж:6 У:2`
- **Вес:** `#вес 75.8 кг утром натощак`
- **Выгрузка в приложение:** отправь `/export`, скопируй JSON и вставь в «Жадные Игры → Данные → Полевой контур → Принять в Хронику», затем отправь `/ack` в боте.
