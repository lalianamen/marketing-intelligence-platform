import "server-only";
import type { ServerConfig } from "../config";
import { StudioError } from "./http";
import { buildMetaCampaign, publishFacebookPage, publishInstagram, switchMetaCampaign, type MetaApp } from "./meta";
import { publishTikTok } from "./tiktok";
import { buildTikTokCampaign, switchTikTokCampaign } from "./tiktokAds";
import { buildGoogleCampaign, publishYouTube, switchGoogleCampaign, type GoogleAdsCfg } from "./google";
import { buildSearchCampaign } from "./googleSearch";
import { buildMicrosoftCampaign, switchMicrosoftCampaign } from "./microsoftAds";
import type { MicrosoftAdsCfg } from "./microsoftApi";
import { publishX } from "./x";
import { publishGoogleBusiness } from "./googleBusiness";
import type { CampaignJob, CampaignSwitch, PublishJob, StepResult } from "./types";

// One switchboard: which platform module handles a post, a campaign build, or an on/off switch.

export function metaApp(cfg: ServerConfig): MetaApp {
  if (!cfg.meta.appId || !cfg.meta.appSecret) throw new StudioError("not_configured", "Meta is not set up on this server");
  return { appId: cfg.meta.appId, appSecret: cfg.meta.appSecret, apiVersion: cfg.meta.apiVersion, redirectUri: cfg.meta.redirectUri };
}

export function googleAdsCfg(cfg: ServerConfig): GoogleAdsCfg {
  if (!cfg.google.adsEnabled) throw new StudioError("not_configured", "Google Ads is not switched on for this server yet");
  return { apiVersion: cfg.google.adsApiVersion, developerToken: cfg.google.adsDeveloperToken, loginCustomerId: cfg.google.adsLoginCustomerId };
}

export function microsoftAdsCfg(cfg: ServerConfig): MicrosoftAdsCfg {
  const { clientId, clientSecret, developerToken, redirectUri } = cfg.studio.microsoftAds;
  if (!clientId || !clientSecret || !developerToken) throw new StudioError("not_configured", "Microsoft Ads is not set up on this server");
  return { clientId, clientSecret, developerToken, redirectUri };
}

export function publishStep(cfg: ServerConfig, job: PublishJob): Promise<StepResult> {
  switch (job.account.platform) {
    case "facebook_page":
      return publishFacebookPage(metaApp(cfg), job);
    case "instagram":
      return publishInstagram(metaApp(cfg), job);
    case "tiktok": {
      const t = cfg.studio.tiktok;
      if (!t.clientKey || !t.clientSecret) throw new StudioError("not_configured", "TikTok is not set up on this server");
      return publishTikTok({ clientKey: t.clientKey, clientSecret: t.clientSecret, redirectUri: t.redirectUri, audited: t.audited }, job);
    }
    case "youtube":
      return publishYouTube(job);
    case "google_business":
      return publishGoogleBusiness(job);
    case "x_twitter":
      return publishX(job);
    default:
      throw new StudioError("invalid", "this account is for ads, not for posts");
  }
}

export function campaignStep(cfg: ServerConfig, job: CampaignJob): Promise<StepResult> {
  switch (job.account.platform) {
    case "meta_ads":
      return buildMetaCampaign(metaApp(cfg), job);
    case "tiktok_ads":
      return buildTikTokCampaign(job);
    case "google_ads":
      return job.campaign.search ? buildSearchCampaign(googleAdsCfg(cfg), job) : buildGoogleCampaign(googleAdsCfg(cfg), job);
    case "microsoft_ads":
      return buildMicrosoftCampaign(microsoftAdsCfg(cfg), job);
    default:
      throw new StudioError("invalid", "this account is for posts, not for ads");
  }
}

export function switchCampaign(cfg: ServerConfig, sw: CampaignSwitch): Promise<void> {
  switch (sw.account.platform) {
    case "meta_ads":
      return switchMetaCampaign(metaApp(cfg), sw);
    case "tiktok_ads":
      return switchTikTokCampaign(sw);
    case "google_ads":
      return switchGoogleCampaign(googleAdsCfg(cfg), sw);
    case "microsoft_ads":
      return switchMicrosoftCampaign(microsoftAdsCfg(cfg), sw);
    default:
      throw new StudioError("invalid", "not an ad account");
  }
}
