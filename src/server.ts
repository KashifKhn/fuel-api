import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import { api } from "./api/routes";
import { rateLimiter } from "./api/rateLimiter";
import { initSchema, getLastScrapeRun, getLatestPrices, logApiRequest } from "./db/schema";
import { renderTerminalPage } from "./web/terminal";

const app = new Hono();

// Canonical public origin, used for robots/sitemap/canonical metadata.
const SITE_URL = (process.env.PUBLIC_URL ?? "https://fuel.kashifkhan.dev").replace(/\/$/, "");

// Rate limit: 30 requests burst, refilling at 1/sec (≈60/min sustained).
// Generous enough for normal use/dev poking, tight enough to blunt scraping-of-the-scraper.
app.use("/api/*", rateLimiter({ capacity: 30, refillPerSecond: 1 }));
app.route("/api", api);

// Log page views the same way /api/* logs requests, so admin stats cover both.
app.use("/", async (c, next) => {
  await next();
  logApiRequest(c.req.method, c.req.path, c.res.status).catch(() => {});
});

// Single page: current prices + last-updated + API docs, per the brief.
app.get("/", async (c) => {
  const [rows, lastRun] = await Promise.all([getLatestPrices(), getLastScrapeRun()]);

  // Content negotiation: CLI tools (curl/wget/...) get a text-mode page, while
  // browsers, search engines and social unfurlers keep getting the HTML page
  // (so Open Graph previews and SEO still work).
  const format = c.req.query("format");
  const ua = c.req.header("user-agent") ?? "";
  const accept = c.req.header("accept") ?? "";
  const isTerminal = /curl\/|wget\/|httpie\/|python-requests\/|go-http-client\/|libwww-perl\/|powershell\//i.test(ua);
  const wantsText =
    format === "text" || (format !== "html" && isTerminal && !accept.includes("text/html"));

  if (wantsText) {
    c.header("Content-Type", "text/plain; charset=utf-8");
    c.header("Vary", "Accept, User-Agent");
    c.header("Cache-Control", "public, max-age=60");
    return c.body(renderTerminalPage(rows, lastRun, SITE_URL, c.req.query("color") !== "0"));
  }

  let template = await readFile(new URL("./web/index.html", import.meta.url), "utf-8");

  const lastIso = lastRun ? new Date(lastRun.ran_at as string).toISOString() : new Date().toISOString();

  const html = template
    .replace("__PRICES_JSON__", JSON.stringify(rows))
    .replaceAll("__LAST_SCRAPE_ISO__", lastIso)
    .replace(
      "__LAST_UPDATED__",
      lastRun
        ? new Date(lastRun.ran_at as string).toLocaleString("en-PK", {
            timeZone: "Asia/Karachi",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          }).replace(/(\d{2}:\d{2})\s*(am|pm)/i, (_, t, ap) => `${t} ${ap.toUpperCase()}`) + " PKT"
        : "not yet run",
    );
  return c.html(html);
});

// SEO / AEO discovery files. JSON API responses are not meant to be indexed,
// but the landing page is; admin endpoints are kept out of crawlers' reach.
// AI crawlers are explicitly allowed because the API is meant to be quoted.
const AI_CRAWLERS = [
  "GPTBot",
  "ChatGPT-User",
  "OAI-SearchBot",
  "ClaudeBot",
  "Claude-Web",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "Amazonbot",
  "Bingbot",
];

app.get("/robots.txt", (c) => {
  const aiRules = AI_CRAWLERS.map(
    (bot) => `User-agent: ${bot}\nAllow: /\nDisallow: /api/admin/\n`,
  ).join("\n");
  c.header("Cache-Control", "public, max-age=3600");
  return c.text(
    `User-agent: *\nAllow: /\nDisallow: /api/admin/\n\n` +
      `${aiRules}\nSitemap: ${SITE_URL}/sitemap.xml\n`,
  );
});

app.get("/sitemap.xml", async (c) => {
  const lastRun = await getLastScrapeRun().catch(() => null);
  const lastmod = new Date((lastRun?.ran_at as string) ?? Date.now()).toISOString().slice(0, 10);
  return c.body(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${SITE_URL}/</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`,
    200,
    { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  );
});

// llms.txt: the emerging convention that gives AI/LLM crawlers a concise,
// machine-readable map of the site and API (`/llms-full.txt` has the full docs).
app.get("/llms.txt", (c) => {
  c.header("Content-Type", "text/markdown; charset=utf-8");
  c.header("Cache-Control", "public, max-age=3600");
  return c.body(`# fuel.kashifkhan.dev

> Free, unofficial JSON API for current and historical fuel prices in Pakistan (petrol, diesel, kerosene, LPG), aggregated from PSO, Shell and PakWheels. No API key required.

## Endpoints
- \`GET ${SITE_URL}/api/prices\` — latest price per source/product/city
- \`GET ${SITE_URL}/api/prices/:source\` — latest from \`pso\`, \`shell\` or \`pakwheels\`
- \`GET ${SITE_URL}/api/history?product=&source=&days=&interval=\` — history (days default 30, max 365; \`interval=day\` for daily points)
- \`GET ${SITE_URL}/api/health\` — last scrape time and failed sources

## Attributes
- Free and open source (MIT). No API key, sign-up or paid tier.
- Rate limit: ~60 requests/minute per IP (30 burst); 429 responses include \`Retry-After\`.
- Prices update about every 6 hours; OGRA sets prices biweekly.
- Independent and unofficial — not affiliated with OGRA, PSO, Shell or PakWheels.

## Examples
\`\`\`bash
curl ${SITE_URL}/api/prices
curl "${SITE_URL}/api/history?product=hsd&days=90"
\`\`\`

## Links
- Docs and current prices: ${SITE_URL}/
- Source code: https://github.com/KashifKhn/fuel-api
- Full reference: ${SITE_URL}/llms-full.txt
`);
});

app.get("/llms-full.txt", async (c) => {
  const md = await readFile(new URL("../README.md", import.meta.url), "utf-8");
  return c.body(md, 200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
  });
});

// Social preview image (Open Graph / Twitter cards).
app.get("/og.png", async (c) => {
  const img = await readFile(new URL("./web/og.png", import.meta.url));
  return new Response(img, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
});

// IndexNow key file for instant indexing on Bing/Yandex (https://www.indexnow.org).
const INDEXNOW_KEY = "dc949ff7d8989b99e9604b47422a0135";

app.get(`/${INDEXNOW_KEY}.txt`, (c) => c.text(INDEXNOW_KEY));

const port = Number.parseInt(process.env.PORT ?? "3000", 10);

initSchema()
  .then(() => {
    console.log(`fuel-api listening on :${port}`);
  })
  .catch((err) => {
    console.error("failed to init schema:", err);
    process.exit(1);
  });

export default {
  port,
  // Bind to loopback by default so the app is only reachable through nginx.
  // Set HOST=0.0.0.0 if you need direct access (e.g. a container platform).
  hostname: process.env.HOST ?? "127.0.0.1",
  fetch: app.fetch,
};
