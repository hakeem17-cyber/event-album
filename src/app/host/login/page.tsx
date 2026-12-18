import { isConfigured } from "@/lib/supabase/config";
import { SetupNotice } from "@/app/setup-notice";
import { sendLink } from "./actions";

const MESSAGES: Record<string, string> = {
  sent: "Check your email for the sign-in link.",
  wait: "A sign-in link was sent a moment ago. Check your email, or wait a minute before asking again.",
  denied: "That email is not set up as a host.",
  failed: "The sign-in link could not be sent. Try again in a minute.",
  expired: "That sign-in link has expired. Request a new one.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { m } = await searchParams;
  const message = m ? MESSAGES[m] : undefined;
  return (
    <main className="page center">
      <div className="oval">ea</div>
      <h1 className="caps h1">Host sign-in</h1>
      <form className="form narrow" action={sendLink} style={{ width: "100%", textAlign: "left" }}>
        <div className="field">
          <label className="label" htmlFor="email">
            Email
          </label>
          <input className="input" id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <button className="btn btn-solid" type="submit">
          Email me a sign-in link
        </button>
        {message ? (
          <p className="notice" role="status">
            {message}
          </p>
        ) : null}
      </form>
    </main>
  );
}
