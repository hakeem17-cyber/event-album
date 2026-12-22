import { iconEvent } from "@/lib/event-icon";
import { DEFAULT_THEME, THEMES, isTheme } from "@/lib/themes";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const event = await iconEvent(slug);
  if (!event) return new Response("Not found", { status: 404 });
  const theme = THEMES[isTheme(event.theme) ? event.theme : DEFAULT_THEME];
  const manifest = {
    name: event.title,
    short_name: event.title,
    start_url: `/e/${slug}`,
    // Opens in the browser, so a returning guest keeps the same uploads and allowance.
    display: "browser",
    background_color: theme.bg,
    theme_color: theme.bg,
    icons: ["192", "512"].map((size) => ({ src: `/e/${slug}/app-icon/${size}`, sizes: `${size}x${size}`, type: "image/png" })),
  };
  return new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/manifest+json" } });
}
