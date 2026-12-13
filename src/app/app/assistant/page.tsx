import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listAiKeys } from "@/server/assistant/credentials";
import { PROVIDERS } from "@/lib/assistant/providers";
import { AssistantChat } from "@/components/AssistantChat";
import { Button, Card, Notice } from "@/components/ui";
import { deleteAiKeyAction, saveAiKeyAction } from "./actions";

export const dynamic = "force-dynamic";

// Assistant: ask questions about this company's data in plain words. The AI is the person's
// own (their key, their account, their choice of model); the platform gives it read-only tools.
export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; removed?: string; change?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext();
  const keys = await listAiKeys(getPool(), ctx.userId);
  const claude = PROVIDERS.anthropic;
  const claudeKey = keys.find((k) => k.provider === "anthropic");
  const showSetup = !claudeKey || sp.change === "1";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Assistant — {ctx.company.name}</h1>
          <p className="text-sm text-gray-600">Ask about your data in plain words. Your own AI reads the numbers of all connected sources.</p>
        </div>
        {claudeKey && !showSetup && (
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span data-testid="ai-key-connected">Claude connected (key …{claudeKey.hint})</span>
            <a className="text-brand-700 hover:underline" href="/app/assistant?change=1">Change key</a>
          </div>
        )}
      </div>
      {sp.error && <Notice tone="red">{sp.error}</Notice>}
      {sp.connected && <Notice tone="green">Claude is connected. Ask your first question below.</Notice>}
      {sp.removed && <Notice tone="blue">Your Claude key was removed from the platform.</Notice>}

      {showSetup ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Connect your Claude" className="lg:col-span-2">
            <form action={saveAiKeyAction} className="space-y-4 text-sm" autoComplete="off" data-testid="ai-key-form">
              <input type="hidden" name="provider" value="anthropic" />
              <label className="block">
                <span className="font-medium text-gray-800">Your Claude key</span>
                <input name="key" type="password" required placeholder={claude.keyPlaceholder} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono" />
                <span className="mt-1 block text-xs text-gray-500">
                  Stored encrypted, only for you, never shown again. Questions are billed by Anthropic to your account, usually a few cents each.
                </span>
              </label>
              <div className="flex gap-2">
                <Button>Check and connect</Button>
                {claudeKey && <a href="/app/assistant" className="inline-flex items-center rounded-lg px-3.5 py-2 text-sm text-gray-600 hover:bg-gray-100">Cancel</a>}
              </div>
            </form>
            {claudeKey && (
              <form action={deleteAiKeyAction} className="mt-4 border-t border-gray-100 pt-4">
                <input type="hidden" name="provider" value="anthropic" />
                <Button variant="danger">Remove my Claude key</Button>
              </form>
            )}
          </Card>
          <Card title="How to get the key (2 minutes)">
            <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
              <li>
                Open <a className="font-medium text-brand-700 underline" href={claude.keyUrl} target="_blank" rel="noopener noreferrer">Claude Console → API keys</a> and
                sign in (or sign up) with your email.
              </li>
              <li>If it asks, add a payment method under <strong>Billing</strong>. You pay Anthropic only for what you ask.</li>
              <li>Click <strong>Create key</strong>, name it e.g. <code>marketing-platform</code>, then <strong>Copy</strong>.</li>
              <li>Paste it here and click <strong>Check and connect</strong>.</li>
            </ol>
            <p className="mt-4 text-xs text-gray-500">
              The Claude Console is separate from a Claude.ai Pro or Max subscription: Anthropic does not allow subscription logins inside other apps. ChatGPT, Gemini and other AIs are coming next.
            </p>
          </Card>
        </div>
      ) : (
        <AssistantChat companyId={ctx.company.id} companyName={ctx.company.name} models={claude.models} defaultModel={claude.defaultModel} />
      )}
    </div>
  );
}
