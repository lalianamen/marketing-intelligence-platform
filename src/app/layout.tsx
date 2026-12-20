import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import "./globals.css";
import { getLocale } from "@/server/i18n";
import { I18nProvider } from "@/components/I18nProvider";
import { RegisterServiceWorker } from "@/components/InstallApp";

export const metadata: Metadata = {
  title: "Marketing Intelligence",
  description: "Marketing analytics for business owners and agencies (Phase 1, local development build).",
  robots: { index: false, follow: false },
  // Installed app (phone home screen / computer): name and icon. The manifest is src/app/manifest.ts.
  applicationName: "Marketing Intelligence",
  appleWebApp: { capable: true, title: "Marketing", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#2459bd",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Appearance chosen in Account settings (cookie, so the page is drawn in the right theme at once).
  const theme = (await cookies()).get("theme")?.value;
  const locale = await getLocale();
  return (
    <html lang={locale} className={theme === "dark" ? "dark" : theme === "system" ? "theme-system" : undefined}>
      <body className="min-h-screen font-sans antialiased">
        <I18nProvider locale={locale}>{children}</I18nProvider>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
