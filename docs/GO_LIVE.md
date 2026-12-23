# Переход в полный рабочий режим (без тестовых ограничений)

Обновлено: 2026-12-06. Для владельца платформы. Цель: всё работает само каждый день,
без «тестовых» режимов, без регистрации компании там, где это не нужно для своих аккаунтов.

## Что уже в рабочем режиме

| Часть | Состояние |
|---|---|
| Платформа (сайт, вход, компании, пользователи и роли) | ✅ рабочая, https://marketing-intelligence-platform-phi.vercel.app |
| Хранилище данных | ✅ настоящий BigQuery (не тестовое) |
| Автоматическая загрузка каждый день | ✅ работает на сервере, сайт открывать не нужно |
| Bing Webmaster Tools | ✅ вход через Bing, без ограничений |
| Microsoft Clarity, Stripe | ✅ по ключам, без ограничений |
| Supabase + Funnel | ✅ выложено; LICENA ещё не подключена (шаг 4) |
| Страницы /privacy и /terms | ✅ выложены (нужны Google для публикации) |

## Шаг 1. Google (GA4, Search Console): убрать режим Testing — ОБЯЗАТЕЛЬНО

Почему: в режиме Testing Google отзывает вход каждые 7 дней (так GA4 и Search Console
остановились 2 декабря). Регистрировать компанию **не нужно**.

1. https://console.cloud.google.com/auth/branding?project=mkt-platform-prod-2 → заполнить:
   - App name: `Marketing Intelligence`
   - User support email: ваш email (выбирается из списка)
   - App home page: `https://marketing-intelligence-platform-phi.vercel.app`
   - Privacy policy: `https://marketing-intelligence-platform-phi.vercel.app/privacy`
   - Terms of service: `https://marketing-intelligence-platform-phi.vercel.app/terms`
   - Authorized domains: `marketing-intelligence-platform-phi.vercel.app`
   - Developer contact: ваш email → **Save**
2. https://console.cloud.google.com/auth/audience?project=mkt-platform-prod-2 → **Publish app** → Confirm.
3. В платформе: Data Connections → **Google Analytics 4 → Reconnect**, затем **Google Search Console → Reconnect**.
   При входе Google может показать «Google hasn't verified this app» → **Advanced → Go to Marketing Intelligence** → разрешить.
4. На следующий день проверить: у обоих коннекторов «Up to date», пропущенные дни догружены.

Что остаётся без проверки Google (verification): предупреждение «приложение не проверено» при входе
и предел 100 пользователей Google за всё время. Для вас и первых клиентов этого достаточно.
Проверку проходить позже, когда пойдут клиенты: нужен свой домен (не vercel.app), подтверждённый в
Search Console, и, для «чувствительных» разрешений, короткое видео, как приложение их использует.

Если Branding не сохраняется из-за домена `vercel.app` → нужен свой домен (например
`app.licena.us`): подключить его в Vercel (Settings → Domains), поменять адреса в Branding и в
OAuth-клиенте Google (Authorized redirect URIs: `https://<домен>/api/oauth/google/callback`),
и в Vercel поменять `APP_URL`.

## Шаг 2. Почта для регистрации пользователей — ПРОВЕРИТЬ

Письма «подтвердите email» отправляет Supabase. Встроенная почта Supabase предназначена для
тестов: очень малый лимит писем в час и только на адреса участников проекта.
Supabase → проект `marketing-intelligence-platform` → Authentication → Emails → **SMTP Settings**:
если там не включён свой SMTP — подключить сервис почты (например Resend, Postmark, SendGrid; у
Resend есть бесплатный тариф) и указать его данные. Иначе новые люди могут не получить письмо.

## Шаг 3. Meta Ads — когда понадобится реклама Facebook/Instagram

Для **своих** рекламных аккаунтов регистрация компании **не нужна**:
1. https://developers.facebook.com/apps → Create App → тип Business → привязать к своему бизнес-портфолио.
2. Добавить продукты **Facebook Login** и **Marketing API**.
3. Facebook Login → Settings → Valid OAuth Redirect URIs:
   `https://marketing-intelligence-platform-phi.vercel.app/api/oauth/meta/callback`
4. App settings → Basic → скопировать App ID и App Secret в «Настройку платформы» (`/app/platform#meta`) → Save and check. Vercel трогать не нужно.
5. Коннекторы → Добавить → Meta → «Подключить через Facebook»: реклама, страница и Instagram одним входом.

Приложение может оставаться в режиме Development: им пользуются люди с ролью в приложении
(вы и добавленные тестировщики). Для **чужих** рекламных аккаунтов (клиенты) Meta требует App Review
(расширенный доступ `ads_read`) и Business Verification (документы компании) — это обойти нельзя.

## Шаг 4. Funnel для LICENA — 2 минуты

Data Connections → + Add connector → **Supabase** → Connect (3 steps):
1. Supabase → проект `licena` → Connect → Session pooler → скопировать строку ([YOUR-PASSWORD] не трогать).
2. Запустить показанный скрипт в SQL Editor проекта `licena`.
3. Check connection → откроется Funnel. (Папка `marketing_intel` в базе LICENA уже создана.)

## Шаг 5. Google Ads — когда будет рекламный аккаунт

Пошагово — на сайте: «Настройка платформы» → Google Ads. Коротко: аккаунт Google Ads (можно без кампании);
в Google Cloud включить Google Ads API и добавить область `adwords`; запросить Explorer access (developer token с
2026-09 не нужен, API Center в Google Ads больше не используется); нажать «Включить Google Ads». Без Vercel и Redeploy.

## Что НЕ является «тестом» и менять не нужно

- Надпись «Phase 1 · early access» — только подпись внизу.
- «Try with sample data» — показывается только при локальной разработке; на рабочем сайте её нет.
- В Vercel по желанию: `SUPPORT_EMAIL` = адрес для связи, он появится на /privacy и /terms.

## Как проверять работу целиком

1. Каждое утро на Dashboard все коннекторы «Up to date», «Data up to» = вчера.
2. Создать вторую тестовую компанию не нужно: проверяйте на LICENA; для проверки ролей пригласите
   свой второй email как Viewer (Account settings → Users and access).
3. Если коннектор красный — пришлите скриншот: причина видна в логах.
