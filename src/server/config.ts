// Server-side configuration. Never import this from client components.
// All values come from environment variables; nothing secret is hardcoded.

export type WarehouseMode = "local" | "bigquery";

export interface ServerConfig {
  appUrl: string;
  /** Store apps saved on Platform setup (products pack). Absent until saved there. */
  commerce?: {
    ebay?: { appId: string; certId: string; ruName: string };
    etsy?: { keystring: string; secret: string };
    /** Merchant Center ID the platform's Cloud project was registered with (Merchant API). */
    merchantRegistered?: string;
  };
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string | undefined;
  databaseUrl: string;
  warehouseMode: WarehouseMode;
  warehouseLocalUrl: string;
  datasetPrefix: string;
  bigquery: {
    projectId: string | undefined;
    location: string;
    maxBytesBilled: number;
    billingApproved: boolean;
    datasetsPerProject: number;
  };
  tokenEncryptionKey: string | undefined;
  google: {
    clientId: string | undefined;
    clientSecret: string | undefined;
    redirectUri: string;
    adsDeveloperToken: string | undefined;
    /** Show Google Ads as connectable. Off until Google approves API access for real (non-test) accounts. */
    adsEnabled: boolean;
    adsLoginCustomerId: string | undefined;
    adsApiVersion: string;
  };
  /** Bing Webmaster Tools "Sign in with Bing" (OAuth client registered in Bing Webmaster → Settings → API Access). */
  bing: {
    clientId: string | undefined;
    clientSecret: string | undefined;
    redirectUri: string;
  };
  /** Meta Ads "Connect with Facebook" (a Meta app with Facebook Login and the Marketing API). */
  meta: {
    appId: string | undefined;
    appSecret: string | undefined;
    apiVersion: string;
    redirectUri: string;
    /** Facebook Login for Business configuration ID (optional). */
  };
  /** "Connect with Supabase" (an OAuth app registered in Supabase → Organization → OAuth Apps). */
  supabaseOAuth: {
    clientId: string | undefined;
    clientSecret: string | undefined;
    redirectUri: string;
  };
  /** Ad Studio: publishing accounts and ad accounts. Facebook uses the same return address as the reports (`meta.redirectUri`). */
  studio: {
    googleRedirectUri: string;
    /** TikTok Login Kit + Content Posting API (developers.tiktok.com app). */
    tiktok: { clientKey: string | undefined; clientSecret: string | undefined; redirectUri: string; audited: boolean };
    /** TikTok API for Business (ads) app (business-api.tiktok.com). */
    tiktokAds: { appId: string | undefined; secret: string | undefined; redirectUri: string };
    /** X (Twitter) app (console.x.com). */
    x: { clientId: string | undefined; clientSecret: string | undefined; redirectUri: string };
    /** Microsoft Advertising (Bing ads): an Entra ID app and the platform's developer token. */
    microsoftAds: { clientId: string | undefined; clientSecret: string | undefined; developerToken: string | undefined; redirectUri: string };
    /** Largest file a person may put in the library (Supabase also has its own per-file limit). */
    maxUploadMb: number;
  };
  initialBackfillDays: number;
  /** Problem e-mails to company owners (Resend). Without both values no e-mail is sent; the card still shows the problem. */
  email: {
    resendApiKey: string | undefined;
    from: string | undefined;
  };
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Invalid number in ${name}`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const mode = (env.WAREHOUSE_MODE ?? "local") as WarehouseMode;
  if (mode !== "local" && mode !== "bigquery") {
    throw new Error("WAREHOUSE_MODE must be 'local' or 'bigquery'");
  }
  const prefix = (env.DATASET_PREFIX ?? "mip_dev").toLowerCase();
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(prefix)) {
    throw new Error("DATASET_PREFIX must match ^[a-z][a-z0-9_]{0,30}$");
  }
  const appUrl = env.APP_URL ?? "http://127.0.0.1:3000";
  return {
    appUrl,
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321",
    supabaseAnonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    databaseUrl: env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    warehouseMode: mode,
    warehouseLocalUrl:
      env.WAREHOUSE_LOCAL_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/mip_warehouse",
    datasetPrefix: prefix,
    bigquery: {
      projectId: env.BIGQUERY_PROJECT_ID || undefined,
      location: env.BIGQUERY_LOCATION ?? "US",
      maxBytesBilled: int("BIGQUERY_MAX_BYTES_BILLED", 100 * 1024 * 1024),
      billingApproved: env.BIGQUERY_BILLING_APPROVED === "true",
      datasetsPerProject: int("BIGQUERY_DATASETS_PER_PROJECT", 500),
    },
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY || undefined,
    google: {
      clientId: env.GOOGLE_OAUTH_CLIENT_ID || undefined,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET || undefined,
      redirectUri: env.GOOGLE_OAUTH_REDIRECT_URI ?? `${appUrl}/api/oauth/google/callback`,
      adsDeveloperToken: env.GOOGLE_ADS_DEVELOPER_TOKEN || undefined,
      adsEnabled: env.GOOGLE_ADS_ENABLED === "true",
      adsLoginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || undefined,
      adsApiVersion: env.GOOGLE_ADS_API_VERSION ?? "v26",
    },
    bing: {
      clientId: env.BING_OAUTH_CLIENT_ID || undefined,
      clientSecret: env.BING_OAUTH_CLIENT_SECRET || undefined,
      redirectUri: env.BING_OAUTH_REDIRECT_URI ?? `${appUrl}/api/oauth/bing/callback`,
    },
    meta: {
      appId: env.META_APP_ID || undefined,
      appSecret: env.META_APP_SECRET || undefined,
      apiVersion: env.META_API_VERSION || "v27.0",
      redirectUri: env.META_OAUTH_REDIRECT_URI ?? `${appUrl}/api/oauth/meta/callback`,
    },
    supabaseOAuth: {
      clientId: env.SUPABASE_OAUTH_CLIENT_ID || undefined,
      clientSecret: env.SUPABASE_OAUTH_CLIENT_SECRET || undefined,
      redirectUri: env.SUPABASE_OAUTH_REDIRECT_URI ?? `${appUrl}/api/oauth/supabase/callback`,
    },
    studio: {
      googleRedirectUri: env.STUDIO_GOOGLE_REDIRECT_URI ?? `${appUrl}/api/studio/oauth/google/callback`,
      tiktok: {
        clientKey: env.TIKTOK_CLIENT_KEY || undefined,
        clientSecret: env.TIKTOK_CLIENT_SECRET || undefined,
        redirectUri: env.TIKTOK_REDIRECT_URI ?? `${appUrl}/api/studio/oauth/tiktok/callback`,
        audited: env.TIKTOK_AUDITED === "true",
      },
      tiktokAds: {
        appId: env.TIKTOK_ADS_APP_ID || undefined,
        secret: env.TIKTOK_ADS_SECRET || undefined,
        redirectUri: env.TIKTOK_ADS_REDIRECT_URI ?? `${appUrl}/api/studio/oauth/tiktok_ads/callback`,
      },
      x: {
        clientId: env.X_CLIENT_ID || undefined,
        clientSecret: env.X_CLIENT_SECRET || undefined,
        redirectUri: env.X_REDIRECT_URI ?? `${appUrl}/api/studio/oauth/x_twitter/callback`,
      },
      microsoftAds: {
        clientId: env.MICROSOFT_ADS_CLIENT_ID || undefined,
        clientSecret: env.MICROSOFT_ADS_CLIENT_SECRET || undefined,
        developerToken: env.MICROSOFT_ADS_DEVELOPER_TOKEN || undefined,
        redirectUri: env.MICROSOFT_ADS_REDIRECT_URI ?? `${appUrl}/api/studio/oauth/microsoft_ads/callback`,
      },
      maxUploadMb: int("STUDIO_MAX_UPLOAD_MB", 500),
    },
    initialBackfillDays: int("INITIAL_BACKFILL_DAYS", 30),
    email: {
      resendApiKey: env.RESEND_API_KEY || undefined,
      from: env.EMAIL_FROM || undefined,
    },
  };
}

/** Whether Google OAuth for GA4 / Google Ads is configured by an administrator. */
export function googleOAuthConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.google.clientId && cfg.google.clientSecret && cfg.tokenEncryptionKey);
}

/** Whether "Sign in with Bing" is configured (otherwise Bing connects with an API key). */
export function bingOAuthConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.bing.clientId && cfg.bing.clientSecret && cfg.tokenEncryptionKey);
}

/** Whether "Connect with Supabase" is configured (otherwise the database is connected in 3 manual steps). */
export function supabaseOAuthConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.supabaseOAuth.clientId && cfg.supabaseOAuth.clientSecret && cfg.tokenEncryptionKey);
}

/** Whether "Connect with Facebook" (Meta Ads) is configured. */
export function metaOAuthConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.meta.appId && cfg.meta.appSecret && cfg.tokenEncryptionKey);
}

/** Ad Studio library: files live in Supabase Storage, reached with the service key. */
export function studioStorageConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.supabaseServiceRoleKey && cfg.tokenEncryptionKey);
}

/** Which Ad Studio sign-ins the administrator has set up. */
export function studioProviders(cfg: ServerConfig): { meta: boolean; google: boolean; googleBusiness: boolean; googleAds: boolean; tiktok: boolean; tiktokAds: boolean; x: boolean; microsoftAds: boolean } {
  const key = Boolean(cfg.tokenEncryptionKey);
  return {
    meta: key && Boolean(cfg.meta.appId && cfg.meta.appSecret),
    google: key && Boolean(cfg.google.clientId && cfg.google.clientSecret),
    googleBusiness: key && Boolean(cfg.google.clientId && cfg.google.clientSecret),
    googleAds: key && Boolean(cfg.google.clientId && cfg.google.clientSecret && cfg.google.adsEnabled),
    tiktok: key && Boolean(cfg.studio.tiktok.clientKey && cfg.studio.tiktok.clientSecret),
    tiktokAds: key && Boolean(cfg.studio.tiktokAds.appId && cfg.studio.tiktokAds.secret),
    x: key && Boolean(cfg.studio.x.clientId && cfg.studio.x.clientSecret),
    microsoftAds: key && Boolean(cfg.studio.microsoftAds.clientId && cfg.studio.microsoftAds.clientSecret && cfg.studio.microsoftAds.developerToken),
  };
}
