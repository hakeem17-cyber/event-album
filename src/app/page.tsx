import Link from "next/link";

export default function Home() {
  return (
    <main className="page center">
      <div className="rule" />
      <h1 className="caps display">Event album</h1>
      <p className="script">by Studiohakim</p>
      <div className="rule" />
      <p className="label">Guests: scan the QR code at your event to join</p>
      <Link className="btn" href="/host">
        Host sign-in
      </Link>
    </main>
  );
}
