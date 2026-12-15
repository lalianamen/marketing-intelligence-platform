import { redirect } from "next/navigation";

// Channels moved to Connectors; old links keep working.
export default async function OldStudioAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  if (sp.error) q.set("channel_error", sp.error);
  if (sp.connected) q.set("channels", sp.connected);
  if (sp.missing) q.set("missing", sp.missing);
  const qs = q.toString();
  redirect(`/app/connections${qs ? `?${qs}` : ""}#channels`);
}
