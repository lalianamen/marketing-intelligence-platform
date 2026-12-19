# Вход в один клик: что включить (Google, passkey, Microsoft, Apple)

Код уже выложен так, что каждая кнопка на /login и /signup появляется **сама**, как только её способ
включён в Supabase (платформа читает настройки Supabase раз в минуту). Пока ничего не включено — видна
только старая форма «почта + пароль».

Адреса ниже — для рабочего сайта `https://marketing-intelligence-platform-phi.vercel.app`
и базы Supabase `xqtwjwcasqhwbmwupxfx`. Если появится свой домен — поменять в тех же местах.

## 0. Один раз: адреса возврата в Supabase

https://supabase.com/dashboard/project/xqtwjwcasqhwbmwupxfx/auth/url-configuration

- **Site URL:** `https://marketing-intelligence-platform-phi.vercel.app`
- **Redirect URLs:** должен быть `https://marketing-intelligence-platform-phi.vercel.app/**`

## 1. Google (кнопка «Продолжить с Google» + окошко One Tap) — 5 минут

1. Google Cloud, проект `mkt-platform-prod-2` → Google Auth Platform → **Clients** → **Create client**:
   https://console.cloud.google.com/auth/clients/create?project=mkt-platform-prod-2
   - Application type: **Web application**, имя: `Platform login`
   - Authorized JavaScript origins: `https://marketing-intelligence-platform-phi.vercel.app`
   - Authorized redirect URIs: `https://xqtwjwcasqhwbmwupxfx.supabase.co/auth/v1/callback`
   - Create → скопировать **Client ID** и **Client secret**.
   Отдельный клиент — чтобы вход не зависел от клиента, через который подключаются GA4/Search Console.
   Вход просит только имя, почту и фото (обычные области), поэтому проверка Google (verification) не нужна.
2. Supabase → Authentication → Sign In / Providers → **Google**:
   https://supabase.com/dashboard/project/xqtwjwcasqhwbmwupxfx/auth/providers
   - Enable → вставить Client ID и Client secret → Save. «Skip nonce check» не включать.
3. One Tap (окошко «Продолжить как …» в углу): Vercel → проект → Settings → Environment Variables:
   `NEXT_PUBLIC_GOOGLE_CLIENT_ID` = тот же Client ID (это не секрет) → Redeploy.

Аккаунт с той же почтой, что уже есть на платформе, Supabase связывает сам: человек попадает в свой же аккаунт.

## 2. Passkey (вход по Face ID / отпечатку / Windows Hello) — 1 минута

https://supabase.com/dashboard/project/xqtwjwcasqhwbmwupxfx/auth/passkeys

- Enable Passkey authentication
- Relying Party Display Name: `Marketing Intelligence`
- Relying Party ID: `marketing-intelligence-platform-phi.vercel.app`
- Relying Party Origins: `https://marketing-intelligence-platform-phi.vercel.app`

Как пользоваться: войти как обычно → Account settings → «Ключи доступа» → «Добавить ключ доступа».
Дальше на странице входа: кнопка «Войти по ключу доступа» или ключ сам предлагается в поле Email.
Важно: при переезде на свой домен (смена Relying Party ID) старые ключи перестанут работать — их нужно
будет добавить заново (вход по почте и Google при этом работает).

## 3. Microsoft (по желанию) — 10 минут

1. https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade
   - Name: `Marketing Intelligence`
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**
   - Redirect URI: Web → `https://xqtwjwcasqhwbmwupxfx.supabase.co/auth/v1/callback`
2. В приложении: Certificates & secrets → New client secret → скопировать **Value**.
   Overview → скопировать **Application (client) ID**.
3. Supabase → Providers → **Azure** → Enable → Client ID + Secret, Azure Tenant URL оставить пустым → Save.

## 4. Apple (позже)

Нужна платная программа Apple Developer ($99 в год). Когда будет: Services ID + ключ «Sign in with Apple»,
затем Supabase → Providers → Apple. Кнопка появится сама.
