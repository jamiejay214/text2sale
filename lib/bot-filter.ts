// Shared bot filter for the cross-site tracker (/t2s.js → /api/track-*).
// Search engines, SEO crawlers, AI crawlers, uptime monitors, link previewers,
// speed testers, scripts and automated browsers are all dropped (link previews
// from chat apps don't send a Mozilla/5.0 browser string, so they are dropped too;
// real people tapping a link inside LinkedIn, X or Facebook still count), so business
// dashboards (e.g. the Palm & Polish admin portal) count real people only.

const BOT_UA = new RegExp(
  [
    "bot", "crawl", "spider", "slurp", "scrap", "preview", "monitor", "uptime",
    "headless", "phantom", "selenium", "webdriver", "puppeteer", "playwright", "lighthouse", "pagespeed",
    "gtmetrix", "pingdom", "statuscake", "site24x7", "datadog", "newrelic",
    "google", "bing", "yahoo", "duckduck", "baidu", "yandex", "sogou", "seznam", "naver", "qwant", "ecosia",
    "ahrefs", "semrush", "moz\\.com", "majestic", "mj12", "dotbot", "screaming frog", "serpstat", "seokicks", "dataforseo",
    "gptbot", "chatgpt", "openai", "claude", "anthropic", "perplexity", "ccbot", "bytespider", "amazonbot",
    "applebot", "petalbot", "diffbot", "cohere", "meta-external", "facebookexternalhit", "facebot",
    "embedly", "quora link",
    "curl", "wget", "python", "httpx", "aiohttp", "axios", "node-fetch", "undici", "go-http", "java/", "okhttp",
    "libwww", "ruby", "php/", "perl", "postman", "insomnia", "httpclient", "scrapy",
    "vercel", "netlify", "cloudflare", "prerender", "screenshot", "validator", "w3c", "archive\\.org", "ia_archiver",
  ].join("|"),
  "i",
);

type Size = { w?: unknown; h?: unknown } | undefined | null;

function tiny(s: Size) {
  if (!s || typeof s !== "object") return true;
  const w = Number(s.w), h = Number(s.h);
  return !(w >= 200 && h >= 200);
}

/** True when a tracker hit should not be counted as a real visitor. */
export function isBotHit(userAgent: string, body?: { screen?: Size; viewport?: Size; webdriver?: unknown; path?: unknown }) {
  const ua = (userAgent || "").trim();
  if (ua.length < 20 || BOT_UA.test(ua)) return true;
  if (!/Mozilla\/5\.0/.test(ua)) return true; // every real browser sends this
  if (body?.webdriver === true) return true;
  if (body && "screen" in body && tiny(body.screen)) return true;
  if (body && "viewport" in body && tiny(body.viewport)) return true;
  if (typeof body?.path === "string" && /^\/(admin|api)(\/|$)/.test(body.path)) return true;
  return false;
}
