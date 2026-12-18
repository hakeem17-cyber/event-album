import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { isConfigured } from "@/lib/supabase/config";
import { siteUrl } from "@/lib/site";
import { themeVars } from "@/lib/themes";
import { SetupNotice } from "@/app/setup-notice";
import { Screen, type ScreenEvent } from "./screen";

export const metadata = { title: "Main screen" };

export default async function ScreenPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { slug } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from("event_public")
    .select("slug, title, monogram, starts_at, duration_hours, timezone, theme, wish_limit, gallery_seconds, wishes_seconds, status")
    .eq("slug", slug)
    .maybeSingle();
  if (!data) notFound();
  const event = data as ScreenEvent & { theme: string; status: string };

  if (event.status !== "live") {
    return (
      <main className="page center" style={themeVars(event.theme)}>
        <h1 className="caps h1">{event.title}</h1>
        <p className="notice">This event is a draft. Press Go live on its host page to open the main screen.</p>
      </main>
    );
  }

  const qr = await QRCode.toString(`${await siteUrl()}/e/${event.slug}`, {
    type: "svg",
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#0F1F1C", light: "#F1F0EB" },
  });
  return (
    <div style={themeVars(event.theme)}>
      <Screen event={event} qr={qr} />
    </div>
  );
}
