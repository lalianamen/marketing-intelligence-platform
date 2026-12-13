-- Assistant: three more direct AI companies with the person's own key: DeepSeek, xAI (Grok),
-- Alibaba Cloud (Qwen).
alter table public.user_ai_credentials drop constraint if exists user_ai_credentials_provider_check;
alter table public.user_ai_credentials
  add constraint user_ai_credentials_provider_check
  check (provider in ('anthropic', 'openai', 'gemini', 'deepseek', 'xai', 'qwen', 'openrouter', 'vercel'));
