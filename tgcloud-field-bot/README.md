# Полевой Telegram-пульт для «Жадные Игры — RPG OS» (Telegram Serverless / `@tgcloud/cli`)

Лёгкий обработчик для связки **iPhone SE 2020 → Telegram Serverless (`tgcloud`, встроенная SQLite) → `Zhadnie-igry`**.

- **Стек:** чистый JavaScript (ESM, Node.js 18+ для CLI `@tgcloud/cli`), встроенный `sdk` и `sdk/db` (SQLite), **без сторонних npm-пакетов**, без `fs` и без WebAssembly.
- **Безопасность:** токен Telegram-бота из `@BotFather` **не хранится в коде репозитория**. Команда `npx @tgcloud/cli login` сохраняет его локально в `.tgcloud/` (добавлено в `.gitignore`). Приватные настройки (`owner_chat_id`, опциональный `bridge_inbox_url` и `field_bridge_token`) хранятся во встроенной облачной SQLite (`bot_config`).
- **Формат обмена:** `zhadnie-igry.field-bridge.v1` (полная совместимость с `src/utils/fieldBridge.ts`, `POST /api/field/inbox` и разделом «Полевой контур» в `DataSettingsModal.tsx`).

## Развёртывание (Node.js 18+)

1. В Telegram открой `@BotFather` → выбери бота → **Bot Settings → Serverless** (если ещё не включено) и скопируй токен бота.
2. В терминале перейди в папку бота и привяжи токен локально (интерактивный ввод, в git не попадёт):
   ```bash
   cd ~/Zhadnie-igry/tgcloud-field-bot
   npx @tgcloud/cli login
   ```
3. Задеплой модули и примени миграцию встроенной SQLite:
   ```bash
   npx @tgcloud/cli push
   npx @tgcloud/cli migrate
   npx @tgcloud/cli webhook
   ```
4. Открой бота на iPhone SE 2020 или в Telegram Desktop и отправь `/start` — первый чат закрепится владельцем в таблице `bot_config`.
5. Проверка без деплоя (после `login`):
   ```bash
   npx @tgcloud/cli run handlers/message '{"chat":{"id":12345},"message_id":101,"date":1764950000,"text":"Турник 4х6 повт 25 мин #турник"}'
   ```

## Шпаргалка ввода с iPhone SE 2020

- **Факт с цифрами (`T2`):** `Турник 4 подхода 24 повт 25 мин #турник`
- **Фото / скрин (`T3`):** отправь фото с подписью `#турник` или `#еда`
- **Ссылка / артефакт (`T4`):** `https://github.com/... правки #артефакт`
- **Голосовое или видеокружок (`T5`):** запиши голос/кружок (`video_note`) — бот отметит `video_voice_verified` (`T5`)
- **Сон:** `#сон 7.5 ч 23:10-06:40`
- **Еда:** `#еда Курица 220г 320 ккал Б:52 Ж:6 У:2`
- **Вес:** `#вес 75.8 кг утром натощак`
- **Выгрузка в приложение:**
  - Отправь `/export` — бот пришлёт готовый файл `tgcloud-field-YYYY-MM-DD.json` (в Telegram Desktop достаточно сохранить его и загрузить в **«Жадные Игры → Данные → Импорт .json / .jsonl»**) + текст JSON для вставки с телефона, затем отправь `/ack`.
  - Опционально (если есть HTTPS-туннель к локальному `server.ts`): `/set_bridge https://<host>/api/field/inbox [токен]` → `/push` → в приложении нажать **«Забрать из /api/field/inbox»**.
- **Разговорный тренер английского (`ENGLISH_TRAINER_SPEC.md`):**
  - Команды `/english`, `/english_reset`, `/english_status`, завершение фразой `Finish` / `Закончили`.
  - В локальном режиме работает через `npm run bot:poll` напрямую с Gemini API и `edge-tts`; в облачном `tgcloud` — проксируется на `/api/english/message` через заданный `/set_bridge`.
