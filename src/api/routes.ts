import { Hono } from "hono";
import { cors } from "hono/cors";
import { getLatestPrices, getLastScrapeRun, getHistory, logApiRequest, getApiStats } from "../db/schema";
import { runAllScrapers } from "../scrapers";
import { saveScrapeResults, recordScrapeRun } from "../db/schema";
import type { Source } from "../scrapers/types";

export const api = new Hono();

// Public read API — allow any origin, since this is meant to be used from
// other people's frontends/apps.
api.use("/*", cors());

// Admin-only usage stats — no IP/user-agent stored, just method+path+status+when.
// Fire-and-forget so a slow/failed write never adds latency to the real response.
api.use("/*", async (c, next) => {
  await next();
  logApiRequest(c.req.method, c.req.path, c.res.status).catch(() => {});
});

const VALID_SOURCES: Source[] = ["pso", "shell", "pakwheels"];

function rowsToPrices(rows: any[]) {
  return rows.map((r) => ({
    source: r.source,
    product: r.product,
    price_pkr: r.price_pkr,
    unit: r.unit,
    city: r.city || null,
    effective_date: r.effective_date,
    scraped_at: r.scraped_at,
  }));
}

api.get("/", (c) =>
  c.json({
    name: "Pakistan Fuel Price API",
    description: "Free, unofficial fuel prices for Pakistan from PSO, Shell and PakWheels.",
    docs: "https://fuel.kashifkhan.dev/",
    llms: "https://fuel.kashifkhan.dev/llms.txt",
    endpoints: {
      latest: "/api/prices",
      bySource: "/api/prices/{pso|shell|pakwheels}",
      history: "/api/history?product=&source=&days=",
      health: "/api/health",
    },
    auth: "none",
    rateLimit: "~60 requests/min per IP",
    license: "MIT",
  }),
);

api.get("/health", async (c) => {
  const lastRun = await getLastScrapeRun();
  return c.json({
    status: "ok",
    last_scrape: lastRun
      ? {
          ran_at: lastRun.ran_at,
          ok_sources: JSON.parse(lastRun.ok_sources as string),
          failed_sources: JSON.parse(lastRun.failed_sources as string),
        }
      : null,
  });
});

api.get("/prices", async (c) => {
  const rows = await getLatestPrices();
  return c.json({ count: rows.length, prices: rowsToPrices(rows) });
});

api.get("/prices/:source", async (c) => {
  const source = c.req.param("source") as Source;
  if (!VALID_SOURCES.includes(source)) {
    return c.json({ error: "invalid_source", valid_sources: VALID_SOURCES }, 400);
  }
  const rows = await getLatestPrices({ source });
  return c.json({ count: rows.length, prices: rowsToPrices(rows) });
});

api.get("/history", async (c) => {
  const product = c.req.query("product");
  const source = c.req.query("source") as Source | undefined;
  const days = Math.min(Number.parseInt(c.req.query("days") ?? "30", 10) || 30, 365);
  const interval = c.req.query("interval") === "day" ? "day" : "raw";

  if (source && !VALID_SOURCES.includes(source)) {
    return c.json({ error: "invalid_source", valid_sources: VALID_SOURCES }, 400);
  }

  const rows = await getHistory({ product, source, days, interval });
  return c.json({ count: rows.length, days, interval, prices: rowsToPrices(rows) });
});

// Manual refresh, protected by a shared secret. Not rate-limited the same way
// (it's not the public surface) but does need auth so randoms can't force
// extra load onto PSO/Shell/PakWheels on demand.
api.post("/admin/refresh", async (c) => {
  const secret = c.req.header("x-admin-secret");
  if (!secret || secret !== process.env.ADMIN_SECRET) {
    return c.json({ error: "unauthorized" }, 401);
  }

  const summary = await runAllScrapers();
  await saveScrapeResults(summary.prices);
  await recordScrapeRun(summary.ok, summary.failed.map((f) => f.source));

  return c.json({
    ran_at: summary.ranAt,
    ok: summary.ok,
    failed: summary.failed,
    prices_saved: summary.prices.length,
  });
});

// Admin-only traffic stats (web page + API). Not linked from anywhere public.
api.get("/admin/stats", async (c) => {
  const secret = c.req.header("x-admin-secret");
  if (!secret || secret !== process.env.ADMIN_SECRET) {
    return c.json({ error: "unauthorized" }, 401);
  }
  return c.json(await getApiStats());
});
