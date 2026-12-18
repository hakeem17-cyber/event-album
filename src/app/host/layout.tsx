// Host pages depend on the signed-in session, so they are never prerendered.
export const dynamic = "force-dynamic";

export default function HostLayout({ children }: { children: React.ReactNode }) {
  return children;
}
