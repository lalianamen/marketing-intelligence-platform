"use client";

import { useState } from "react";
import { MetaAudienceFields, MetaGoalFields } from "./MetaAdFields";
import { GoogleAudienceFields, GoogleGoalFields } from "./GoogleAdFields";
import { GoogleForm, AdHint, AdOutcome, FieldName, GoalExplain } from "./AdHelp";
import { MoneyInput } from "./MoneyInput";
import { moneySign } from "@/lib/format";
import { placementMode } from "@/lib/studio/targeting";
import { vName, type AdDefaults } from "@/lib/studio/placeForm";
import type { CampaignGoal } from "@/lib/studio/platforms";

// One ad account's ad settings in Place: one or more variants (each becomes its own campaign),
// e.g. different districts with different budgets. Fields are prefilled from the account's defaults.

export interface AdVariantsText {
  variant: string;
  addVariant: string;
  remove: string;
  budget: string;
  budgetType: string;
  perDay: string;
  total: string;
  budgetCurrency: string;
  budgetHint: string;
  start: string;
  end: string;
  optional: string;
  radius: string;
  radiusHint: string;
  where: string;
  custom: string;
  places: string;
  placesHint: string;
  goal: string;
  audience: string;
  age: string;
  ageFrom: string;
  ageTo: string;
  ageHint: string;
  gender: string;
  genderAll: string;
  women: string;
  men: string;
  devices: string;
  devicesAll: string;
  devicesMobile: string;
  devicesDesktop: string;
  languages: string;
  languagesHint: string;
  showTime: string;
  allTheTime: string;
  onlyHours: string;
  from: string;
  to: string;
  showTimeHint: string;
  placements: string;
  auto: string;
  choose: string;
  onlyFacebook: string;
  onlyInstagram: string;
  saveDefault: string;
}

export interface AdVariantsLists {
  areas: [string, string][];
  goals: [string, string, string][];
  languages: [string, string][];
  placements: [string, string][];
  weekdays: [number, string][];
}

const input =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const hours = Array.from({ length: 25 }, (_, h) => h);

export function AdVariants({
  account,
  defaults,
  today,
  text: L,
  lists,
  single = false,
  meta = false,
  google = false,
  currency = null,
}: {
  account: string;
  defaults: AdDefaults;
  today: string;
  text: AdVariantsText;
  lists: AdVariantsLists;
  /** Defaults page: one set of settings, no dates, no "+ variant". */
  single?: boolean;
  /** Facebook + Instagram ads: adds the settings only Meta has. */
  meta?: boolean;
  /** Google Ads: the settings Google has, explained for Google. */
  google?: boolean;
  /** The ad account's currency: its sign stands at every amount. */
  currency?: string | null;
}) {
  const [ids, setIds] = useState<number[]>([0]);
  const d = defaults;
  const tg = d.targeting;
  const saved = placementMode(tg.placements);
  const mode = !meta && saved !== "auto" ? "choose" : saved;
  return (
    <GoogleForm value={google}>
    <div className="space-y-3" data-testid={`variants-${account}`}>
      {ids.map((i, n) => {
        const name = (f: string) => vName(account, i, f);
        return (
          <div
            key={i}
            className="group/var space-y-4 rounded-xl border border-gray-200 bg-gray-50/60 p-3"
            data-testid="ad-variant"
          >
            {ids.length > 1 && (
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-800">
                  {L.variant} {n + 1}
                </p>
                <button
                  type="button"
                  onClick={() => setIds(ids.filter((x) => x !== i))}
                  className="text-xs font-medium text-red-700 hover:underline"
                >
                  {L.remove}
                </button>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <FieldName help="budget" meta={meta}>{L.budget}</FieldName>
                <div className="mt-1 flex gap-2">
                  <MoneyInput
                    currency={currency}
                    name={name("budget")}
                    min={1}
                    placeholder="20"
                    defaultValue={d.budget}
                    aria-label={L.budget}
                    className="min-w-[6rem]"
                  />
                  <select
                    name={name("budget_type")}
                    defaultValue={d.budgetType}
                    aria-label={L.budgetType}
                    className="rounded-lg border border-gray-300 px-2 py-2 text-sm"
                  >
                    <option value="daily">{L.perDay}</option>
                    <option value="total">{L.total}</option>
                  </select>
                </div>
                <span className="mt-1 block text-xs text-gray-500">
                  {!moneySign(currency) && `${L.budgetCurrency} `}{L.budgetHint}
                </span>
              </div>
              {!single && (
                <>
                  <div>
                    <FieldName help="dates" htmlFor={name("start")}>{L.start}</FieldName>
                    <input
                      id={name("start")}
                      name={name("start")}
                      type="date"
                      defaultValue={today}
                      min={today}
                      className={input}
                    />
                  </div>
                  <div>
                    <FieldName help="dates" htmlFor={name("end")} note={L.optional}>{L.end}</FieldName>
                    <input
                      id={name("end")}
                      name={name("end")}
                      type="date"
                      min={today}
                      className={input}
                    />
                  </div>
                </>
              )}
              <div>
                <FieldName help="radius" htmlFor={name("radius")}>{L.radius}</FieldName>
                <input
                  id={name("radius")}
                  name={name("radius")}
                  type="number"
                  min={1}
                  max={50}
                  defaultValue={tg.radiusMiles}
                  className={input}
                />
                <span className="mt-1 block text-xs text-gray-500">
                  {L.radiusHint}
                </span>
              </div>
            </div>
            <div className="group/area grid gap-4 lg:grid-cols-2">
              <div>
                <FieldName help="where" htmlFor={name("area")}>{L.where}</FieldName>
                <select
                  id={name("area")}
                  name={name("area")}
                  className={input}
                  defaultValue={tg.area}
                  data-testid="area-select"
                >
                  {lists.areas.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                  <option value="custom">{L.custom}</option>
                </select>
              </div>
              <div
                className="hidden group-has-[option[value=custom]:checked]/area:block"
                data-testid="places-box"
              >
                <FieldName help="where" htmlFor={name("places")}>{L.places}</FieldName>
                <textarea
                  id={name("places")}
                  name={name("places")}
                  rows={3}
                  maxLength={4000}
                  defaultValue={tg.places.map((p) => p.q).join("\n")}
                  placeholder={"Los Angeles, CA\n90028\nNevada"}
                  className={input}
                />
                <span className="mt-1 block text-xs text-gray-500">
                  {L.placesHint}
                </span>
              </div>
            </div>
            <fieldset>
              <legend><FieldName help="goal">{L.goal}</FieldName></legend>
              <div className="mt-1 space-y-2">
                {lists.goals.map(([g, label, hint]) => (
                  <label
                    key={g}
                    className="group/goal grid cursor-pointer gap-x-5 gap-y-2 rounded-lg bg-white px-3 py-3 text-sm ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
                    data-testid="goal"
                  >
                    <span className="flex items-start gap-2">
                      <input
                        type="radio"
                        name={name("goal")}
                        value={g}
                        defaultChecked={g === d.goal}
                        aria-label={label}
                        aria-describedby={name(`goal.${g}`)}
                        className="mt-1"
                      />
                      <span>
                        <span className="font-medium">{label}</span>
                        <span className="block text-xs text-gray-500">{hint}</span>
                      </span>
                    </span>
                    <GoalExplain goal={g as CampaignGoal} id={name(`goal.${g}`)} />
                  </label>
                ))}
              </div>
            </fieldset>
            {meta && <MetaGoalFields currency={currency} account={account} variant={i} options={d.options} />}
            {google && <GoogleGoalFields currency={currency} account={account} variant={i} options={d.options} />}
            {lists.placements.length > 0 && (
              <fieldset className="group/pl">
                <legend><FieldName help="placements">{L.placements}</FieldName></legend>
                <div className="mt-1 flex flex-wrap gap-4 text-sm">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name={name("placement_mode")}
                      value="auto"
                      defaultChecked={mode === "auto"}
                    />{" "}
                    {L.auto}
                  </label>
                  {meta &&
                    ([["facebook", L.onlyFacebook], ["instagram", L.onlyInstagram]] as const).map(([m, label]) => (
                      <label key={m} className="flex items-center gap-1.5">
                        <input type="radio" name={name("placement_mode")} value={m} defaultChecked={mode === m} /> {label}
                      </label>
                    ))}
                  <label className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name={name("placement_mode")}
                      value="choose"
                      defaultChecked={mode === "choose"}
                    />{" "}
                    {L.choose}
                  </label>
                </div>
                <div
                  className="mt-2 hidden text-sm flex-wrap gap-x-4 gap-y-1 group-has-[[value=choose]:checked]/pl:flex"
                  data-testid="placements-box"
                >
                  {lists.placements.map(([id, label]) => (
                    <label key={id} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        name={name("placement")}
                        value={id}
                        defaultChecked={(
                          tg.placements as string[]
                        ).includes(id)}
                      />{" "}
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <details
              open={single}
              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
              data-testid="audience-details"
            >
              <summary className="cursor-pointer font-medium text-gray-700">
                {L.audience}
              </summary>
              <div className="mt-3 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <FieldName help="age">{L.age}</FieldName>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        name={name("age_min")}
                        type="number"
                        min={google ? 18 : 13}
                        max={65}
                        defaultValue={tg.ageMin}
                        aria-label={L.ageFrom}
                        className="w-20 rounded-lg border border-gray-300 px-2 py-2 text-sm"
                      />
                      <span>–</span>
                      <input
                        name={name("age_max")}
                        type="number"
                        min={google ? 18 : 13}
                        max={65}
                        defaultValue={tg.ageMax}
                        aria-label={L.ageTo}
                        className="w-20 rounded-lg border border-gray-300 px-2 py-2 text-sm"
                      />
                    </div>
                    <span className="mt-1 block text-xs text-gray-500">
                      {L.ageHint}
                    </span>
                  </div>
                  <fieldset>
                    <legend><FieldName help="gender">{L.gender}</FieldName></legend>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                      {(
                        [
                          ["all", L.genderAll],
                          ["female", L.women],
                          ["male", L.men],
                        ] as const
                      ).map(([g, label]) => (
                        <label key={g} className="flex items-center gap-1">
                          <input
                            type="radio"
                            name={name("gender")}
                            value={g}
                            defaultChecked={tg.gender === g}
                          />{" "}
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div>
                    <FieldName help="devices" htmlFor={name("devices")}>{L.devices}</FieldName>
                    <select
                      id={name("devices")}
                      name={name("devices")}
                      defaultValue={tg.devices}
                      className={input}
                    >
                      <option value="all">{L.devicesAll}</option>
                      <option value="mobile">{L.devicesMobile}</option>
                      <option value="desktop">{L.devicesDesktop}</option>
                    </select>
                  </div>
                </div>
                <fieldset>
                  <legend><FieldName help="languages" note={L.languagesHint}>{L.languages}</FieldName></legend>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {lists.languages.map(([code, label]) => (
                      <label
                        key={code}
                        className="flex items-center gap-1.5 rounded-md px-2 py-1 ring-1 ring-gray-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500"
                      >
                        <input
                          type="checkbox"
                          name={name("language")}
                          value={code}
                          defaultChecked={(tg.languages as string[]).includes(
                            code,
                          )}
                        />{" "}
                        {label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="group/sch">
                  <legend><FieldName help="schedule">{L.showTime}</FieldName></legend>
                  <div className="mt-1 flex flex-wrap gap-4">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={name("schedule_mode")}
                        value="always"
                        defaultChecked={!tg.schedule}
                      />{" "}
                      {L.allTheTime}
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={name("schedule_mode")}
                        value="hours"
                        defaultChecked={!!tg.schedule}
                      />{" "}
                      {L.onlyHours}
                    </label>
                  </div>
                  <div
                    className="mt-2 hidden space-y-2 group-has-[[value=hours]:checked]/sch:block"
                    data-testid="schedule-box"
                  >
                    <div className="flex flex-wrap gap-2">
                      {lists.weekdays.map(([day, label]) => (
                        <label
                          key={day}
                          className="flex items-center gap-1 rounded-md px-2 py-1 ring-1 ring-gray-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500"
                        >
                          <input
                            type="checkbox"
                            name={name("day")}
                            value={day}
                            defaultChecked={
                              tg.schedule
                                ? tg.schedule.days.includes(day)
                                : day >= 1 && day <= 5
                            }
                          />{" "}
                          {label}
                        </label>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      {L.from}
                      <select
                        name={name("from_hour")}
                        defaultValue={tg.schedule?.fromHour ?? 8}
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      >
                        {hours.slice(0, 24).map((h) => (
                          <option
                            key={h}
                            value={h}
                          >{`${String(h).padStart(2, "0")}:00`}</option>
                        ))}
                      </select>
                      {L.to}
                      <select
                        name={name("to_hour")}
                        defaultValue={tg.schedule?.toHour ?? 20}
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      >
                        {hours.slice(1).map((h) => (
                          <option
                            key={h}
                            value={h}
                          >{`${String(h).padStart(2, "0")}:00`}</option>
                        ))}
                      </select>
                    </div>
                    <p className="text-xs text-gray-500">{L.showTimeHint}</p>
                  </div>
                </fieldset>
              </div>
            </details>
            {meta && <MetaAudienceFields account={account} variant={i} options={d.options} open={single} currency={currency ?? null} />}
            {google && <GoogleAudienceFields account={account} variant={i} options={d.options} open={single} />}
            {!single && <AdOutcome account={account} variant={i} meta={meta} currency={currency} />}
            {!single && (
              <label className="flex items-center gap-2 text-xs text-gray-600">
                <input type="checkbox" name={name("save_default")} />{" "}
                {L.saveDefault}
              </label>
            )}
          </div>
        );
      })}
      {!single && (
        <span className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setIds([...ids, Math.max(...ids) + 1])}
          disabled={ids.length >= 10}
          className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50 disabled:opacity-50"
          data-testid="add-variant"
        >
          {L.addVariant}
        </button>
        <AdHint id="variant" />
        </span>
      )}
    </div>
    </GoogleForm>
  );
}
