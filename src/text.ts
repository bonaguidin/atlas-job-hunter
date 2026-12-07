const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " ",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m);
}

/** HTML (possibly entity-escaped, as Greenhouse returns it) to plain text. */
export function htmlToText(html: string): string {
  const decoded = decodeEntities(html);
  return decodeEntities(
    decoded
      .replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

const HOURS_PER_YEAR = 2080;

function toNumber(raw: string, k: string | undefined): number {
  const n = Number(raw.replace(/,/g, ""));
  return k ? n * 1000 : n;
}

/**
 * Finds a USD pay range in free text, annualized. Returns undefined when no
 * range is stated. Hourly ranges are multiplied by 2,080 hours.
 */
export function parsePay(text: string): { min: number; max: number } | undefined {
  const re =
    /\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?([kK])?\s*(?:-|–|—|to)\s*\$?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?([kK])?(?:\s*(?:USD|usd))?\s*(per\s+hour|\/\s?h(?:ou)?r|an hour|hourly)?/;
  const m = re.exec(text);
  if (!m) return undefined;
  let min = toNumber(m[1], m[2] ?? m[4]);
  let max = toNumber(m[3], m[4] ?? m[2]);
  const hourly = Boolean(m[5]) || max < 500;
  if (hourly) {
    min *= HOURS_PER_YEAR;
    max *= HOURS_PER_YEAR;
  }
  if (max < min) [min, max] = [max, min];
  if (max < 10_000 || max > 2_000_000) return undefined; // not a salary
  return { min: Math.round(min), max: Math.round(max) };
}

export function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
