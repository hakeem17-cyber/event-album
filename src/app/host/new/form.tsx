"use client";

import { useActionState, useMemo, useState } from "react";
import { THEMES, THEME_NAMES, DEFAULT_THEME, themeVars, type ThemeName } from "@/lib/themes";
import { releaseSchedule } from "@/lib/slots";
import { createEvent, type CreateState } from "./actions";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function initials(value: string): string {
  const words = value.split(/\s*(?:&|\band\b)\s*/i).map((w) => w.trim()).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}+${words[1][0]}`.toUpperCase();
  return (value.trim()[0] ?? "").toUpperCase();
}

export function NewEventForm() {
  const [state, action, pending] = useActionState<CreateState, FormData>(createEvent, {});
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [monogram, setMonogram] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("19:00");
  const [duration, setDuration] = useState(3);
  const [wishLimit, setWishLimit] = useState(30);
  const [theme, setTheme] = useState<ThemeName>(DEFAULT_THEME);

  const schedule = useMemo(() => {
    const startsAt = new Date(`${date || "2000-01-01"}T${time || "00:00"}:00+08:00`);
    if (Number.isNaN(startsAt.getTime()) || duration < 1 || wishLimit < 1) return [];
    return releaseSchedule({ wishLimit, durationHours: duration, startsAt });
  }, [date, time, duration, wishLimit]);
  const clock = new Intl.DateTimeFormat("en-SG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore" });
  const even = schedule.length > 0 && schedule.every((r) => r.batch === schedule[0].batch);

  return (
    <form className="split" action={action} style={{ ...themeVars(theme), background: "var(--bg)", color: "var(--ink)", border: "1px solid var(--ink)", padding: 24 }}>
      <div className="main form">
        <div className="field">
          <label className="label" htmlFor="title">Names</label>
          <input className="input" id="title" name="title" required maxLength={80} placeholder="Aisha & Farid" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="row">
          <div className="field">
            <label className="label" htmlFor="slug">Link name</label>
            <input className="input" id="slug" name="slug" required maxLength={60} value={slug ?? slugify(title)} onChange={(e) => setSlug(e.target.value)} aria-describedby="slug-hint" />
            <span className="hint" id="slug-hint">Guests open /e/{slug ?? (slugify(title) || "link-name")}</span>
          </div>
          <div className="field" style={{ flex: "0 1 140px" }}>
            <label className="label" htmlFor="monogram">Monogram</label>
            <input className="input" id="monogram" name="monogram" maxLength={5} value={monogram ?? initials(title)} onChange={(e) => setMonogram(e.target.value)} />
          </div>
        </div>
        <div className="row">
          <div className="field">
            <label className="label" htmlFor="date">Date</label>
            <input className="input" id="date" name="date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="time">Start time (Singapore)</label>
            <input className="input" id="time" name="time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="duration">Length</label>
            <select className="input" id="duration" name="duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field" style={{ maxWidth: 220 }}>
          <label className="label" htmlFor="wish_limit">Wishes for the event</label>
          <input className="input" id="wish_limit" name="wish_limit" type="number" min={1} max={500} required value={wishLimit} onChange={(e) => setWishLimit(Number(e.target.value))} />
        </div>
        {state.error ? <p className="notice" role="alert">{state.error}</p> : null}
        <div>
          <button className="btn btn-solid" type="submit" disabled={pending}>
            {pending ? "Saving" : "Create event"}
          </button>
        </div>
      </div>

      <div className="side card">
        <fieldset style={{ border: 0, margin: 0 }}>
          <legend className="script" style={{ padding: 0, marginBottom: 10 }}>Colour theme</legend>
          <div className="swatches">
            {THEME_NAMES.map((name) => (
              <label className="swatch" key={name}>
                <input type="radio" name="theme" value={name} checked={theme === name} onChange={() => setTheme(name)} />
                <span>
                  <b className="chip" aria-hidden="true">
                    <i style={{ background: THEMES[name].bg }} />
                    <i style={{ background: THEMES[name].ink }} />
                  </b>
                  {name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <div className="script" style={{ marginBottom: 6 }}>Wish slots</div>
          {schedule.length === 0 ? (
            <p className="hint">Enter a length and a number of wishes.</p>
          ) : (
            <>
              <p style={{ margin: "0 0 8px" }}>
                {even ? `${schedule[0].batch} wishes open each hour.` : "Wishes open in near-equal hourly batches."}
              </p>
              <table className="table">
                <thead>
                  <tr><th className="label">Opens at</th><th className="label">New</th><th className="label">Total open</th></tr>
                </thead>
                <tbody>
                  {schedule.map((r) => (
                    <tr key={r.at.getTime()}>
                      <td>{clock.format(r.at)}</td>
                      <td style={{ textAlign: "left" }}>{r.batch}</td>
                      <td>{r.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </form>
  );
}
