import { isConfigured } from "@/lib/supabase/config";
import { SetupNotice } from "@/app/setup-notice";
import { sendLink, signInPassword } from "./actions";

const MESSAGES: Record<string, string> = {
  sent: "Check your email for the sign-in link. Open it once, in this same browser.",
  wait: "A sign-in link was sent a moment ago. Check your email, or wait a minute before asking again.",
  hourly: "No email was sent: the free email service has reached its limit for this hour. Sign in with your password, or try the link again in an hour.",
  denied: "That email is not set up as a host.",
  failed: "The sign-in link could not be sent. Try again in a minute.",
  expired: "That sign-in link has expired or was already used. Sign in with your password, or request a new link.",
  badpass: "That email and password did not match.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { m } = await searchParams;
  const message = m ? MESSAGES[m] : undefined;
  return (
    <main className="page center">
      <div className="oval">ea</div>
      <h1 className="caps h1">Host sign-in</h1>
      {message ? (
        <p className="notice narrow" role="status" style={{ width: "100%", textAlign: "left" }}>
          {message}
        </p>
      ) : null}
      <form className="form narrow" action={signInPassword} style={{ width: "100%", textAlign: "left" }}>
        <div className="field">
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" autoComplete="username" required />
        </div>
        <div className="field">
          <label className="label" htmlFor="password">Password</label>
          <input className="input" id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        <button className="btn btn-solid" type="submit">Sign in</button>
      </form>
      <details className="narrow" style={{ width: "100%", textAlign: "left" }}>
        <summary className="label" style={{ cursor: "pointer", padding: "12px 0" }}>No password yet? Email me a sign-in link</summary>
        <form className="form" action={sendLink}>
          <div className="field">
            <label className="label" htmlFor="link-email">Email</label>
            <input className="input" id="link-email" name="email" type="email" autoComplete="email" required />
          </div>
          <button className="btn" type="submit">Email me a sign-in link</button>
          <p className="hint">The free email service sends only a few emails an hour. After signing in, set a password on the Events page so you do not need the link again.</p>
        </form>
      </details>
    </main>
  );
}
