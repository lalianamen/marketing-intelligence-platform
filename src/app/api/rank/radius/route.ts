import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { zipsWithin } from "@/server/rank/tracker";
import { RADIUS_MILES } from "@/lib/rankPlaces";

// How many ZIP codes a radius around a ZIP covers (for the live price on the position settings page).
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const zip = (req.nextUrl.searchParams.get("zip") ?? "").match(/^\d{5}$/)?.[0];
  const miles = Number(req.nextUrl.searchParams.get("miles"));
  if (!zip || !(RADIUS_MILES as readonly number[]).includes(miles)) return NextResponse.json({ found: false, count: 0, total: 0 });
  const r = await zipsWithin(zip, miles);
  return NextResponse.json({ found: Boolean(r.center), label: r.center?.label ?? null, count: r.places.length, total: r.total });
}
