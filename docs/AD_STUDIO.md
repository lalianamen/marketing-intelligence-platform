# Ad Studio (рекламная студия)

Вкладка компании **Ad Studio**: медиатека (картинки и видео), публикация на страницы (сразу или по расписанию)
и платная реклама с бюджетом в день и датами. Код: `src/server/studio/`, `src/app/app/studio/`,
миграция `20261213000005_ad_studio.sql`.

## Что умеет

| Площадка | Публикация | Реклама | Ограничения площадки |
|---|---|---|---|
| Facebook Page | фото, несколько фото одним постом, видео | — | — |
| Instagram (Business / Creator) | фото (любой формат: платформа сама делает JPEG нужной формы), Reels, карусель до 10 | — | до 100 постов в сутки; аккаунт привязан к странице Facebook |
| TikTok | видео, фото-посты | — | пока TikTok не одобрил приложение (аудит) — посты видны только автору; фото только с подтверждённого адреса |
| YouTube | видео (публичное) | — | около 100 загрузок в день по умолчанию |
| X (Twitter) | до 4 фото, GIF до 15 МБ, видео до 20 минут | — | 280 знаков (ссылка = 23); X берёт с платформы 1,5¢ за пост, 20¢ за пост со ссылкой |
| Google Business Profile | фото (галерея и/или пост с кнопкой), видео до 30 с и 75 МБ (только галерея) | — | API только после одобрения Google (`docs/CONNECTORS.md`); проверка файла Google до 1–2 дней |
| Meta ads (Facebook + Instagram) | — | сайт, регистрации и покупки (пиксель), звонки, сообщения, заявки прямо в Facebook и Instagram, охват, просмотры, реакции | для своих рекламных аккаунтов работает сразу; для чужих — App Review |
| TikTok ads | — | сайт, охват (видео) | TikTok-аккаунт должен быть привязан к рекламному (Assets → Identities) |
| Google Ads | — | Demand Gen (YouTube, Gmail, Discover), цели «сайт» и «регистрации и покупки», от $5 в день: видео с YouTube или картинка + квадратный логотип | обычные «Video» кампании через API создать нельзя (правило Google); нужен рекламный аккаунт и доступ к API |

Кампания всегда создаётся **выключенной**. Включает человек кнопкой Switch on (с подтверждением).
Платит рекламодатель площадке напрямую, платформа денег не касается. У Meta и TikTok даты окончания стоят на
самой площадке; у Google кампания создаётся без дат, и платформа сама выключает её в день окончания.

## Как устроено (коротко)

- Файлы — в Supabase Storage, приватная корзина `studio`. Браузер грузит файл прямо в Storage по одноразовой
  ссылке (большие видео не идут через Vercel). Корзина создаётся миграцией, а если Storage ещё не готов — при первой загрузке.
- Площадки забирают файлы по короткоживущим подписанным ссылкам на адресе самой платформы:
  `/api/studio/file/<токен>/<имя>` (6 часов, HMAC от `TOKEN_ENCRYPTION_KEY`).
- Входы — отдельные от «Data Connections»; у Facebook адрес возврата общий с отчётами (`/api/oauth/meta/callback`,
  он узнаёт вход Медиатеки по state), и вход Медиатеки сам подключает отчёты. Токены зашифрованы (AAD = id строки).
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
   В Facebook Login → Settings добавить адрес возврата `https://<сайт>/api/oauth/meta/callback` (один и для отчётов).
   Разрешения в Use cases: `pages_manage_posts`, `instagram_content_publish` (и для отчётов `read_insights`,
   `instagram_manage_insights`); `ads_management` просится отдельной ссылкой «Разрешить и запуск рекламы».
   Приложение нужно **опубликовать** (Publish): пока оно Unpublished, посты через API видят только люди с ролью в нём.
   В Vercel: `META_APP_ID`, `META_APP_SECRET`. Пока приложение в режиме Development, входить могут только люди
   с ролью в приложении (владелец) — для своих страниц и рекламных аккаунтов этого достаточно.
   Для чужих клиентов: Business Verification + App Review разрешений `pages_manage_posts`,
   `instagram_content_publish`, `ads_management`, `business_management`.
4. **YouTube / Google Ads** — тот же Google OAuth-клиент. В Google Cloud → Clients добавить адрес возврата
   `https://<сайт>/api/studio/oauth/google/callback`, в Data Access добавить области `youtube.upload` и
   `youtube.force-ssl` и `yt-analytics.readonly`, включить YouTube Data API v3 и YouTube Analytics API. Области YouTube «чувствительные»: без проверки Google
   показывает экран «приложение не проверено» (владельцу можно продолжить). Google Ads — когда будет рекламный
   аккаунт и доступ к API: «Настройка платформы» → Google Ads → «Включить Google Ads».
5. **TikTok** — приложение на developers.tiktok.com: Login Kit (Web) + Content Posting API (Direct Post),
   адрес возврата `https://<сайт>/api/studio/oauth/tiktok/callback`, для фото — подтвердить префикс адреса
   `https://<сайт>/api/studio/file/`. В Vercel: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`. После аудита TikTok —
   `TIKTOK_AUDITED=true` (тогда посты публичные).
6. **TikTok ads** — приложение разработчика в TikTok API for Business, адрес возврата
   `https://<сайт>/api/studio/oauth/tiktok_ads/callback`. В Vercel: `TIKTOK_ADS_APP_ID`, `TIKTOK_ADS_SECRET`.
7. **X (Twitter)** — приложение на console.x.com, тип Web App, OAuth 2.0, чтение и запись, адрес возврата
   `https://<сайт>/api/studio/oauth/x_twitter/callback`; купить кредиты и поставить лимит на месяц. Ключи — в «Настройке платформы»
   или в Vercel: `X_CLIENT_ID`, `X_CLIENT_SECRET`.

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
- Внутри Медиатеки две вкладки: «Контент» (`/app/studio`) и «Коннекторы» (`/app/studio/channels`, решение владельца
  2026-12-15: каналы для публикаций и рекламы живут в Медиатеке, а не в общих Коннекторах).
- Разместить файл: `/app/studio/place?media=<id>` (пост и/или реклама на несколько аккаунтов сразу).
- Общие «Коннекторы» (`/app/connections`) — только источники данных; Meta Ads и Google Ads, подключённые в Медиатеке,
  появляются там сами.
- Пути: инструкции `/app/studio/channels/{meta,tiktok,youtube}`, управление YouTube `/app/studio/channels/youtube/manage`.
  Старые `/app/connections/channels/*` и `/app/studio/accounts` перенаправляют сюда. Доступ — по вкладке `studio`.

## Настройки рекламы Meta (с 2026-12-27)

- Общие для площадок настройки — `src/lib/studio/targeting.ts`; то, что есть только у Meta (интересы, аудитории, пиксель, кнопка,
  предел цены, категория), — `src/lib/studio/adOptions.ts`, колонка `studio_campaigns.options`. Форма: `MetaAdFields.tsx`.
- Право `ads_management` просится отдельно (`/api/oauth/meta/start?...&ads=1`): кнопка на странице файла и в «Facebook и Instagram».
- Пиксели, аудитории, интересы, размер аудитории и цифры рекламы берутся у Meta в момент просмотра (`src/server/studio/metaForm.ts`).

### Заявки прямо в Facebook и Instagram (с 2027-01-01)

- Цель `leads`: форма (Instant Form) создаётся на странице Facebook ключом страницы (`src/server/studio/metaLeads.ts`), её номер хранится
  в `studio_campaigns.state.form_id`. Форму у Meta изменить нельзя, поэтому у каждой рекламы своя.
- Разрешения `leads_retrieval` и `pages_manage_ads` просятся отдельной кнопкой «Разрешить заявки» (`/api/oauth/meta/start?...&ads=1&leads=1`):
  если в приложении Meta их нет, Facebook отказывает всему входу. Сначала добавить их в приложении («Настройка платформы» → Facebook и Instagram).
- Если разрешено, у аккаунта стоит `details.leads = true`. Без этого реклама с такой целью не создаётся.
- Страница о персональных данных для формы своя: `/f/<ключ>/privacy`. Условия Meta для форм владелец принимает сам, один раз на страницу.
- Чужим бизнесам нужны App Review и Business Verification. С настоящим Facebook не проверено.

## Реклама в поиске Bing (с 2026-12-28)

- Раздел `/app/search-ads?on=bing`, аккаунт Медиатеки `microsoft_ads`. План рекламы тот же, что у Google (`studio_campaigns.search`);
  что у Bing не бывает, убирает `forBing()` в `src/lib/studio/searchAds.ts`.
- Повтор рекламы Google: `BingRepeat.tsx` и `repeatInBingAction`. Создание по шагам: `src/server/studio/microsoftAds.ts`.
- Ключи платформы: «Настройка платформы» → Microsoft Ads (Bing) или переменные `MICROSOFT_ADS_*`. Адрес возврата
  `<адрес сайта>/api/studio/oauth/microsoft_ads/callback`.
