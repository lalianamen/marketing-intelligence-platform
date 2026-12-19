import "server-only";

/** Sign-in methods switched on in Supabase Auth (Dashboard → Authentication → Sign In / Providers). */
export type AuthOptions = {
  google: boolean;
  azure: boolean;
  apple: boolean;
  passkeys: boolean;
  /** Google One Tap: the same Web client ID that is set in Supabase's Google provider. */
  oneTapClientId: string | null;
};

const OFF: AuthOptions = { google: false, azure: false, apple: false, passkeys: false, oneTapClientId: null };

/**
 * Reads the public Auth settings, so a button only shows once its provider is switched on
 * in Supabase. Cached for a minute; any failure hides the extra buttons (email login stays).
 */
export async function getAuthOptions(): Promise<AuthOptions> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return OFF;
  try {
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, next: { revalidate: 60 } });
    if (!res.ok) return OFF;
    const s = (await res.json()) as { external?: Record<string, boolean>; passkeys_enabled?: boolean };
    const ext = s.external ?? {};
    const google = ext.google === true;
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() || null;
    return {
      google,
      azure: ext.azure === true,
      apple: ext.apple === true,
      passkeys: s.passkeys_enabled === true,
      oneTapClientId: google && clientId ? clientId : null,
    };
  } catch {
    return OFF;
  }
}
