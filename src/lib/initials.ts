// The couple's initials for an event's home screen icon.

/** The host's monogram when set; otherwise made from the event title, e.g. "Sofian & Nadiah" gives "S&N". */
export function initialsFor(monogram: string | null | undefined, title: string): string {
  const typed = (monogram ?? "").trim();
  if (typed) return typed.toUpperCase();
  const first = (s: string) => (s.match(/[\p{L}\p{N}]/u)?.[0] ?? "").toUpperCase();
  const pair = title.split(/\s*(?:&|\+|\band\b|\bdan\b|\bloves\b)\s*/i).filter((s) => first(s));
  if (pair.length >= 2) return `${first(pair[0])}&${first(pair[1])}`;
  const words = title.split(/\s+/).filter((s) => first(s));
  return words.slice(0, 2).map(first).join("") || "EA";
}
