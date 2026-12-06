/**
 * Text-mode landing page for terminal clients (curl, wget, httpie, ...).
 * Browsers never see this: the server only serves it when the caller looks
 * like a CLI tool (or passes ?format=text), so SEO/OG crawlers still get HTML.
 *
 * Colors use the Rosé Pine palette (24-bit ANSI); pass ?color=0 to disable.
 */

export interface TerminalPriceRow {
  source: string;
  product: string;
  price_pkr: number;
  unit: string;
  city?: string | null;
  effective_date?: string | null;
  scraped_at?: string;
}

const DIVIDER = "─".repeat(64);
const COLUMN_GAP = "  ";

// ── Rosé Pine palette ───────────────────────────────────────────────────────
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const fg = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;

const C = {
  muted: fg(110, 106, 134), // #6e6a86
  subtle: fg(144, 140, 170), // #908caa
  text: fg(224, 222, 244), // #e0def4
  love: fg(235, 111, 146), // #eb6f92
  gold: fg(246, 193, 119), // #f6c177
  rose: fg(235, 188, 186), // #ebbcba
  pine: fg(49, 116, 143), // #31748f
  foam: fg(156, 207, 216), // #9ccfd8
  iris: fg(196, 167, 231), // #c4a7e7
  overlay: fg(38, 35, 58), // #26233a
};

function paint(text: string, code: string, on: boolean): string {
  return on ? `${code}${text}${RESET}` : text;
}

function pad(value: string, width: number): string {
  const s = String(value);
  if (s.length > width) return s.slice(0, Math.max(0, width - 1)) + "…";
  return s.padEnd(width);
}

function formatPkt(iso: string | null | undefined): string {
  if (!iso) return "not yet run";
  return (
    new Date(iso)
      .toLocaleString("en-PK", {
        timeZone: "Asia/Karachi",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
      .replace(/(\d{2}:\d{2})\s*(am|pm)/i, (_, t, ap) => `${t} ${ap.toUpperCase()}`) + " PKT"
  );
}

const SOURCE_COLOR: Record<string, string> = {
  pso: C.gold,
  shell: C.foam,
  pakwheels: C.iris,
};

const PRODUCT_ORDER = ["petrol", "hsd", "lsd", "kerosene", "lpg", "octane_plus"];

interface ProductRow {
  source: string;
  product: string;
  price: string;
  unit: string;
  city: string;
}

// One latest price per product. Multiple sources/cities may report the same
// product, so we keep the most recently scraped row (deterministic tie-break)
// and summarize the city coverage instead of listing every city.
const SOURCE_ORDER = (source: string) =>
  source === "pso" ? 0 : source === "shell" ? 1 : source === "pakwheels" ? 2 : 9;

function latestPerProduct(rows: TerminalPriceRow[]): ProductRow[] {
  const groups = new Map<string, { best: TerminalPriceRow; cities: Set<string> }>();

  for (const row of rows) {
    let group = groups.get(row.product);
    if (!group) {
      group = { best: row, cities: new Set() };
      groups.set(row.product, group);
    }
    if (row.city) group.cities.add(row.city);

    const rowTime = new Date(row.scraped_at ?? 0).getTime();
    const bestTime = new Date(group.best.scraped_at ?? 0).getTime();
    // Newest scrape wins; on a tie, prefer pso > shell > pakwheels for stability.
    const better =
      rowTime > bestTime || (rowTime === bestTime && SOURCE_ORDER(row.source) < SOURCE_ORDER(group.best.source));
    if (better) group.best = row;
  }

  return [...groups.values()]
    .map(({ best, cities }) => ({
      source: best.source,
      product: best.product,
      price: Number(best.price_pkr).toFixed(2),
      unit: best.unit,
      city: cities.size === 0 ? "—" : cities.size === 1 ? [...cities][0] : `${cities.size} cities`,
    }))
    .sort((a, b) => {
      const ai = PRODUCT_ORDER.indexOf(a.product);
      const bi = PRODUCT_ORDER.indexOf(b.product);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi) || a.product.localeCompare(b.product);
    });
}

export function renderTerminalPage(
  rows: TerminalPriceRow[],
  lastRun: { ran_at?: string } | null,
  siteUrl: string,
  color = true,
): string {
  const tableRows = latestPerProduct(rows);
  const p = (text: string, code: string) => paint(text, code, color);

  const banner = [
    "  ███████╗██╗   ██╗███████╗██╗",
    "  ██╔════╝██║   ██║██╔════╝██║",
    "  █████╗  ██║   ██║█████╗  ██║",
    "  ██╔══╝  ██║   ██║██╔══╝  ██║",
    "  ██║     ╚██████╔╝███████╗███████╗",
    "  ╚═╝      ╚═════╝ ╚══════╝╚══════╝",
  ];
  const bannerColors = [C.iris, C.iris, C.rose, C.rose, C.gold, C.rose];
  const bannerText = banner.map((line, i) => p(line, bannerColors[i])).join("\n");

  const headerCells = [
    p(pad("PRODUCT", 15), BOLD + C.subtle),
    p(pad("SOURCE", 10), BOLD + C.subtle),
    p(pad("CITY", 12), BOLD + C.subtle),
    p(pad("PRICE", 10), BOLD + C.subtle),
    p(pad("UNIT", 6), BOLD + C.subtle),
  ].join(COLUMN_GAP);

  const body = tableRows
    .map((r) =>
      [
        p(pad(r.product, 15), C.text),
        p(pad(r.source, 10), BOLD + (SOURCE_COLOR[r.source] ?? C.text)),
        p(pad(r.city, 12), C.muted),
        p(pad(r.price, 10), BOLD + C.gold),
        p(pad(r.unit, 6), C.muted),
      ].join(COLUMN_GAP),
    )
    .join("\n");

  const divider = p(DIVIDER, C.overlay);
  const dividerShort = p(DIVIDER.slice(0, 56), C.overlay);
  const heading = (text: string) => p(text, BOLD + C.rose);
  const method = (text: string) => p(text, BOLD + C.foam);
  const command = (text: string) => p(text, C.gold);

  return `
${bannerText}
  ${p("Pakistan Fuel Price API", BOLD + C.text)} ${p("· free · no API key", C.muted)}
  ${p(siteUrl, C.foam)}

${divider}

  ${heading("Latest prices")} ${p(`· updated ${formatPkt(lastRun?.ran_at ?? null)}`, C.muted)}
  ${p(`One latest price for each of ${tableRows.length} product${tableRows.length === 1 ? "" : "s"}`, C.subtle)}

  ${headerCells}
  ${dividerShort}
${body}

${divider}

  ${heading("API")}

  ${method("GET")}  ${p("/api/prices", C.text)}
       ${p("Latest price for every source/product/city.", C.muted)}

  ${method("GET")}  ${p("/api/prices/:source", C.text)}
       ${p("Latest prices from one source: pso | shell | pakwheels.", C.muted)}

  ${method("GET")}  ${p("/api/history?product=&source=&days=", C.text)}
       ${p("Historical snapshots. days defaults to 30, max 365.", C.muted)}

  ${method("GET")}  ${p("/api/health", C.text)}
       ${p("Scraper status: last run and any failed sources.", C.muted)}

  ${heading("Examples")}

  ${p("$", C.pine)} ${command(`curl ${siteUrl}/api/prices`)}
  ${p("$", C.pine)} ${command(`curl "${siteUrl}/api/history?product=hsd&days=90"`)}

${divider}

  ${p("Free and open source (MIT) · no API key · ~60 req/min per IP", C.subtle)}
  ${p("Source:", C.muted)} ${p("https://github.com/KashifKhn/fuel-api", C.foam)}
  ${p("Browser version:", C.muted)} ${p(`${siteUrl}/?format=html`, C.foam)}
  ${p("Plain text:", C.muted)} ${p(`${siteUrl}/?format=text&color=0`, C.foam)}

`;
}
