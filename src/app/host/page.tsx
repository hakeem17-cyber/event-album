import Link from "next/link";
import { isConfigured } from "@/lib/supabase/config";
import { requireHost, EVENT_COLUMNS, type EventRow } from "@/lib/host";
import { formatDate } from "@/lib/site";
import { SetupNotice } from "@/app/setup-notice";
import { signOut } from "./login/actions";

export default async function HostHome() {
  if (!isConfigured()) return <SetupNotice />;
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
      </div>
    </main>
  );
}
