import { redirect } from "next/navigation";

// Publishing and ads now start from a file in the Media library ("Place").
export default async function OldStudioPage({ searchParams }: { searchParams: Promise<{ media?: string }> }) {
  const sp = await searchParams;
  redirect(sp.media && /^[0-9a-f-]{36}$/i.test(sp.media) ? `/app/studio/place?media=${sp.media}` : "/app/studio");
}
