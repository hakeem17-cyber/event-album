import Link from "next/link";
import { isConfigured } from "@/lib/supabase/config";
import { requireHost } from "@/lib/host";
import { SetupNotice } from "@/app/setup-notice";
import { NewEventForm } from "./form";

export default async function NewEventPage() {
  if (!isConfigured()) return <SetupNotice />;
  await requireHost();
  return (
    <main className="page">
      <header className="bar">
        <div className="bar-left">
          <div className="oval">ea</div>
          <div>
            <div className="label">Host</div>
            <h1 className="caps h1">New event</h1>
          </div>
        </div>
        <Link className="btn" href="/host">
          All events
        </Link>
      </header>
      <div className="wrap">
        <NewEventForm />
      </div>
    </main>
  );
}
