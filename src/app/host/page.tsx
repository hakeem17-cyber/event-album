import Link from "next/link";
import { isConfigured } from "@/lib/supabase/config";
import { requireHost, EVENT_COLUMNS, type EventRow } from "@/lib/host";
import { formatDate } from "@/lib/site";
import { SetupNotice } from "@/app/setup-notice";
import { setPassword, signOut } from "./login/actions";

const NOTES: Record<string, string> = {
  pwset: "Password saved. Next time, sign in with your email and this password.",
  short: "Use at least 10 characters for the password.",
  mismatch: "The two passwords did not match.",
  pwfailed: "The password could not be saved. Try a different one.",
};

export default async function HostHome({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { m } = await searchParams;
  const { supabase } = await requireHost();
  const { data, error } = await supabase
    .from("events")
    .select(EVENT_COLUMNS)
    .order("event_date", { ascending: false });
  const events = (data ?? []) as EventRow[];

  return (
    <main className="page">
      <header className="bar">
        <div className="bar-left">
          <div className="oval">ea</div>
          <div>
            <div className="label">Host</div>
            <h1 className="caps h1">Events</h1>
          </div>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <Link className="btn btn-solid" href="/host/new">
            New event
          </Link>
          <form action={signOut}>
            <button className="btn" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <div className="wrap">
        {m && NOTES[m] ? <p className="notice" role="status">{NOTES[m]}</p> : null}
        {error ? <p className="notice">The events could not be loaded. Reload to try again.</p> : null}
        {!error && events.length === 0 ? (
          <p className="notice">No events yet. Create the first one with New event.</p>
        ) : null}
        {events.length > 0 ? (
          <ul className="list">
            {events.map((e) => (
              <li key={e.id}>
                <Link href={`/host/${e.slug}`}>
                  <span className="name">{e.title}</span>
                  <span className="label">
                    {formatDate(new Date(e.starts_at), e.timezone)} · {e.theme} · {e.status}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <details>
          <summary className="label" style={{ cursor: "pointer", padding: "12px 0" }}>Sign-in password</summary>
          <form className="form narrow" action={setPassword}>
            <p className="hint">Set a password so you can sign in without waiting for an email. At least 10 characters.</p>
            <div className="field">
              <label className="label" htmlFor="pw-new">New password</label>
              <input className="input" id="pw-new" name="password" type="password" autoComplete="new-password" minLength={10} required />
            </div>
            <div className="field">
              <label className="label" htmlFor="pw-again">Type it again</label>
              <input className="input" id="pw-again" name="again" type="password" autoComplete="new-password" minLength={10} required />
            </div>
            <div><button className="btn" type="submit">Save password</button></div>
          </form>
        </details>
      </div>
    </main>
  );
}
