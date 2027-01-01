import { getCompanyContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { YouTubeWaiter } from "@/components/studio/YouTubeWaiter";
import { Card } from "@/components/ui";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const btn = "inline-flex items-center min-h-11 rounded-xl px-4 py-2 text-[15px] font-semibold";

// Create a YouTube channel in another window, then connect it. After a Google sign-in that found no
// channel (?wait=…), the page connects a new personal channel by itself.
export default async function YouTubeCreatePage({ searchParams }: { searchParams: Promise<{ wait?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext("studio");
  const t = await getT();
  const wait = sp.wait && UUID.test(sp.wait) ? sp.wait : null;
  const connect = `/api/studio/oauth/google/start?company=${ctx.company.id}`;

  return (
    <div className="space-y-5">
      <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">← {t("Connectors")}</a>
      <div className="max-w-3xl space-y-5">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{wait ? t("This Google account has no YouTube channel yet") : t("Create a YouTube channel")}</h1>
          <p className="mt-1 text-sm text-gray-600">
            {wait
              ? t("Creating a channel takes about two minutes. YouTube opens in a new window; keep this page open and it connects the new channel by itself.")
              : t("Creating a channel takes about two minutes. YouTube opens in a new window; keep this page open, then press Connect.")}
          </p>
        </div>

        {wait && <YouTubeWaiter waitId={wait} />}

        <div className="grid gap-4 md:grid-cols-2">
          <Card title={t("Personal channel")}>
            <div className="space-y-3 text-sm text-gray-700">
              <p>{t("The quickest way. The channel belongs to your Google account; only you manage it.")}</p>
              <ol className="list-decimal space-y-1 pl-5 text-xs text-gray-600">
                <li>{t("Press the button. YouTube opens in a new window.")}</li>
                <li>{t("Check it is the same Google account (the picture at the top right).")}</li>
                <li>{t("Choose the name and picture, press Create channel.")}</li>
                <li>{wait ? t("Come back here. The channel connects by itself.") : t("Come back here and press Connect YouTube.")}</li>
              </ol>
              <a href="https://www.youtube.com/create_channel" target="_blank" rel="noopener noreferrer" className={`${btn} bg-red-600 text-white hover:bg-red-700`} data-testid="yt-create-personal">
                {t("Create personal channel")} ↗
              </a>
            </div>
          </Card>
          <Card title={t("Business channel")}>
            <div className="space-y-3 text-sm text-gray-700">
              <p>{t("Recommended for a company: the channel carries the business name, and you can add managers later without sharing your password.")}</p>
              <ol className="list-decimal space-y-1 pl-5 text-xs text-gray-600">
                <li>{t("Press the button. YouTube opens your list of channels.")}</li>
                <li>{t("Press Create a channel, type the business name, press Create.")}</li>
                <li>{t("Come back here and press Connect the business channel. Google asks which account to use: choose the business name.")}</li>
              </ol>
              <a href="https://www.youtube.com/channel_switcher" target="_blank" rel="noopener noreferrer" className={`${btn} bg-red-600 text-white hover:bg-red-700`} data-testid="yt-create-business">
                {t("Create business channel")} ↗
              </a>
            </div>
          </Card>
        </div>

        <Card title={t("Done creating?")}>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <a href={connect} className={`${btn} bg-brand-600 text-white hover:bg-brand-700`} data-testid="yt-connect-after">
              {wait ? t("Connect the business channel") : t("Connect YouTube")}
            </a>
            <span className="text-xs text-gray-500">{t("Already have a channel on another Google account? Press this and pick that account in Google's window.")}</span>
          </div>
        </Card>

        <p className="text-xs text-gray-500">{t("Until YouTube reviews this platform, videos published from here stay private; you can make them public in YouTube Studio.")}</p>
        <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">← {t("Back to connectors")}</a>
      </div>
    </div>
  );
}
