import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { LOCALE_COOKIE } from "@/lib/i18n";
import { landingLocale, PAGE_LOCALE_HEADER } from "@/lib/landing";

// Refreshes the Supabase session cookie and protects /app routes.
export async function proxy(request: NextRequest) {
  // A start page in its own language (/ru): tell the page, whatever the browser or cookie says.
  const pageLocale = landingLocale(request.nextUrl.pathname);
  if (pageLocale) request.headers.set(PAGE_LOCALE_HEADER, pageLocale);
  else request.headers.delete(PAGE_LOCALE_HEADER);
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items) => {
        for (const { name, value } of items) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of items) response.cookies.set(name, value, options);
      },
    },
  });
  // Checks the signature of the session token right here (and refreshes an expired one), without a
  // call to Supabase Auth on every request. Pages and API routes still verify the user with getUser().
  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  if (!data?.claims && (path.startsWith("/app") || path.startsWith("/api/export") || path.startsWith("/api/oauth"))) {
    return NextResponse.redirect(new URL("/login", process.env.APP_URL ?? request.url));
  }
  // Sign-up after a Russian start page continues in Russian, unless another language was chosen before.
  if (pageLocale && !request.cookies.has(LOCALE_COOKIE)) {
    response.cookies.set(LOCALE_COOKIE, pageLocale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|sample-marketing-data.csv|manifest.webmanifest|sw.js|offline.html|robots.txt|sitemap.xml|icons/|landing/).*)"],
};
