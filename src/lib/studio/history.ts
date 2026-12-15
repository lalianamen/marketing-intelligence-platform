import { addDays, localDate } from "@/lib/dates";

/** How far back the ad numbers load when an ad account is connected. */
export const HISTORY_DAYS = 90;

/** The past window loaded first: HISTORY_DAYS full days up to yesterday in the company's time zone. */
export function historyWindow(now: Date, tz: string): { from: string; to: string } {
  const to = addDays(localDate(now, tz), -1);
  return { from: addDays(to, -(HISTORY_DAYS - 1)), to };
}
