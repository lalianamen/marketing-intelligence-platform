import { redirect } from "next/navigation";

// Channels moved to Media library → Connectors; old links keep working.
export default async function OldChannelPage({ params, searchParams }: { params: Promise<{ rest: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { rest } = await params;
  const sp = await searchParams;
  const path = rest.filter((p) => /^[a-z]+$/.test(p)).join("/");
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") qs.set(k, v);
  const q = qs.toString();
  redirect(`/app/studio/channels${path ? `/${path}` : ""}${q ? `?${q}` : ""}`);
}
