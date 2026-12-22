import { eventIcon } from "@/lib/event-icon";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; size: string }> }) {
  const { slug, size } = await params;
  if (size !== "192" && size !== "512") return new Response("Not found", { status: 404 });
  return eventIcon(slug, Number(size));
}
