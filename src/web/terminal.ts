/**
 * Text-mode landing page for terminal clients (curl, wget, httpie, ...).
 * Browsers never see this: the server only serves it when the caller looks
 * like a CLI tool (or passes ?format=text), so SEO/OG crawlers still get HTML.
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

interface CollapsedRow {
  source: string;
  product: string;
  price: string;
  unit: string;
  city: string;
}

// Collapse rows that differ only by city (e.g. PSO Octane+ in 20 cities at the
// same price) into one line, so the terminal output stays readable.
function collapse(rows: TerminalPriceRow[]): CollapsedRow[] {
  const groups = new Map<string, { row: TerminalPriceRow; cities: Set<string> }>();

  for (const row of rows) {
    const key = [row.source, row.product, Number(row.price_pkr).toFixed(2), row.unit].join("|");
    let group = groups.get(key);
    if (!group) {
      group = { row, cities: new Set() };
      groups.set(key, group);
    }
    if (row.city) group.cities.add(row.city);
  }

  return [...groups.values()]
    .map(({ row, cities }) => {
      const city =
        cities.size === 0 ? "—" : cities.size === 1 ? [...cities][0] : `${cities.size} cities`;
      return {
        source: row.source,
        product: row.product,
        price: Number(row.price_pkr).toFixed(2),
        unit: row.unit,
        city,
      };
    })
    .sort(
      (a, b) =>
        a.source.localeCompare(b.source) ||
        a.product.localeCompare(b.product) ||
        a.city.localeCompare(b.city),
    );
}

export function renderTerminalPage(
  rows: TerminalPriceRow[],
  lastRun: { ran_at?: string } | null,
  siteUrl: string,
): string {
  const tableRows = collapse(rows);

  const formatRow = (cells: string[]) =>
    [
      pad(cells[0], 9),
      pad(cells[1], 14),
      pad(cells[2], 12),
      pad(cells[3], 10),
      pad(cells[4], 6),
    ].join(COLUMN_GAP);

  const tableHeader = formatRow(["SOURCE", "PRODUCT", "CITY", "PRICE", "UNIT"]);
  const tableBody = tableRows
    .map((r) => formatRow([r.source, r.product, r.city, r.price, r.unit]))
    .join("\n");

  return `
  ███████╗██╗   ██╗███████╗██╗
  ██╔════╝██║   ██║██╔════╝██║
  █████╗  ██║   ██║█████╗  ██║
  ██╔══╝  ██║   ██║██╔══╝  ██║
  ██║     ╚██████╔╝███████╗███████╗
  ╚═╝      ╚═════╝ ╚══════╝╚══════╝
  Pakistan Fuel Price API · free · no API key
  ${siteUrl}

${DIVIDER}

  Latest prices · updated ${formatPkt(lastRun?.ran_at ?? null)}
  ${tableRows.length} product${tableRows.length === 1 ? "" : "s"} across PSO, Shell and PakWheels

  ${tableHeader}
  ${DIVIDER.slice(0, 54)}
${tableBody}

${DIVIDER}

  API

  GET  /api/prices
       Latest price for every source/product/city.

  GET  /api/prices/:source
       Latest prices from one source: pso | shell | pakwheels.

  GET  /api/history?product=&source=&days=
       Historical snapshots. days defaults to 30, max 365.

  GET  /api/health
       Scraper status: last run and any failed sources.

  Examples

  $ curl ${siteUrl}/api/prices
  $ curl "${siteUrl}/api/history?product=hsd&days=90"

${DIVIDER}

  Free and open source (MIT) · no API key · ~60 req/min per IP
  Source: https://github.com/KashifKhn/fuel-api
  Browser version: ${siteUrl}/?format=html
  Force text:      ${siteUrl}/?format=text

`;
}
