import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { companyAllowsConnectors, getAiSettings, listConnectors } from "@/server/assistant/settings";
import { MAX_CONNECTORS, MAX_INSTRUCTIONS_CHARS } from "@/lib/assistant/settings";
import { Badge, Button, Card, Field, Notice } from "@/components/ui";
import { addConnectorAction, deleteConnectorAction, saveAiSettingsAction, setCompanyConnectorsAction, toggleConnectorAction } from "./actions";

export const dynamic = "force-dynamic";

// AI settings: kept on the platform, per person, the same whichever AI they connect.
export default async function AiSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; added?: string; removed?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext();
  const db = getPool();
  const [settings, connectors, allowed] = await Promise.all([getAiSettings(db, ctx.userId), listConnectors(db, ctx.userId), companyAllowsConnectors(db, ctx.company.id)]);
  const canManage = ctx.access === "manage";

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <a href="/app/assistant" className="text-sm text-brand-700 hover:underline">← Back to Assistant</a>
        <h1 className="mt-1 text-2xl font-semibold">AI settings</h1>
        <p className="text-sm text-gray-600">
          Your own settings, kept on this platform and used with whichever AI you connect. Nothing is uploaded to your AI account. Other people in your company have their own.
        </p>
      </div>
      {sp.error && <Notice tone="red">{sp.error}</Notice>}
      {sp.saved && <Notice tone="green">Saved. It applies from your next question.</Notice>}
      {sp.added && <Notice tone="green">Connector “{sp.added}” added.</Notice>}
      {sp.removed && <Notice tone="blue">Connector removed.</Notice>}

      <form action={saveAiSettingsAction} className="space-y-6" data-testid="ai-settings-form">
        <Card title="Extra abilities">
          <div className="space-y-3 text-sm">
            <Toggle name="web_search" checked={settings.webSearch} title="Search the internet" hint="Prices, competitors, news, how-tos. Results come with links." />
            <Toggle name="web_fetch" checked={settings.webFetch} title="Read web pages" hint="Opens a page you mention, for example a competitor's site." />
            <Toggle name="code_execution" checked={settings.codeExecution} title="Run code: calculations, charts and files" hint="Forecasts, heavy math, charts and Excel/CSV files you can download." />
            <p className="text-xs text-gray-500">
              These run at your AI provider and may cost a little extra there. Web search works with Claude and OpenRouter; code, files and connectors need a direct Claude key. If web search does not work with Claude, it may first need to be allowed in your Claude Console.
            </p>
          </div>
        </Card>
        <Card title="My instructions">
          <label className="block text-sm">
            <span className="text-gray-700">What the AI should always keep in mind: your goals, how you like answers, words you use.</span>
            <textarea
              name="instructions"
              defaultValue={settings.instructions}
              maxLength={MAX_INSTRUCTIONS_CHARS}
              rows={6}
              placeholder="For example: I run a home services company. Goal this year: 30% more booked jobs. Keep answers short and always give one next step."
              className="mt-2 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              data-testid="ai-instructions"
            />
          </label>
        </Card>
        <Button>Save settings</Button>
      </form>

      <Card title="My connectors">
        <div className="space-y-4 text-sm">
          <p className="text-gray-700">
            Connect your own tools to the AI: a CRM, Google Drive, a calendar, anything that offers a remote MCP server. Paste its address and, if it needs one, its access token.
          </p>
          {allowed ? (
            <Notice tone="green">{ctx.company.name} allows people&apos;s own connectors. The AI can send this company&apos;s numbers to a connector when you ask it to.</Notice>
          ) : (
            <Notice tone="amber">
              {ctx.company.name} does not allow people&apos;s own connectors yet, so the AI will not use them here.
              {canManage ? " You can allow them below." : " Ask someone who manages the company to allow them."}
            </Notice>
          )}
          {connectors.length > 0 && (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200" data-testid="connector-list">
              {connectors.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-medium">{c.name}</span> {c.enabled ? <Badge tone="green">on</Badge> : <Badge>off</Badge>}
                    <div className="truncate text-xs text-gray-500">{c.url}{c.hasToken ? " · token saved" : ""}</div>
                  </div>
                  <div className="flex gap-2">
                    <form action={toggleConnectorAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="enabled" value={c.enabled ? "0" : "1"} />
                      <Button variant="secondary">{c.enabled ? "Turn off" : "Turn on"}</Button>
                    </form>
                    <form action={deleteConnectorAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <Button variant="danger">Remove</Button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {connectors.length < MAX_CONNECTORS && (
            <form action={addConnectorAction} className="space-y-3 border-t border-gray-100 pt-4" autoComplete="off" data-testid="connector-form">
              <Field label="Name" name="name" required placeholder="my-crm" hint="Short name the AI sees: letters, digits, dashes." />
              <Field label="Address" name="url" required placeholder="https://example.com/mcp" />
              <Field label="Access token" name="token" type="password" hint="Stored encrypted, only for you, never shown again." autoComplete="off" />
              <Button variant="secondary">Add connector</Button>
            </form>
          )}
          <p className="text-xs text-gray-500">Only add connectors you trust: the AI may send them parts of your conversation.</p>
        </div>
      </Card>

      {canManage && (
        <Card title={`Company rule: ${ctx.company.name}`}>
          <form action={setCompanyConnectorsAction} className="space-y-3 text-sm" data-testid="company-connectors-form">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <input type="hidden" name="allowed" value={allowed ? "0" : "1"} />
            <p className="text-gray-700">
              {allowed
                ? "People with access to this company may use their own connectors with its data."
                : "Off: the AI does not use anyone's own connectors with this company's data. Turn it on only if you trust the people with access."}
            </p>
            <Button variant={allowed ? "danger" : "secondary"}>{allowed ? "Stop allowing connectors" : "Allow people's own connectors"}</Button>
          </form>
        </Card>
      )}
    </div>
  );
}

function Toggle({ name, checked, title, hint }: { name: string; checked: boolean; title: string; hint: string }) {
  return (
    <label className="flex items-start gap-3">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1 h-4 w-4" data-testid={`ai-${name}`} />
      <span>
        <span className="font-medium text-gray-900">{title}</span>
        <span className="block text-xs text-gray-500">{hint}</span>
      </span>
    </label>
  );
}
