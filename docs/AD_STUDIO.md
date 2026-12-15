# Ad Studio (рекламная студия)

Вкладка компании **Ad Studio**: медиатека (картинки и видео), публикация на страницы (сразу или по расписанию)
и платная реклама с бюджетом в день и датами. Код: `src/server/studio/`, `src/app/app/studio/`,
миграция `20261213000005_ad_studio.sql`.

## Что умеет

| Площадка | Публикация | Реклама | Ограничения площадки |
|---|---|---|---|
| Facebook Page | фото, несколько фото одним постом, видео | — | — |
| Instagram (Business / Creator) | фото (только JPG), Reels, карусель до 10 | — | до 100 постов в сутки; аккаунт привязан к странице Facebook |
| TikTok | видео, фото-посты | — | пока TikTok не одобрил приложение (аудит) — посты видны только автору; фото только с подтверждённого адреса |
| YouTube | видео (публичное) | — | около 100 загрузок в день по умолчанию |
| Meta ads (Facebook + Instagram) | — | сайт, звонки, охват | для своих рекламных аккаунтов работает сразу; для чужих — App Review |
| TikTok ads | — | сайт, охват (видео) | TikTok-аккаунт должен быть привязан к рекламному (Assets → Identities) |
| Google Ads | — | Demand Gen (YouTube, Gmail, Discover): видео с YouTube или картинка + квадратный логотип | обычные «Video» кампании через API создать нельзя (правило Google); нужен рекламный аккаунт и доступ к API |

Кампания всегда создаётся **выключенной**. Включает человек кнопкой Switch on (с подтверждением).
Платит рекламодатель площадке напрямую, платформа денег не касается. У Meta и TikTok даты окончания стоят на
самой площадке; у Google кампания создаётся без дат, и платформа сама выключает её в день окончания.

## Как устроено (коротко)

- Файлы — в Supabase Storage, приватная корзина `studio`. Браузер грузит файл прямо в Storage по одноразовой
  ссылке (большие видео не идут через Vercel). Корзина создаётся миграцией, а если Storage ещё не готов — при первой загрузке.
- Площадки забирают файлы по короткоживущим подписанным ссылкам на адресе самой платформы:
  `/api/studio/file/<токен>/<имя>` (6 часов, HMAC от `TOKEN_ENCRYPTION_KEY`).
- Входы — отдельные от «Data Connections» (свои адреса возврата), токены зашифрованы (AAD = id строки).
- Публикации и сборка кампаний идут в фоне по шагам (обработка видео у площадок занимает минуты): сразу после
  действия; кроме того, база раз в минуту проверяет, есть ли работа (`private.wake_studio()`, задание `mip-studio`),
  и только тогда зовёт `/api/studio/run` с токеном планировщика из Vault.

## Включение на рабочем сайте (один раз)

**Проще всего: страница Platform setup (`/app/platform`).** Там пошаговый мастер по каждой площадке: ссылки, кнопки «Copy»
для адресов, поля для ключей и кнопка «Save and check» (ключи проверяются у площадки и сохраняются в базе зашифрованными,
таблица `platform_app_keys`; без Vercel и Redeploy). Сохранённый ключ важнее переменной окружения. Страницу видят только
админы платформы: строка в `platform_admins` (добавляется вручную через SQL). Миграция `20261213000007_platform_app_keys.sql`.
Ниже то же самое вручную, через переменные окружения.

1. Применить миграции `20261213000005_ad_studio.sql` и `20261213000006_studio_wake.sql` (вторая сама ставит задание
   `mip-studio`, если планировщик уже настроен; иначе после `private.configure_scheduler`:
   `select cron.schedule('mip-studio', '* * * * *', 'select private.wake_studio()');`).
2. В Vercel должен быть `SUPABASE_SERVICE_ROLE_KEY` (нужен для файлов). Лимит размера файла в Supabase:
   Storage → Settings (на бесплатном плане 50 МБ на файл).
3. **Facebook / Instagram / Meta ads** — приложение Meta (тип Business), продукты Facebook Login и Marketing API.
   В Facebook Login → Settings добавить адрес возврата `https://<сайт>/api/studio/oauth/meta/callback`.
   В Vercel: `META_APP_ID`, `META_APP_SECRET`. Пока приложение в режиме Development, входить могут только люди
   с ролью в приложении (владелец) — для своих страниц и рекламных аккаунтов этого достаточно.
   Для чужих клиентов: Business Verification + App Review разрешений `pages_manage_posts`,
   `instagram_content_publish`, `ads_management`, `business_management`.
4. **YouTube / Google Ads** — тот же Google OAuth-клиент. В Google Cloud → Clients добавить адрес возврата
   `https://<сайт>/api/studio/oauth/google/callback`, в Data Access добавить области `youtube.upload` и
   `youtube.force-ssl` и `yt-analytics.readonly`, включить YouTube Data API v3 и YouTube Analytics API. Области YouTube «чувствительные»: без проверки Google
   показывает экран «приложение не проверено» (владельцу можно продолжить). Google Ads — когда будет рекламный
   аккаунт и доступ к API (`GOOGLE_ADS_ENABLED=true`).
5. **TikTok** — приложение на developers.tiktok.com: Login Kit (Web) + Content Posting API (Direct Post),
   адрес возврата `https://<сайт>/api/studio/oauth/tiktok/callback`, для фото — подтвердить префикс адреса
   `https://<сайт>/api/studio/file/`. В Vercel: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`. После аудита TikTok —
   `TIKTOK_AUDITED=true` (тогда посты публичные).
6. **TikTok ads** — приложение разработчика в TikTok API for Business, адрес возврата
   `https://<сайт>/api/studio/oauth/tiktok_ads/callback`. В Vercel: `TIKTOK_ADS_APP_ID`, `TIKTOK_ADS_SECRET`.

Без ключей площадки кнопка подключения показывает «Not set up on the server yet», остальное работает.

## Проверено / не проверено

- Проверено локально в браузере: загрузка картинок и видео в Storage, медиатека, формы публикации и рекламы,
  фоновая очередь (настоящий запрос к Meta с ненастоящим токеном → понятная ошибка, аккаунт помечен «вход истёк»),
  подписанные ссылки на файлы (в том числе Range для видео).
- Модульные тесты (23) на запросы к каждой площадке с подменённым ответом.
- **С настоящими аккаунтами площадок не проверено** — ни одного приложения (Meta, TikTok) ещё нет.
  Места, где ответ площадки может отличаться: ID мест TikTok (GeoNames), формат расписания TikTok (UTC),
  поля Demand Gen в выбранной версии Google Ads API.

## Пошаговые инструкции для клиентов

- `/app/studio/accounts/meta` — создать с нуля аккаунт Facebook, бизнес-портфолио, страницу, бизнес-Instagram (и привязать
  к странице), рекламный аккаунт, затем подключить. Открывается сама, если вход в Facebook не дал ни одной страницы.
- `/app/studio/accounts/tiktok` — аккаунт TikTok, бизнес-аккаунт, Ads Manager, подключение публикаций и рекламы.
- `/app/studio/accounts/youtube` — создать личный или бизнес-канал YouTube.

## Медиатека и Коннекторы (с 2026-12-15)

- Меню компании: «Медиатека» (`/app/studio`) и «Коннекторы» (`/app/connections`). Вкладок «Публикация», «Реклама»,
  «YouTube», «Аккаунты» больше нет.
- Разместить файл: `/app/studio/place?media=<id>` (пост и/или реклама на несколько аккаунтов сразу).
- Каналы подключаются в Коннекторах (раздел `#channels`); Meta Ads и Google Ads сразу становятся и источниками данных.
- Пути: инструкции `/app/connections/channels/{meta,tiktok,youtube}`, управление YouTube `/app/connections/channels/youtube/manage`.

