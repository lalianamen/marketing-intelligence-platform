import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { paymentUrl } from "@/lib/studio/payment";
import { googlePayment } from "@/server/studio/google";
import { metaPayment } from "@/server/studio/meta";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const app = { appId: "1", appSecret: "s", apiVersion: "v25.0", redirectUri: "https://p.example/cb" };
const meta = (...answers: unknown[]) => {
  const f = vi.fn();
  for (const a of answers) f.mockResolvedValueOnce(json(a));
  return { f, run: () => metaPayment(f, app, { external_id: "act_77", token: "t" }) };
};
const google = (...answers: Response[]) => {
  const f = vi.fn();
  for (const a of answers) f.mockResolvedValueOnce(a);
  return googlePayment(f, { apiVersion: "v26" }, { external_id: "1234567890", token: "t" });
};

describe("Meta: can the ad account pay", () => {
  const active = { account_status: 1, currency: "USD", balance: "1200", user_tasks: ["MANAGE", "ADVERTISE"] };

  it("a card is there, or there is none", async () => {
    expect(await meta(active, { id: "act_77", funding_source: "9", funding_source_details: { id: "9", type: 1, display_string: "Visa *1234" } }).run()).toEqual({ state: "ok", method: "Visa *1234" });
    expect(await meta(active, { id: "act_77" }).run()).toEqual({ state: "no_card" });
  });

  it("never says \"no card\" when Meta would hide it from this person", async () => {
    const m = meta({ ...active, user_tasks: ["ADVERTISE"] });
    expect(await m.run()).toEqual({ state: "unknown" });
    expect(m.f).toHaveBeenCalledTimes(1);
    expect(await meta({ account_status: 1 }).run()).toEqual({ state: "unknown" });
  });

  it("unpaid, stopped and under review", async () => {
    expect(await meta({ ...active, account_status: 3, balance: "4550" }).run()).toEqual({ state: "debt", owed: 45.5, currency: "USD" });
    expect(await meta({ ...active, account_status: 9, balance: "4550", currency: "JPY" }).run()).toEqual({ state: "debt", owed: 4550, currency: "JPY" });
    expect(await meta({ ...active, account_status: 2, disable_reason: 3 }).run()).toEqual({ state: "payment_stopped" });
    expect(await meta({ ...active, account_status: 2, disable_reason: 1 }).run()).toEqual({ state: "stopped" });
    expect(await meta({ ...active, account_status: 7 }).run()).toEqual({ state: "review" });
  });
});

describe("Google: can the ad account pay", () => {
  const customer = (status: string) => json({ results: [{ customer: { status } }] });

  it("stopped accounts, also when Google refuses to answer about them", async () => {
    expect(await google(customer("SUSPENDED"))).toEqual({ state: "stopped" });
    const refused = json({ error: { code: 403, message: "The caller does not have permission", details: [{ errors: [{ errorCode: { authorizationError: "CUSTOMER_NOT_ENABLED" } }] }] } }, 403);
    expect(await google(refused)).toEqual({ state: "stopped" });
  });

  it("a payment setup does not prove a working card, so it stays unknown", async () => {
    expect(await google(customer("ENABLED"), json({ results: [{ billingSetup: { status: "APPROVED" } }] }))).toEqual({ state: "unknown" });
    expect(await google(customer("ENABLED"), json({ results: [{ billingSetup: { status: "CANCELLED" } }] }))).toEqual({ state: "not_set" });
    expect(await google(customer("ENABLED"), json({}))).toEqual({ state: "not_set" });
  });

  it("other errors are not taken for a payment problem", async () => {
    await expect(google(json({ error: { message: "denied" } }, 403))).rejects.toThrow("denied");
  });
});

it("links lead to the platform's own payment page", () => {
  expect(paymentUrl("meta_ads", "act_77")).toBe("https://business.facebook.com/billing_hub/payment_settings?asset_id=77&payment_account_id=77");
  expect(paymentUrl("meta_ads", "x&y")).toBe("https://business.facebook.com/billing_hub/payment_settings");
  expect(paymentUrl("google_ads", "1234567890")).toBe("https://ads.google.com/aw/billing/settings");
});
