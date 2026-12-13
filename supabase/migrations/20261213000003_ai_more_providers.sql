-- Assistant: more AI providers with the person's own key, used in the same window.
-- Direct: Claude (Anthropic), ChatGPT (OpenAI), Gemini (Google).
-- Aggregators (one key, many AIs): OpenRouter, Vercel AI Gateway.
alter table public.user_ai_credentials drop constraint if exists user_ai_credentials_provider_check;
alter table public.user_ai_credentials
  add constraint user_ai_credentials_provider_check check (provider in ('anthropic', 'openai', 'gemini', 'openrouter', 'vercel'));
