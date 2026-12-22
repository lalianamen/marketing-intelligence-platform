import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Onest } from "next/font/google";
import { cookies } from "next/headers";
import "./globals.css";
import { getLocale } from "@/server/i18n";
import { I18nProvider } from "@/components/I18nProvider";
import { RegisterServiceWorker } from "@/components/InstallApp";

// One typeface for the whole platform, with Cyrillic. Next.js serves it from our own address.
const onest = Onest({ subsets: ["latin", "cyrillic"], display: "swap", variable: "--font-onest" });

export const metadata: Metadata = {
  title: "Marketing Intelligence",
  description: "Marketing analytics for business owners and agencies.",
  // Only the start pages and legal pages are for search engines; they switch this on themselves.
  robots: { index: false, follow: false },
  // Installed app (phone home screen / computer): name and icon. The manifest is src/app/manifest.ts.
  applicationName: "Marketing Intelligence",
  appleWebApp: { capable: true, title: "Marketing", statusBarStyle: "default" },
  // Listed here in full: once "icons" is set, Next.js no longer adds src/app/icon.svg by itself.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#14205c",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Appearance chosen in Account settings (cookie, so the page is drawn in the right theme at once).
  const theme = (await cookies()).get("theme")?.value;
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${onest.variable} ${theme === "dark" ? "dark" : theme === "system" ? "theme-system" : ""}`}>
      <body className="min-h-screen font-sans antialiased">
        <I18nProvider locale={locale}>{children}</I18nProvider>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
