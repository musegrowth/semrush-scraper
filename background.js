// State management flags
let isSemrushRunning = false;
let isKeywordGapRunning = false;
let stopRequested = false;
let lastRunType = "semrush";

// Semrush-specific state
let semrushQueue = [];
let semrushResults = [];
let semrushActiveTabId = null;
let semrushTotalCount = 0;
let semrushCompletedCount = 0;
let semrushActiveTimeout = null;
let semrushCountriesPerSite = 20;
let semrushTabRotationDue = false;
let semrushTabRotationInProgress = false;
// Tracks which sub-mode the current Semrush run is using ("organic" | "domainoverview")
let currentScrapeMode = "organic";

// Domain Overview specific state (reuses the Semrush queue infrastructure)
let domainOverviewResults = [];
// Domain Overview (metrics-only) state — Worldwide view, no Top Organic Keywords
let domainOverviewFullResults = [];

// True for the overview-page sub-modes ("URL Overview" + "Domain Overview"),
// which both scrape the analytics/overview page once per URL (no country loop).
function isOverviewMode(mode) {
  return mode === "domainoverview" || mode === "domainoverviewfull";
}

const SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL =
  "https://smrs.digitavision.com/analytics/organic/positions/?db=de&q=https%3A%2F%2Fcleanmethod.com%2Fnear-me%2Fmaryland%2Fellicott-city%2F&searchType=url";
const SEMRUSH_DOMAIN_OVERVIEW_BOOTSTRAP_URL =
  "https://smrs.digitavision.com/analytics/overview/?q=https%3A%2F%2Fcleanmethod.com%2Fnear-me%2Fmaryland%2Fellicott-city%2F&searchType=url";

// Keyword Gap specific state
let keywordGapQueue = [];
let keywordGapResults = [];
let keywordGapActiveTabId = null;
let keywordGapTotalCount = 0;
let keywordGapCompletedCount = 0;
let keywordGapActiveTimeout = null;

// Keyword Magic Tool specific state
let keywordMagicQueue = [];
let keywordMagicResults = [];
let keywordMagicActiveTabId = null;
let keywordMagicTotalCount = 0;
let keywordMagicCompletedCount = 0;
let keywordMagicActiveTimeout = null;
let isKeywordMagicRunning = false;

// KW Overview specific state
let kwOverviewQueue = [];
let kwOverviewResults = [];
let kwOverviewActiveTabId = null;
let kwOverviewTotalCount = 0;
let kwOverviewCompletedCount = 0;
let kwOverviewActiveTimeout = null;
let isKwOverviewRunning = false;
// Keywords whose in-page search failed once; retried via direct URL navigation.
let kwOverviewNavRetried = {};
// The keyword in flight. Top-country mode reads several databases for one
// keyword — one page load each — so its rows accumulate here until every
// database has been visited, and only then land in kwOverviewResults.
let kwOverviewPending = null;

// Top Pages specific state
let topPagesQueue = [];
let topPagesResults = [];
let topPagesActiveTabId = null;
let topPagesTotalCount = 0;
let topPagesCompletedCount = 0;
let topPagesActiveTimeout = null;
let isTopPagesRunning = false;
// The domain in flight, kept so a content script that reloads mid-run (the
// in-page search can navigate the tab) can be handed its job again.
let topPagesCurrentItem = null;
let topPagesResumes = 0;
// True once RUN_TOP_PAGES has actually been handed to the page. A content
// script announcing itself BEFORE this is just the normal page load the
// background is already driving — only a hello AFTER it means the document was
// replaced under a running scrape and the job needs handing over again.
let topPagesDispatched = false;

// Just Scrape state. Not a running flag of its own — Just Scrape borrows one of
// the report machineries above and this only records WHICH one, so the popup's
// Download button knows which bucket the run filled. "" while idle.
let justScrapeKind = "";

// Just Scrape on a page with no dedicated scraper (or one whose scraper could
// not read it): generic_content.js reads the page's main table, whatever its
// columns are. Each run is kept as one block { page, url, headers, rows }.
let isGenericRunning = false;
let genericActiveTabId = null;
let genericActiveTimeout = null;
let justScrapeGenericResults = [];
// The Top Pages Just Scrape run in flight, so a failed read can fall back to
// the generic reader on the same tab instead of ending empty.
let justScrapeTopPagesFallback = null;
// How many table pages a Just Scrape run walks: 0 = all of them. Read from the
// popup's setting when the run starts.
let justScrapePageLimit = 0;

// Safety net for a Just Scrape run. Walking pages takes a few seconds each, so
// the net grows with the pages asked for, and "all pages" gets a long one.
function justScrapeTimeoutMs() {
  return justScrapePageLimit > 0
    ? (5 + justScrapePageLimit) * 60 * 1000
    : 4 * 60 * 60 * 1000;
}

// Shared state
let siteStatus = {};
let siteResults = [];
let uiState = {
  urls: [],
  progress: { completed: 0, total: 0, percentage: 0 },
  status: "Idle",
};

// Row number mapping (keyword/url -> row number)
let rowNumberMap = {};

// Legacy aliases for backward compatibility (will use semrush state)
let isRunning = false;
let queue = [];
let results = [];
let activeTabId = null;
let totalCount = 0;
let completedCount = 0;
let activeTimeout = null;

// Broadcast a message to both runtime (popup) AND all tabs (content scripts/HUD)
async function broadcastMessage(msg) {
  // Send to popup/extension pages
  chrome.runtime.sendMessage(msg).catch(() => { });
  // Send to all tabs with the extension's content scripts
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, msg).catch(() => { });
      }
    }
  } catch (e) {
    // Ignore errors (e.g., no tabs available)
  }
}

// Load scraped data from storage on startup
chrome.storage.local.get(
  [
    "scrapedData",
    "domainOverviewData",
    "domainOverviewFullData",
    "keywordGapData",
    "keywordMagicData",
    "kwOverviewData",
    "topPagesData",
    "justScrapeData",
    "siteStatus",
    "uiState",
    "settings",
    "semrushInputs",
    "rowNumberMap",
  ],
  (data) => {
    if (Array.isArray(data.scrapedData)) {
      semrushResults = data.scrapedData;
      results = semrushResults; // legacy
    }
    if (Array.isArray(data.domainOverviewData)) {
      domainOverviewResults = data.domainOverviewData;
      console.log(`[Startup] Loaded ${domainOverviewResults.length} Domain Overview results`);
    }
    if (Array.isArray(data.domainOverviewFullData)) {
      domainOverviewFullResults = data.domainOverviewFullData;
      console.log(`[Startup] Loaded ${domainOverviewFullResults.length} Domain Overview (metrics) results`);
    }
    if (Array.isArray(data.keywordGapData)) {
      keywordGapResults = data.keywordGapData;
      console.log(`[Startup] Loaded ${keywordGapResults.length} Keyword Gap results`);
    }
    if (Array.isArray(data.keywordMagicData)) {
      keywordMagicResults = data.keywordMagicData;
      console.log(`[Startup] Loaded ${keywordMagicResults.length} Keyword Magic results`);
    }
    if (Array.isArray(data.kwOverviewData)) {
      kwOverviewResults = data.kwOverviewData;
      console.log(`[Startup] Loaded ${kwOverviewResults.length} KW Overview results`);
    }
    if (Array.isArray(data.topPagesData)) {
      topPagesResults = data.topPagesData;
      console.log(`[Startup] Loaded ${topPagesResults.length} Top Pages results`);
    }
    if (Array.isArray(data.justScrapeData)) {
      justScrapeGenericResults = data.justScrapeData;
    }
    if (data.siteStatus) {
      siteStatus = data.siteStatus;
    }
    if (data.rowNumberMap) {
      rowNumberMap = data.rowNumberMap;
    }
    if (data.uiState) {
      uiState = data.uiState;
      semrushTotalCount = uiState.progress.total || 0;
      semrushCompletedCount = uiState.progress.completed || 0;
      totalCount = semrushTotalCount; // legacy
      completedCount = semrushCompletedCount; // legacy
    }
    // Seed Semrush inputs into settings.urls for backward compatibility — but only
    // when settings has no URLs yet, and MERGE into the existing settings instead of
    // replacing the whole object. The previous code replaced `settings` with just
    // `{ urls: ... }` on every service-worker startup, wiping every other setting
    // (mode, country/keyword counts, period, toggles, start row…) and clobbering the
    // user's uploaded URL list with the stale bundled list on each reload.
    if (Array.isArray(data.semrushInputs) && data.semrushInputs.length > 0) {
      const existingSettings = data.settings || {};
      const hasUrls =
        Array.isArray(existingSettings.urls) && existingSettings.urls.length > 0;
      if (!hasUrls) {
        console.log(
          `[Startup] Seeding ${data.semrushInputs.length} URLs from semrushInputs`
        );
        chrome.storage.local.set({
          settings: { ...existingSettings, urls: data.semrushInputs },
        });
      }
    }
  }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ============================== CSV DOWNLOADS ==============================
// A timestamp in the user's own timezone. toISOString() is UTC, so on a file
// saved at 10:11 in Dhaka it wrote "04-11" — a time that matches no clock the
// user has looked at. The "T" and the stray milliseconds go with it.
function localStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`
  );
}

// Windows refuses these as a whole path component, whatever the extension.
const RESERVED_WIN_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Chrome does not tell you when it dislikes a filename — it quietly drops the
// one you asked for and derives a name from the URL instead, which for a data:
// URL is just "download.csv". So everything Chrome can object to is removed
// here rather than left for it to find: the characters Windows reserves,
// control codes, and the leading/trailing dots and spaces that make a path
// component invalid.
function cleanNameSegment(text) {
  return String(text)
      .replace(/[\\/:*?"<>|]/g, " ") // reserved on Windows
      .replace(/[\u0000-\u001f\u007f]/g, "") // control characters
      .replace(/\s+/g, " ")
      .replace(/^[\s.]+|[\s.]+$/g, ""); // no leading or trailing dot/space
}

function safeDownloadName(name, fallback = "export") {
  // Split the extension off first so the dot before it survives the trim.
  const raw = String(name || "");
  const dot = raw.lastIndexOf(".");
  let base = cleanNameSegment(dot > 0 ? raw.slice(0, dot) : raw);
  const ext = cleanNameSegment(dot > 0 ? raw.slice(dot + 1) : "csv").replace(
    /[^a-z0-9]/gi,
    ""
  );

  if (!base || RESERVED_WIN_NAMES.test(base)) base = fallback;
  // A path component tops out at 255 characters; leave room for " (12).csv".
  if (base.length > 180) base = base.slice(0, 180).trim();

  return `${base}.${ext || "csv"}`;
}

// A folder path for chrome.downloads: every segment sanitised, the "/" kept.
function safeDownloadPath(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  const file = parts.pop() || "export.csv";
  const dirs = parts
    .map(cleanNameSegment)
    .map((p) => (!p || RESERVED_WIN_NAMES.test(p) ? "folder" : p));
  return [...dirs, safeDownloadName(file)].join("/");
}

// The name Chrome actually wrote. `DownloadItem.filename` is the full path and
// is only final once the item leaves "in_progress", so it is polled briefly.
async function resolveDownloadName(downloadId) {
  if (!downloadId && downloadId !== 0) return "";
  for (let attempt = 0; attempt < 12; attempt++) {
    const [item] = await chrome.downloads.search({ id: downloadId }).catch(() => []);
    if (item?.filename) return item.filename.split(/[\\/]/).pop();
    if (item && item.state === "interrupted") return "";
    await sleep(200);
  }
  return "";
}

// Every export goes through here, so a name Chrome rewrote is reported in the
// log instead of being discovered later in the Downloads folder.
//
// MV3 service workers have no URL.createObjectURL, so the CSV travels as a
// data: URL — that is also why the filename matters: without one Chrome falls
// back to "download.csv".
async function downloadCsv(csvContent, wantedName, label = "CSV") {
  const url = "data:text/csv;charset=utf-8," + encodeURIComponent(csvContent);
  const filename = safeDownloadPath(wantedName);

  let downloadId;
  try {
    downloadId = await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: "uniquify",
    });
  } catch (e) {
    // Chrome rejected the name outright. Retry with a plain ASCII version
    // rather than losing the export.
    const plain = safeDownloadName(
      filename.split("/").pop().replace(/[^\w.\- ]/g, "").replace(/ +/g, "_")
    );
    sendLog(
      `${label}: Chrome refused "${filename}" (${e?.message || e}) — retrying as "${plain}"`
    );
    downloadId = await chrome.downloads.download({
      url,
      filename: plain,
      saveAs: false,
      conflictAction: "uniquify",
    });
  }

  const wanted = filename.split("/").pop();
  const actual = await resolveDownloadName(downloadId);
  if (actual && actual !== wanted) {
    sendLog(`${label} saved as "${actual}" — Chrome renamed it from "${wanted}".`);
  } else {
    sendLog(`${label} saved as: ${actual || filename}`);
  }
  return actual || filename;
}

function extractSemrushDbFromUrl(maybeUrl) {
  if (!maybeUrl) return "";
  try {
    const u = new URL(maybeUrl);
    const db =
      u.searchParams.get("db") ||
      u.searchParams.get("database") ||
      u.searchParams.get("db_code") ||
      "";
    return (db || "").toString().trim().toLowerCase();
  } catch (e) {
    const m = String(maybeUrl).match(/[?&](db|database)=([a-z]{2})\b/i);
    return (m?.[2] || "").toLowerCase();
  }
}

function buildOrganicPositionsUrl(originUrl, site, db) {
  try {
    const origin = new URL(originUrl).origin;
    const u = new URL(`${origin}/analytics/organic/positions/`);
    u.searchParams.set("db", (db || "us").toString().trim().toLowerCase());
    u.searchParams.set("q", site);
    u.searchParams.set("searchType", "url");
    return u.toString();
  } catch (e) {
    // Fallback to the hard-coded host if parsing fails.
    const u = new URL(SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL);
    u.searchParams.set("q", site);
    u.searchParams.set("searchType", "url");
    u.searchParams.set(
      "db",
      (db || u.searchParams.get("db") || "us").toString().trim().toLowerCase()
    );
    return u.toString();
  }
}

// Helper function to wait for tab to fully load after navigation
async function waitForTabLoad(tabId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const startTime = Date.now();

    const checkComplete = async () => {
      if (stopRequested) {
        resolve(false);
        return;
      }
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === 'complete') {
          resolve(true);
          return;
        }
      } catch (e) {
        resolve(false);
        return;
      }

      if (Date.now() - startTime > timeoutMs) {
        sendLog(`[waitForTabLoad] Timeout after ${timeoutMs}ms, proceeding anyway`);
        resolve(true);
        return;
      }

      setTimeout(checkComplete, 500);
    };

    checkComplete();
  });
}

// Helper function to check if content script is ready by pinging it
async function waitForContentScriptReady(tabId, maxRetries = 10) {
  for (let i = 0; i < maxRetries; i++) {
    if (stopRequested) return false;
    try {
      // Try to send a ping message to the content script
      await chrome.tabs.sendMessage(tabId, { type: "PING" });
      sendLog(`[waitForContentScriptReady] Content script ready after ${i + 1} attempts`);
      return true;
    } catch (e) {
      // Content script not ready, wait and retry
      await sleep(500);
    }
  }
  sendLog(`[waitForContentScriptReady] Content script not responding after ${maxRetries} attempts`);
  return false;
}

// Helper function to navigate to a URL and wait for full page load
async function navigateAndWaitForLoad(tabId, targetUrl, expectedUrlPattern, settleMs = 2000) {
  if (stopRequested) throw new Error("Stop requested");
  sendLog(`Navigating to: ${targetUrl}`);

  // Navigate to the target URL
  await chrome.tabs.update(tabId, { url: targetUrl });
  if (stopRequested) throw new Error("Stop requested");

  // Wait for tab to complete loading
  sendLog("Waiting for page to fully load...");
  await waitForTabLoad(tabId, 30000);
  if (stopRequested) throw new Error("Stop requested");

  // Additional wait for dynamic content to render. Callers whose content script
  // waits on a real readiness signal pass a shorter settle — for those this is
  // dead time on every page load.
  await sleep(settleMs);
  if (stopRequested) throw new Error("Stop requested");

  // Check if we're on the correct page
  const tab = await chrome.tabs.get(tabId);
  if (expectedUrlPattern && !tab.url.includes(expectedUrlPattern)) {
    sendLog(`Warning: Expected URL to contain "${expectedUrlPattern}" but got "${tab.url}"`);
  }

  // Try to inject content script if needed and wait for it to be ready
  try {
    await waitForContentScriptReady(tabId, 5);
  } catch (e) {
    sendLog("Content script not responding to ping, will inject on first message");
  }

  sendLog("Page loaded and ready");
  return true;
}

// ========== SESSION HELPERS ==========
// Auto-login was removed: the extension now uses whatever SEMrush session the
// browser already has. If no session exists, the mirror shows its own sign-in
// page and the user signs in manually before pressing Start.

// Function to check if current URL is a login/access page
function isLoginPage(url) {
  return url.includes("member.digitavision.com/login") ||
    url.includes("member.digitavision.com/member") ||
    url.includes("member.digitavision.com/page/semrush2");
}

// Semrush's regional databases. Having the code lets us set the database
// through the page URL (?db=xx), which is deterministic — clicking the in-page
// dropdown depends on Semrush's widget internals and silently leaves the
// previous database selected when it fails.
//
// This has to cover every database Semrush offers, not just the ones in the
// popup's offline fallback list: the popup fills its country dropdown from the
// live Semrush tab, so a user can pick a country that is not in this map, and a
// missing entry used to mean "load with no ?db= at all" — i.e. silently scrape
// the account's default country instead. Kept in step with the same map in
// country_select.js.
const SEMRUSH_DB_NAMES = {
  us: "United States", uk: "United Kingdom", ca: "Canada", ru: "Russia",
  de: "Germany", fr: "France", es: "Spain", it: "Italy", br: "Brazil",
  au: "Australia", ar: "Argentina", be: "Belgium", ch: "Switzerland",
  dk: "Denmark", fi: "Finland", hk: "Hong Kong", ie: "Ireland",
  il: "Israel", mx: "Mexico", nl: "Netherlands", no: "Norway",
  pl: "Poland", se: "Sweden", sg: "Singapore", tr: "Turkey", jp: "Japan",
  in: "India", hu: "Hungary", af: "Afghanistan", al: "Albania",
  dz: "Algeria", ao: "Angola", am: "Armenia", at: "Austria",
  az: "Azerbaijan", bh: "Bahrain", bd: "Bangladesh", by: "Belarus",
  bz: "Belize", bo: "Bolivia", ba: "Bosnia and Herzegovina",
  bw: "Botswana", bg: "Bulgaria", kh: "Cambodia", cm: "Cameroon",
  cl: "Chile", cn: "China", co: "Colombia", cr: "Costa Rica",
  hr: "Croatia", cy: "Cyprus", cz: "Czech Republic", cd: "Congo",
  do: "Dominican Republic", ec: "Ecuador", eg: "Egypt",
  sv: "El Salvador", ee: "Estonia", et: "Ethiopia", ge: "Georgia",
  gh: "Ghana", gr: "Greece", gt: "Guatemala", gy: "Guyana",
  ht: "Haiti", hn: "Honduras", is: "Iceland", id: "Indonesia",
  jm: "Jamaica", jo: "Jordan", kz: "Kazakhstan", ke: "Kenya",
  kw: "Kuwait", lv: "Latvia", lb: "Lebanon", ly: "Libya",
  lt: "Lithuania", lu: "Luxembourg", mg: "Madagascar", my: "Malaysia",
  mt: "Malta", mu: "Mauritius", md: "Moldova", mn: "Mongolia",
  me: "Montenegro", ma: "Morocco", mz: "Mozambique", na: "Namibia",
  np: "Nepal", nz: "New Zealand", ni: "Nicaragua", ng: "Nigeria",
  om: "Oman", pk: "Pakistan", pa: "Panama", py: "Paraguay", pe: "Peru",
  ph: "Philippines", pt: "Portugal", qa: "Qatar", ro: "Romania",
  sa: "Saudi Arabia", sn: "Senegal", rs: "Serbia", sk: "Slovakia",
  si: "Slovenia", za: "South Africa", kr: "South Korea",
  lk: "Sri Lanka", th: "Thailand", bs: "Bahamas", tw: "Taiwan",
  tt: "Trinidad and Tobago", tn: "Tunisia", ua: "Ukraine",
  ae: "United Arab Emirates", uy: "Uruguay", ve: "Venezuela",
  vn: "Vietnam", zm: "Zambia", zw: "Zimbabwe",
};

// The Global Volume breakdown uses ISO codes, which do not always match the
// database code Semrush accepts in ?db=.
const SEMRUSH_DB_CODE_ALIASES = { gb: "uk", en: "uk", su: "ru" };

const SEMRUSH_DB_CODES = {};
for (const [code, name] of Object.entries(SEMRUSH_DB_NAMES)) {
  SEMRUSH_DB_CODES[name.toLowerCase()] = code;
}
// Spellings Semrush's own dropdown or an imported CSV may use instead.
Object.assign(SEMRUSH_DB_CODES, {
  usa: "us", america: "us", "united states of america": "us",
  "great britain": "uk", england: "uk", britain: "uk",
  czechia: "cz", "czech rep.": "cz",
  "türkiye": "tr", turkiye: "tr",
  korea: "kr", "republic of korea": "kr",
  "russian federation": "ru", uae: "ae",
  "viet nam": "vn", "hong kong sar": "hk",
  bosnia: "ba", "bosnia & herzegovina": "ba",
  "trinidad & tobago": "tt", "the bahamas": "bs",
  "democratic republic of the congo": "cd", "congo (drc)": "cd",
});

const SEMRUSH_DB_NAMES_BY_LENGTH = Object.values(SEMRUSH_DB_NAMES).sort(
  (a, b) => b.length - a.length
);

// Accepts a country name ("Brazil") or a code ("br" / "BR" / "GB") and returns
// the ?db= code Semrush expects, or "" when it is not a known database.
function semrushDbCode(nameOrCode) {
  const raw = String(nameOrCode || "").trim().toLowerCase();
  if (!raw) return "";
  if (SEMRUSH_DB_NAMES[raw]) return raw;
  if (SEMRUSH_DB_CODE_ALIASES[raw]) return SEMRUSH_DB_CODE_ALIASES[raw];

  // Strip the "Database:" caption, a leading flag and a trailing "(US)" the way
  // the dropdown labels them.
  const cleaned = raw
    .replace(/^database:?\s*/, "")
    .replace(/^[^a-z]+/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();
  if (SEMRUSH_DB_CODES[cleaned]) return SEMRUSH_DB_CODES[cleaned];
  if (!cleaned || cleaned.length > 64) return "";

  // Semrush draws the flag as an <svg> with a <title>, which textContent glues
  // onto the label — so a country cached from the live dropdown can arrive as
  // "United StatesUnited States" or "USUnited States".
  for (const name of SEMRUSH_DB_NAMES_BY_LENGTH) {
    const n = name.toLowerCase();
    let rest = null;
    if (cleaned.startsWith(n)) rest = cleaned.slice(n.length).trim();
    else if (cleaned.endsWith(n)) rest = cleaned.slice(0, -n.length).trim();
    if (rest === null) continue;

    const restCode = rest
      ? SEMRUSH_DB_NAMES[rest]
        ? rest
        : SEMRUSH_DB_CODE_ALIASES[rest] || SEMRUSH_DB_CODES[rest] || ""
      : "";
    if (!rest || rest === n || restCode === SEMRUSH_DB_CODES[n]) {
      return SEMRUSH_DB_CODES[n];
    }
  }
  return "";
}

function semrushDbName(code) {
  return SEMRUSH_DB_NAMES[semrushDbCode(code)] || "";
}

// Build a Semrush report URL for one keyword in one database.
function buildKeywordToolUrl(originUrl, path, keyword, dbCode) {
  let origin;
  try {
    origin = new URL(originUrl).origin;
  } catch (e) {
    origin = "https://smrs.digitavision.com";
  }
  const u = new URL(`${origin}${path}`);
  u.searchParams.set("q", keyword);
  if (dbCode) u.searchParams.set("db", dbCode);
  return u.toString();
}

// Country options shared by Keyword Magic Tool and KW Overview.
// topCountry wins over a manually picked country, mirroring how Organic's
// "Top page" takes precedence over its exact-country selector.
async function getKwCountryOptions() {
  const { settings } = await chrome.storage.local.get("settings");
  const topCountry = !!settings?.kwTopCountryEnabled;

  const countryCount = Math.max(1, parseInt(settings?.kwCountryCount, 10) || 3);
  const kwPerCountry = Math.max(1, parseInt(settings?.kwPerCountryCount, 10) || 20);

  return {
    topCountry,
    country:
      !topCountry && settings?.kwSpecificCountryEnabled
        ? (settings?.kwSpecificCountryName || "").trim()
        : "",
    // Only top-country mode visits more than one database.
    countryCount: topCountry ? countryCount : 1,
    kwPerCountry,
  };
}

function getSemrushTabResetDelayMs(settings) {
  const sec = settings?.semrushTabResetDelaySec;
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return null;
  return Math.round(sec * 1000);
}

// Original Digitavision SEMrush mirrors (smrs, smrs1, smrs2, smrs4...).
function isDigitavisionSmrsUrl(url) {
  if (!url || typeof url !== "string") return false;
  return /^https:\/\/smrs\d*\.digitavision\.com\//i.test(url);
}

// Alternate access mirrors (e.g. nazsm1.1clkaccess.store) used as a fallback when
// smrs.digitavision.com is unreachable. These are opened/signed in manually by the user.
function isAltMirrorUrl(url) {
  if (!url || typeof url !== "string") return false;
  return /^https:\/\/[^/]*\.1clkaccess\.store\//i.test(url);
}

// Any usable SEMrush mirror tab (Digitavision or alternate).
function isSmrsDigitavisionUrl(url) {
  return isDigitavisionSmrsUrl(url) || isAltMirrorUrl(url);
}

// Rebase a hard-coded mirror URL onto the host of an already-open mirror tab, so
// in-mirror navigation stays on whichever mirror the user is actually logged into
// instead of bouncing to the default smrs.digitavision.com host.
function rebaseUrlToOrigin(fullUrl, originUrl) {
  try {
    const src = new URL(fullUrl);
    const dst = new URL(originUrl);
    src.protocol = dst.protocol;
    src.host = dst.host;
    return src.toString();
  } catch (e) {
    return fullUrl;
  }
}

// Find an already-open SEMrush tab that is NOT a login/member page, so we can
// reuse the live signed-in session.
async function findExistingSemrushTab() {
  try {
    const tabs = await chrome.tabs.query({});
    return (
      tabs.find(
        (t) => isSmrsDigitavisionUrl(t.url) && !isLoginPage(t.url)
      ) || null
    );
  } catch (e) {
    return null;
  }
}

// Put a SEMrush tab on the target report page and return its tab id.
// Reuses an already-open mirror tab (staying on whichever mirror host it uses)
// and only opens a new tab when there is none — or when the caller asks for a
// fresh one (options.forceNew, used by the tab-rotation reset).
async function openSemrushTabAndNavigate(targetUrl, expectedUrlPattern, options = {}) {
  const closeTabId = options.closeTabId ?? null;
  const forceNew = !!options.forceNew;

  if (stopRequested) throw new Error("Stop requested");

  if (!forceNew) {
    const existing = await findExistingSemrushTab();
    if (existing?.id && existing.id !== closeTabId) {
      await chrome.tabs.update(existing.id, { active: true }).catch(() => { });
      await navigateAndWaitForLoad(
        existing.id,
        rebaseUrlToOrigin(targetUrl, existing.url),
        expectedUrlPattern
      );
      if (closeTabId && closeTabId !== existing.id) {
        await chrome.tabs.remove(closeTabId).catch(() => { });
      }
      return existing.id;
    }
  }

  // Keep a rotated tab on the same mirror host the old tab was using.
  let url = targetUrl;
  if (closeTabId) {
    const oldTab = await chrome.tabs.get(closeTabId).catch(() => null);
    if (oldTab?.url) url = rebaseUrlToOrigin(targetUrl, oldTab.url);
  }

  const tab = await chrome.tabs.create({ url, active: true });
  if (stopRequested) throw new Error("Stop requested");

  if (closeTabId && closeTabId !== tab.id) {
    await chrome.tabs.remove(closeTabId).catch(() => { });
  }

  await waitForTabLoad(tab.id, 30000);
  if (stopRequested) throw new Error("Stop requested");
  await sleep(2000);
  await waitForContentScriptReady(tab.id, 5);

  const loaded = await chrome.tabs.get(tab.id).catch(() => null);
  if (loaded && isLoginPage(loaded.url)) {
    sendLog(
      "SEMrush is not signed in. Sign in in the opened tab, then press Start again."
    );
  }

  return tab.id;
}


// ========== SEMRUSH SCRAPING FUNCTIONS ==========
async function startSemrushScraping(startRow = 1, endRow = 0) {
  if (isSemrushRunning) {
    sendLog("Semrush scraping is already running!");
    return;
  }

  lastRunType = "semrush";

  // Auto-adjust startRow: if user enters 0 or 1, adjust to 2 (first data row in CSV)
  if (startRow <= 1) {
    startRow = 2;
  }

  // Auto-adjust endRow: if user enters 1, adjust to 2
  if (endRow === 1) {
    endRow = 2;
  }

  const { settings } = await chrome.storage.local.get("settings");
  const requestedMode = settings?.scrapeMode;
  currentScrapeMode = isOverviewMode(requestedMode) ? requestedMode : "organic";
  const isOverview = isOverviewMode(currentScrapeMode);
  const useTopPage = !isOverview && !!settings?.organicTopPageEnabled;
  semrushCountriesPerSite = isOverview
    ? 1
    : (useTopPage
      ? 1
      : (settings?.organicExactCountryEnabled
        ? 1
        : Math.max(1, parseInt(settings?.organicCountryCount, 10) || 3)));
  // Slice logic:
  // - CSV row 1 = header (not in the array after parsing)
  // - CSV row 2 = array index 0 (first data row)
  // - CSV row 3 = array index 1 (second data row)
  // - CSV row N = array index N - 2
  // So: input row 2 â†’ slice from index 0 â†’ formula: startRow - 2
  semrushQueue = (settings?.urls || [])
    .slice(startRow - 2, endRow > 0 ? endRow - 1 : undefined)
    .map((item, index) => ({
      keyword: item.keyword || item.url || item,
      url: item.url || item.keyword || item,
      city: item.city || "Unknown",
      rowNumber: startRow + index, // CSV row number
    }));

  // Build row number map
  rowNumberMap = {};
  semrushQueue.forEach((item) => {
    const key = item.url || item.keyword;
    rowNumberMap[key] = item.rowNumber;
  });

  // Save row number map to storage
  chrome.storage.local.set({ rowNumberMap });

  semrushTotalCount = semrushQueue.length;
  semrushCompletedCount = 0;
  isSemrushRunning = true;
  stopRequested = false;

  // Update legacy references
  isRunning = true;
  queue = semrushQueue;
  results = semrushResults;
  activeTabId = semrushActiveTabId;
  totalCount = semrushTotalCount;
  completedCount = semrushCompletedCount;

  setStatus("Running Semrush");
  sendProgress();
  chrome.runtime
    .sendMessage({
      type: "SEMRUSH_STATUS_UPDATE",
      status: "Semrush Scraping...",
    })
    .catch(() => { });

  // Reuse an already-open SEMrush tab if one exists; only go through the
  // Digitavision member/login page when there is no live SEMrush session.
  try {
    const bootstrapUrl = (useTopPage || isOverview)
      ? SEMRUSH_DOMAIN_OVERVIEW_BOOTSTRAP_URL
      : SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL;
    const expectedPattern = (useTopPage || isOverview)
      ? "analytics/overview"
      : "analytics/organic/positions";

    const existing = await findExistingSemrushTab();
    if (existing?.id) {
      sendLog(`Reusing open SEMrush tab. (${existing.url})`);
      semrushActiveTabId = existing.id;
      activeTabId = semrushActiveTabId; // legacy
      await chrome.tabs.update(existing.id, { active: true }).catch(() => { });
      // Make sure it is on the right report page for this mode — staying on the
      // mirror host this tab is already using (e.g. the 1clkaccess.store fallback).
      if (!String(existing.url || "").includes(expectedPattern)) {
        await navigateAndWaitForLoad(
          existing.id,
          rebaseUrlToOrigin(bootstrapUrl, existing.url),
          expectedPattern
        );
      }
    } else {
      sendLog("No SEMrush tab open. Opening a new SEMrush tab...");
      semrushActiveTabId = await openSemrushTabAndNavigate(
        bootstrapUrl,
        expectedPattern
      );
      activeTabId = semrushActiveTabId; // legacy
    }
  } catch (e) {
    sendLog(`Failed to prepare SEMrush tab: ${e?.message || String(e)}`);
    isSemrushRunning = false;
    isRunning = false;
    return;
  }

  startNextSemrush();

  // Keep URLs in uiState when starting run
  if (!uiState.urls || uiState.urls.length === 0) {
    uiState.urls = settings?.urls || [];
  }
  uiState.progress = { completed: 0, total: semrushTotalCount, percentage: 0 };
  chrome.storage.local.set({ uiState });
}

function scheduleStartNextSemrush(fallbackDelayMs) {
  (async () => {
    const { settings } = await chrome.storage.local.get("settings");
    const hasTabReset = getSemrushTabResetDelayMs(settings) !== null;
    const ms = hasTabReset ? 0 : fallbackDelayMs;
    setTimeout(() => startNextSemrush(), ms);
  })().catch(() => {
    setTimeout(() => startNextSemrush(), fallbackDelayMs);
  });
}

async function startNextSemrush() {
  sendLog(
    `[startNextSemrush] isSemrushRunning=${isSemrushRunning}, queue.length=${semrushQueue.length}`
  );
  if (!isSemrushRunning || stopRequested) {
    if (stopRequested) {
      sendLog("[startNextSemrush] Stop requested by user.");
    }
    return;
  }
  if (semrushQueue.length === 0) {
    sendLog("[startNextSemrush] Queue empty, finishing run.");
    sendLog("All keywords processed. Preparing CSV...");
    setStatus("Semrush Completed");
    sendProgress();

    if (currentScrapeMode === "domainoverviewfull") {
      if (domainOverviewFullResults.length > 0) {
        sendLog(
          `Domain Overview scraping completed! Collected ${domainOverviewFullResults.length} domains.`
        );
        sendLog("CSV will be downloaded automatically...");
        await exportDomainOverviewFullCSV();
      } else {
        sendLog(
          "No Domain Overview data was collected. Please check your URLs and try again."
        );
      }
    } else if (currentScrapeMode === "domainoverview") {
      if (domainOverviewResults.length > 0) {
        sendLog(
          `URL Overview scraping completed! Collected ${domainOverviewResults.length} domains.`
        );
        sendLog("CSV will be downloaded automatically...");
        await exportDomainOverviewCSV();
      } else {
        sendLog(
          "No URL Overview data was collected. Please check your URLs and try again."
        );
      }
    } else if (semrushResults.length > 0) {
      sendLog(
        `Semrush scraping completed! Found ${semrushResults.length} keyword entries.`
      );
      sendLog("CSV will be downloaded automatically...");
      await exportCSV();
    } else {
      sendLog(
        "No data was collected. Please check your keywords and try again."
      );
    }

    isSemrushRunning = false;
    isRunning = false;
    sendProgress();

    // Reset live status after completion
    setTimeout(() => {
      chrome.runtime
        .sendMessage({
          type: "SEMRUSH_STATUS_UPDATE",
          status: "Ready to start",
        })
        .catch(() => { });
    }, 1000);
    return;
  }

  // Optional: reset/rotate the Semrush working tab between inputs (user-configurable).
  if (semrushTabRotationDue && !semrushTabRotationInProgress) {
    semrushTabRotationDue = false;
    const { settings } = await chrome.storage.local.get("settings");
    const delayMs = getSemrushTabResetDelayMs(settings);

    if (delayMs !== null) {
      semrushTabRotationInProgress = true;
      const oldTabId = semrushActiveTabId;
      sendLog(
        `[Tab Reset] Reopening SEMrush tab in ${(delayMs / 1000).toFixed(0)}s...`
      );

      setTimeout(() => {
        (async () => {
          try {
            if (!isSemrushRunning || stopRequested) return;

            const newTabId = await openSemrushTabAndNavigate(
              SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL,
              "analytics/organic/positions",
              { closeTabId: oldTabId, forceNew: true }
            );
            semrushActiveTabId = newTabId;
            activeTabId = semrushActiveTabId; // legacy
          } catch (e) {
            sendLog(
              `[Tab Reset] Failed to reopen SEMrush tab: ${e?.message || String(e)}`
            );
          } finally {
            semrushTabRotationInProgress = false;
            if (isSemrushRunning && !stopRequested) startNextSemrush();
          }
        })();
      }, delayMs);

      return;
    }
  }

  const nextSiteObj = semrushQueue.shift();
  queue = semrushQueue; // sync legacy
  sendLog(
    `[startNextSemrush] Processing: ${nextSiteObj.url || nextSiteObj.keyword
    } (Keyword: ${nextSiteObj.keyword}) (City: ${nextSiteObj.city})`
  );
  sendProgress(nextSiteObj.keyword, 0, semrushCountriesPerSite);

  // Update status to show Semrush is processing this URL
  const siteKey = nextSiteObj.url || nextSiteObj.keyword;
  siteStatus[siteKey] = {
    status: "running",
    countryCount: 0,
    totalCountries: semrushCountriesPerSite,
    type: "Semrush",
    rowNumber: nextSiteObj.rowNumber || rowNumberMap[siteKey] || 0,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site: siteKey,
    status: "running",
    countryCount: 0,
    totalCountries: semrushCountriesPerSite,
    statusType: "Semrush",
    rowNumber: nextSiteObj.rowNumber || rowNumberMap[siteKey] || 0,
  });

  await triggerScrapeInActiveTab(nextSiteObj);
}


// ========== KEYWORD GAP SCRAPING FUNCTIONS ==========
async function startKeywordGapScraping() {
  if (isKeywordGapRunning) {
    sendLog("Keyword Gap scraping is already running!");
    return;
  }

  lastRunType = "keywordgap";

  const { ourWebsiteUrls, competitorUrls } = await chrome.storage.local.get([
    "ourWebsiteUrls",
    "competitorUrls",
  ]);

  if (!ourWebsiteUrls || ourWebsiteUrls.length === 0) {
    sendLog("Error: No Our Website URLs loaded");
    return;
  }
  if (!competitorUrls || competitorUrls.length === 0) {
    sendLog("Error: No Competitor URLs loaded");
    return;
  }

  // Build queue - each item is a combination of 1 our URL + 4 competitor URLs
  keywordGapQueue = [];
  const competitorsPerBatch = 4;

  for (let i = 0; i < ourWebsiteUrls.length; i++) {
    const ourUrl = ourWebsiteUrls[i];
    // Get 4 competitor URLs for this batch (cycling through if needed)
    const batchCompetitors = [];
    for (let j = 0; j < competitorsPerBatch; j++) {
      const compIndex = (i * competitorsPerBatch + j) % competitorUrls.length;
      batchCompetitors.push(competitorUrls[compIndex]);
    }

    keywordGapQueue.push({
      ourUrl,
      competitors: batchCompetitors,
      rowNumber: i + 1,
    });
  }

  keywordGapTotalCount = keywordGapQueue.length;
  keywordGapCompletedCount = 0;
  isKeywordGapRunning = true;
  stopRequested = false;

  setStatus("Running Keyword Gap");
  sendKeywordGapProgress();
  chrome.runtime
    .sendMessage({
      type: "SEMRUSH_STATUS_UPDATE",
      status: "Keyword Gap Scraping...",
    })
    .catch(() => { });

  // Navigate to Keyword Gap page
  const targetUrl = "https://smrs.digitavision.com/analytics/keywordgap/?rankType=common&db=us";

  try {
    // Reuses an open SEMrush mirror tab (incl. the *.1clkaccess.store fallback)
    // and stays on that mirror's host; opens a new tab only when none is open.
    keywordGapActiveTabId = await openSemrushTabAndNavigate(
      targetUrl,
      "analytics/keywordgap"
    );
  } catch (e) {
    sendLog(`Failed to prepare Keyword Gap tab: ${e?.message || String(e)}`);
    isKeywordGapRunning = false;
    return;
  }

  startNextKeywordGap();
}

async function startNextKeywordGap() {
  sendLog(
    `[startNextKeywordGap] isKeywordGapRunning=${isKeywordGapRunning}, queue.length=${keywordGapQueue.length}`
  );

  if (!isKeywordGapRunning || stopRequested) {
    if (stopRequested) {
      sendLog("[startNextKeywordGap] Stop requested by user.");
    }
    return;
  }

  if (keywordGapQueue.length === 0) {
    sendLog("[startNextKeywordGap] Queue empty, finishing run.");
    setStatus("Keyword Gap Completed");
    sendKeywordGapProgress();

    if (keywordGapResults.length > 0) {
      sendLog(
        `Keyword Gap scraping completed! Found ${keywordGapResults.length} keyword entries.`
      );
      await exportKeywordGapCSV();
    } else {
      sendLog("No data was collected from Keyword Gap.");
    }

    isKeywordGapRunning = false;
    sendKeywordGapProgress();

    setTimeout(() => {
      chrome.runtime
        .sendMessage({
          type: "SEMRUSH_STATUS_UPDATE",
          status: "Ready to start",
        })
        .catch(() => { });
    }, 1000);
    return;
  }

  const nextItem = keywordGapQueue.shift();
  sendLog(
    `[startNextKeywordGap] Processing: ${nextItem.ourUrl} with ${nextItem.competitors.length} competitors`
  );
  sendKeywordGapProgress();

  // Update status
  siteStatus[nextItem.ourUrl] = {
    status: "running",
    countryCount: 0,
    type: "KeywordGap",
    rowNumber: nextItem.rowNumber,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site: nextItem.ourUrl,
    status: "running",
    countryCount: 0,
    statusType: "KeywordGap",
    rowNumber: nextItem.rowNumber,
  });

  await triggerKeywordGapScrape(nextItem);
}

async function triggerKeywordGapScrape(item, retryCount = 0) {
  if (!isKeywordGapRunning || stopRequested) {
    sendLog(
      `[triggerKeywordGapScrape] Aborted (isKeywordGapRunning=${isKeywordGapRunning}, stopRequested=${stopRequested}).`
    );
    return;
  }

  if (!keywordGapActiveTabId) {
    const [currentActive] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    keywordGapActiveTabId = currentActive?.id || null;
  }

  if (!keywordGapActiveTabId) {
    sendLog("No active tab for Keyword Gap scraping.");
    return;
  }

  const maxRetries = 3;
  sendLog(
    `Keyword Gap scrape for: ${item.ourUrl} (attempt ${retryCount + 1}/${maxRetries + 1})`
  );

  // Add safety timeout
  keywordGapActiveTimeout = setTimeout(() => {
    sendLog(
      `[SAFETY_TIMEOUT] No response for Keyword Gap after 5 minutes. Moving to next.`
    );
    keywordGapCompletedCount += 1;
    sendKeywordGapProgress();
    siteStatus[item.ourUrl] = {
      status: "timeout",
      countryCount: 0,
      type: "KeywordGap",
    };
    chrome.storage.local.set({ siteStatus });
    keywordGapActiveTimeout = null;
    setTimeout(() => startNextKeywordGap(), 2000);
  }, 5 * 60 * 1000);

  try {
    if (!isKeywordGapRunning || stopRequested) {
      if (keywordGapActiveTimeout) {
        clearTimeout(keywordGapActiveTimeout);
        keywordGapActiveTimeout = null;
      }
      sendLog("[triggerKeywordGapScrape] Aborted before sendMessage (Stop/Not running).");
      return;
    }
    await chrome.tabs.sendMessage(keywordGapActiveTabId, {
      type: "RUN_KEYWORD_GAP",
      ourUrl: item.ourUrl,
      competitors: item.competitors,
      rowNumber: item.rowNumber,
    });

    if (keywordGapActiveTimeout) {
      clearTimeout(keywordGapActiveTimeout);
      keywordGapActiveTimeout = null;
    }
  } catch (e) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: keywordGapActiveTabId },
        files: ["keywordgap_content.js"],
      });
      await sleep(1000);
      await chrome.tabs.sendMessage(keywordGapActiveTabId, {
        type: "RUN_KEYWORD_GAP",
        ourUrl: item.ourUrl,
        competitors: item.competitors,
        rowNumber: item.rowNumber,
      });

      if (keywordGapActiveTimeout) {
        clearTimeout(keywordGapActiveTimeout);
        keywordGapActiveTimeout = null;
      }
    } catch (err) {
      if (retryCount < maxRetries) {
        sendLog(`Retrying Keyword Gap scrape in 2 seconds...`);
        await sleep(2000);
        return triggerKeywordGapScrape(item, retryCount + 1);
      } else {
        sendLog(`Failed to communicate with Keyword Gap tab after ${maxRetries + 1} attempts.`);
        if (keywordGapActiveTimeout) {
          clearTimeout(keywordGapActiveTimeout);
          keywordGapActiveTimeout = null;
        }
        keywordGapCompletedCount += 1;
        sendKeywordGapProgress();
        siteStatus[item.ourUrl] = {
          status: "error",
          countryCount: 0,
          type: "KeywordGap",
        };
        chrome.storage.local.set({ siteStatus });
        setTimeout(() => startNextKeywordGap(), 2000);
      }
    }
  }
}

function sendKeywordGapProgress() {
  let completed = keywordGapCompletedCount;
  let total = keywordGapTotalCount;
  let percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  uiState.progress = { completed, total, percentage };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({
      type: "PROGRESS",
      completed,
      total,
      percentage,
    })
    .catch(() => { });

  if (isKeywordGapRunning) {
    chrome.action.setBadgeText({ text: `${completed}/${total}` });
    chrome.action.setBadgeBackgroundColor({ color: "#8b5cf6" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

async function exportKeywordGapCSV() {
  try {
    if (keywordGapResults.length === 0) {
      sendLog("No Keyword Gap data to export.");
      return;
    }

    sendLog(`Exporting ${keywordGapResults.length} Keyword Gap rows to CSV...`);

    const header = ["keyword", "volume", "kd", "our_url"];
    const lines = [header.join(",")];

    keywordGapResults.forEach((row) => {
      const safe = [row.keyword, row.volume, row.kd ?? "", row.ourUrl].map((v) => {
        const s = String(v ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    });

    await downloadCsv(
      lines.join("\n"),
      `Keyword Gap data ${localStamp()}.csv`,
      "Keyword Gap CSV"
    );
  } catch (error) {
    sendLog(`Error exporting Keyword Gap CSV: ${error.message}`);
  }
}

// ========== KEYWORD MAGIC TOOL SCRAPING FUNCTIONS ==========
async function startKeywordMagicScraping() {
  if (isKeywordMagicRunning) {
    sendLog("Keyword Magic Tool scraping is already running!");
    return;
  }

  lastRunType = "keywordmagic";

  // Keywords come from the shared Input CSV (the "kws" column), which the popup
  // stores under keywordMagicKeywords.
  const stored = await chrome.storage.local.get(["keywordMagicKeywords"]);
  const keywordMagicKeywords = stored.keywordMagicKeywords || [];

  if (keywordMagicKeywords.length === 0) {
    sendLog("Error: No keywords loaded. Upload an Input CSV with a \"kws\" column.");
    return;
  }

  sendLog(`Found ${keywordMagicKeywords.length} keywords to process`);

  // Build queue - each item is a keyword
  keywordMagicQueue = keywordMagicKeywords.map((keyword, index) => ({
    keyword,
    rowNumber: index + 1,
  }));

  keywordMagicTotalCount = keywordMagicQueue.length;
  keywordMagicCompletedCount = 0;
  isKeywordMagicRunning = true;
  stopRequested = false;

  setStatus("Running Keyword Magic Tool");
  sendKeywordMagicProgress();
  chrome.runtime
    .sendMessage({
      type: "SEMRUSH_STATUS_UPDATE",
      status: "Keyword Magic Tool Scraping...",
    })
    .catch(() => { });

  // Navigate to Keyword Magic Tool page
  const targetUrl = "https://smrs.digitavision.com/analytics/keywordmagic/start";

  try {
    // Reuses an open SEMrush mirror tab (incl. the *.1clkaccess.store fallback)
    // and stays on that mirror's host; opens a new tab only when none is open.
    keywordMagicActiveTabId = await openSemrushTabAndNavigate(
      targetUrl,
      "analytics/keywordmagic"
    );
  } catch (e) {
    sendLog(`Failed to prepare Keyword Magic tab: ${e?.message || String(e)}`);
    isKeywordMagicRunning = false;
    return;
  }

  startNextKeywordMagic();
}

async function startNextKeywordMagic() {
  sendLog(
    `[startNextKeywordMagic] isKeywordMagicRunning=${isKeywordMagicRunning}, queue.length=${keywordMagicQueue.length}`
  );

  if (!isKeywordMagicRunning || stopRequested) {
    if (stopRequested) {
      sendLog("[startNextKeywordMagic] Stop requested by user.");
    }
    return;
  }

  if (keywordMagicQueue.length === 0) {
    sendLog("[startNextKeywordMagic] Queue empty, finishing run.");
    setStatus("Keyword Magic Tool Completed");
    sendKeywordMagicProgress();

    if (keywordMagicResults.length > 0) {
      sendLog(
        `Keyword Magic Tool scraping completed! Found ${keywordMagicResults.length} keyword entries.`
      );
      await exportKeywordMagicCSV();
    } else {
      sendLog("No data was collected from Keyword Magic Tool.");
    }

    isKeywordMagicRunning = false;
    sendKeywordMagicProgress();

    setTimeout(() => {
      chrome.runtime
        .sendMessage({
          type: "SEMRUSH_STATUS_UPDATE",
          status: "Ready to start",
        })
        .catch(() => { });
    }, 1000);
    return;
  }

  const nextItem = keywordMagicQueue.shift();
  sendLog(
    `[startNextKeywordMagic] Processing keyword: ${nextItem.keyword}`
  );
  sendKeywordMagicProgress();

  // Update status
  siteStatus[nextItem.keyword] = {
    status: "running",
    countryCount: 0,
    type: "KeywordMagic",
    rowNumber: nextItem.rowNumber,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site: nextItem.keyword,
    status: "running",
    countryCount: 0,
    statusType: "KeywordMagic",
    rowNumber: nextItem.rowNumber,
  });

  await triggerKeywordMagicScrape(nextItem);
}

async function triggerKeywordMagicScrape(item, retryCount = 0) {
  if (!isKeywordMagicRunning || stopRequested) {
    sendLog(
      `[triggerKeywordMagicScrape] Aborted (isKeywordMagicRunning=${isKeywordMagicRunning}, stopRequested=${stopRequested}).`
    );
    return;
  }

  if (!keywordMagicActiveTabId) {
    const [currentActive] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    keywordMagicActiveTabId = currentActive?.id || null;
  }

  if (!keywordMagicActiveTabId) {
    sendLog("No active tab for Keyword Magic Tool scraping.");
    return;
  }

  const maxRetries = 3;
  sendLog(
    `Keyword Magic Tool scrape for: ${item.keyword} (attempt ${retryCount + 1}/${maxRetries + 1})`
  );

  // Add safety timeout
  keywordMagicActiveTimeout = setTimeout(() => {
    sendLog(
      `[SAFETY_TIMEOUT] No response for Keyword Magic after 5 minutes. Moving to next.`
    );
    keywordMagicCompletedCount += 1;
    sendKeywordMagicProgress();
    siteStatus[item.keyword] = {
      status: "timeout",
      countryCount: 0,
      type: "KeywordMagic",
    };
    chrome.storage.local.set({ siteStatus });
    keywordMagicActiveTimeout = null;
    setTimeout(() => startNextKeywordMagic(), 500); // Reduced from 2000ms
  }, 5 * 60 * 1000);

  // Declared out here so the injection-retry path below can reuse it.
  const magicOptions = await getKwCountryOptions();

  try {
    if (!isKeywordMagicRunning || stopRequested) {
      if (keywordMagicActiveTimeout) {
        clearTimeout(keywordMagicActiveTimeout);
        keywordMagicActiveTimeout = null;
      }
      sendLog("[triggerKeywordMagicScrape] Aborted before sendMessage (Stop/Not running).");
      return;
    }

    // Load every keyword straight from the URL instead of typing into the page.
    // Driving the search box left the table mid-refresh, still showing the
    // PREVIOUS keyword's rows — which read as valid data. A real navigation
    // gives each keyword a freshly rendered page, and carries the database too.
    // Top-country mode is the exception: its country is only known once the
    // page has loaded, so that still uses the in-page selector.
    const magicDb = magicOptions.topCountry ? "" : semrushDbCode(magicOptions.country);
    try {
      const tab = await chrome.tabs.get(keywordMagicActiveTabId).catch(() => null);
      const url = buildKeywordToolUrl(
        tab?.url,
        "/analytics/keywordmagic/",
        item.keyword,
        magicDb
      );
      sendLog(
        `[KeywordMagic] Loading "${item.keyword}"${magicOptions.country ? ` (${magicOptions.country})` : ""}`
      );
      await navigateAndWaitForLoad(keywordMagicActiveTabId, url, "analytics/keywordmagic");
      magicOptions.skipSearch = true;
      // The URL already applied the database; don't re-pick it in the page.
      if (magicDb) magicOptions.country = "";
    } catch (e) {
      sendLog(`[KeywordMagic] Direct load failed, falling back to the search box: ${e?.message || e}`);
      magicOptions.skipSearch = false;
    }

    await chrome.tabs.sendMessage(keywordMagicActiveTabId, {
      type: "RUN_KEYWORD_MAGIC",
      keyword: item.keyword,
      rowNumber: item.rowNumber,
      ...magicOptions,
    });
    // Don't clear timeout here - wait for KEYWORD_MAGIC_RESULT response
  } catch (e) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: keywordMagicActiveTabId },
        files: ["country_select.js", "keywordmagic_content.js"],
      });
      await sleep(500); // Reduced from 1000ms
      await chrome.tabs.sendMessage(keywordMagicActiveTabId, {
        type: "RUN_KEYWORD_MAGIC",
        keyword: item.keyword,
        rowNumber: item.rowNumber,
        ...magicOptions,
      });
      // Don't clear timeout here - wait for KEYWORD_MAGIC_RESULT response
    } catch (err) {
      if (retryCount < maxRetries) {
        sendLog(`Retrying Keyword Magic scrape in 1 second...`);
        await sleep(1000); // Reduced from 2000ms
        return triggerKeywordMagicScrape(item, retryCount + 1);
      } else {
        sendLog(`Failed to communicate with Keyword Magic tab after ${maxRetries + 1} attempts.`);
        if (keywordMagicActiveTimeout) {
          clearTimeout(keywordMagicActiveTimeout);
          keywordMagicActiveTimeout = null;
        }
        keywordMagicCompletedCount += 1;
        sendKeywordMagicProgress();
        siteStatus[item.keyword] = {
          status: "error",
          countryCount: 0,
          type: "KeywordMagic",
        };
        chrome.storage.local.set({ siteStatus });
        setTimeout(() => startNextKeywordMagic(), 500); // Reduced from 2000ms
      }
    }
  }
}

function sendKeywordMagicProgress() {
  let completed = keywordMagicCompletedCount;
  let total = keywordMagicTotalCount;
  let percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  uiState.progress = { completed, total, percentage };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({
      type: "PROGRESS",
      completed,
      total,
      percentage,
    })
    .catch(() => { });

  if (isKeywordMagicRunning) {
    chrome.action.setBadgeText({ text: `${completed}/${total}` });
    chrome.action.setBadgeBackgroundColor({ color: "#10b981" }); // Green for magic tool
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

async function exportKeywordMagicCSV() {
  try {
    if (keywordMagicResults.length === 0) {
      sendLog("No Keyword Magic data to export.");
      return;
    }

    sendLog(`Exporting ${keywordMagicResults.length} Keyword Magic rows to CSV...`);

    const header = ["search_keyword", "country", "keyword", "volume", "kd"];
    const lines = [header.join(",")];

    keywordMagicResults.forEach((row) => {
      const safe = [
        row.searchKeyword,
        row.country || "N/A",
        row.keyword,
        row.volume,
        row.kd ?? "",
      ].map((v) => {
        const s = String(v ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    });

    await downloadCsv(
      lines.join("\n"),
      `Keyword Magic Tool data ${localStamp()}.csv`,
      "Keyword Magic CSV"
    );
  } catch (error) {
    sendLog(`Error exporting Keyword Magic CSV: ${error.message}`);
  }
}

// ========== KW OVERVIEW SCRAPING FUNCTIONS ==========
const SEMRUSH_KW_OVERVIEW_START_URL =
  "https://smrs.digitavision.com/analytics/keywordoverview/";

// Direct per-keyword URL, used as a fallback when the in-page search bar
// can't be driven (e.g. the SPA rendered a layout without the searchbar).
function buildKeywordOverviewUrl(originUrl, keyword) {
  let origin;
  try {
    origin = new URL(originUrl).origin;
  } catch (e) {
    origin = new URL(SEMRUSH_KW_OVERVIEW_START_URL).origin;
  }
  const u = new URL(`${origin}/analytics/keywordoverview/`);
  u.searchParams.set("q", keyword);
  return u.toString();
}

async function startKwOverviewScraping() {
  if (isKwOverviewRunning) {
    sendLog("KW Overview scraping is already running!");
    return;
  }

  lastRunType = "kwoverview";

  // Keywords come from the shared Input CSV (the "kws" column).
  const stored = await chrome.storage.local.get(["kwOverviewKeywords"]);
  const kwOverviewKeywords = stored.kwOverviewKeywords || [];

  if (kwOverviewKeywords.length === 0) {
    sendLog("Error: No keywords loaded. Upload an Input CSV with a \"kws\" column.");
    return;
  }

  sendLog(`Found ${kwOverviewKeywords.length} keywords to process`);

  // Build queue - each item is a keyword
  kwOverviewQueue = kwOverviewKeywords.map((keyword, index) => ({
    keyword,
    rowNumber: index + 1,
  }));

  kwOverviewTotalCount = kwOverviewQueue.length;
  kwOverviewCompletedCount = 0;
  kwOverviewNavRetried = {};
  kwOverviewPending = null;
  isKwOverviewRunning = true;
  stopRequested = false;

  setStatus("Running KW Overview");
  sendKwOverviewProgress();
  chrome.runtime
    .sendMessage({
      type: "SEMRUSH_STATUS_UPDATE",
      status: "KW Overview Scraping...",
    })
    .catch(() => { });

  // Navigate to Keyword Overview page
  const targetUrl = SEMRUSH_KW_OVERVIEW_START_URL;

  try {
    // Reuses an open SEMrush mirror tab (incl. the *.1clkaccess.store fallback)
    // and stays on that mirror's host; opens a new tab only when none is open.
    kwOverviewActiveTabId = await openSemrushTabAndNavigate(
      targetUrl,
      "analytics/keywordoverview"
    );
  } catch (e) {
    sendLog(`Failed to prepare KW Overview tab: ${e?.message || String(e)}`);
    isKwOverviewRunning = false;
    return;
  }

  startNextKwOverview();
}

async function startNextKwOverview() {
  sendLog(
    `[startNextKwOverview] isKwOverviewRunning=${isKwOverviewRunning}, queue.length=${kwOverviewQueue.length}`
  );

  if (!isKwOverviewRunning || stopRequested) {
    if (stopRequested) {
      sendLog("[startNextKwOverview] Stop requested by user.");
    }
    return;
  }

  if (kwOverviewQueue.length === 0) {
    sendLog("[startNextKwOverview] Queue empty, finishing run.");
    setStatus("KW Overview Completed");
    sendKwOverviewProgress();

    if (kwOverviewResults.length > 0) {
      sendLog(
        `KW Overview scraping completed! Collected ${kwOverviewResults.length} keyword rows.`
      );
      await exportKwOverviewCSV();
    } else {
      sendLog("No data was collected from KW Overview.");
    }

    isKwOverviewRunning = false;
    sendKwOverviewProgress();

    setTimeout(() => {
      chrome.runtime
        .sendMessage({
          type: "SEMRUSH_STATUS_UPDATE",
          status: "Ready to start",
        })
        .catch(() => { });
    }, 1000);
    return;
  }

  const nextItem = kwOverviewQueue.shift();
  sendLog(`[startNextKwOverview] Processing keyword: ${nextItem.keyword}`);
  sendKwOverviewProgress();

  const options = await getKwCountryOptions();
  const specificDb = options.topCountry ? "" : semrushDbCode(options.country);

  if (!options.topCountry && options.country && !specificDb) {
    sendLog(
      `[KWOverview] "${options.country}" has no known ?db= code — falling back to the in-page database dropdown.`
    );
  }

  kwOverviewPending = {
    keyword: nextItem.keyword,
    rowNumber: nextItem.rowNumber,
    rows: [],
    // Top-country mode does not know its databases yet: the ranking comes from
    // the Global Volume list on the first page load. "" means "load without a
    // ?db= and take whatever database the account defaults to".
    discover: options.topCountry,
    discovered: false,
    // Set once this keyword's page has been loaded; later databases then reuse
    // the tab instead of navigating again.
    navigated: false,
    countryCount: options.countryCount,
    remainingDbs: [options.topCountry ? "" : specificDb],
    // Only set when a country was chosen but has no code to put in the URL.
    fallbackCountry: !options.topCountry && !specificDb ? options.country : "",
    totalCountries: options.topCountry ? options.countryCount : 1,
  };

  siteStatus[nextItem.keyword] = {
    status: "running",
    countryCount: 0,
    totalCountries: kwOverviewPending.totalCountries,
    type: "KWOverview",
    rowNumber: nextItem.rowNumber,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site: nextItem.keyword,
    status: "running",
    countryCount: 0,
    totalCountries: kwOverviewPending.totalCountries,
    statusType: "KWOverview",
    rowNumber: nextItem.rowNumber,
  });

  await runNextKwOverviewPass();
}

// One pass = one database. The first pass loads the keyword's page; the rest
// reuse it and change database through the in-page selector.
//
// They used to navigate to ?db=<code> each time, which bought nothing: the
// Digitavision / 1clkaccess mirrors ignore that parameter, so the content
// script had to drive the dropdown afterwards regardless — meaning every extra
// database paid for a full page render and a second wait for the metrics
// before the switch that actually did the work.
async function runNextKwOverviewPass() {
  if (!isKwOverviewRunning || stopRequested) return;

  const pending = kwOverviewPending;
  if (!pending) {
    setTimeout(() => startNextKwOverview(), 200);
    return;
  }

  if (pending.remainingDbs.length === 0) {
    finishKwOverviewKeyword();
    return;
  }

  const db = pending.remainingDbs.shift();
  pending.currentDb = db;

  // The tab is already showing this keyword after the first pass.
  const reuseTab = pending.navigated === true;
  pending.navigated = true;
  if (reuseTab) {
    sendLog(
      `[KWOverview] Switching "${pending.keyword}" to ${semrushDbName(db) || db} in place (no reload)`
    );
  }

  await triggerKwOverviewScrape(
    { keyword: pending.keyword, rowNumber: pending.rowNumber },
    0,
    reuseTab,
    db
  );
}

// Every database for this keyword has been read (or the run gave up on it).
function finishKwOverviewKeyword(forcedStatus = "") {
  const pending = kwOverviewPending;
  if (!pending) {
    setTimeout(() => startNextKwOverview(), 300);
    return;
  }
  kwOverviewPending = null;

  const { keyword, rowNumber, rows, totalCountries } = pending;
  rows.forEach((r) => kwOverviewResults.push(r));

  chrome.storage.local.set({ kwOverviewData: kwOverviewResults });
  broadcastMessage({
    type: "DATA_UPDATE",
    count: kwOverviewResults.length,
    sample: kwOverviewResults.slice(-5),
  });

  // A row counts as complete when at least one scraped field resolved.
  const hasData = rows.some((r) =>
    Object.entries(r)
      .filter(([key]) => key !== "keyword" && key !== "country")
      .some(([, value]) => value && value !== "N/A")
  );
  const status = forcedStatus || (hasData ? "complete" : "error");
  const countriesDone = rows.length;
  const errorReason = hasData ? "" : pending.lastError || "No metrics found on page";

  siteStatus[keyword] = {
    status,
    countryCount: countriesDone,
    totalCountries: Math.max(1, totalCountries, countriesDone),
    type: "KWOverview",
    rowNumber,
    errorReason,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site: keyword,
    status,
    countryCount: countriesDone,
    totalCountries: Math.max(1, totalCountries, countriesDone),
    statusType: "KWOverview",
    rowNumber,
    errorReason,
  });

  kwOverviewCompletedCount += 1;
  sendKwOverviewProgress();
  sendLog(
    `[KWOverview] Finished "${keyword}" — ${countriesDone} database row(s), ${status}.`
  );
  setTimeout(() => startNextKwOverview(), 150);
}

// `dbCode` is the database this pass should read: a ?db= code, "" for the
// account default, or null to derive it from the saved settings (the direct-URL
// retry path). It is never null during a normal run.
async function triggerKwOverviewScrape(item, retryCount = 0, skipSearch = false, dbCode = null) {
  if (!isKwOverviewRunning || stopRequested) {
    sendLog(
      `[triggerKwOverviewScrape] Aborted (isKwOverviewRunning=${isKwOverviewRunning}, stopRequested=${stopRequested}).`
    );
    return;
  }

  if (!kwOverviewActiveTabId) {
    const [currentActive] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    kwOverviewActiveTabId = currentActive?.id || null;
  }

  if (!kwOverviewActiveTabId) {
    sendLog("No active tab for KW Overview scraping.");
    return;
  }

  const maxRetries = 3;
  sendLog(
    `KW Overview scrape for: ${item.keyword} (attempt ${retryCount + 1}/${maxRetries + 1})`
  );

  // Add safety timeout
  kwOverviewActiveTimeout = setTimeout(() => {
    sendLog(`[SAFETY_TIMEOUT] No response for KW Overview after 3 minutes. Moving to next.`);
    kwOverviewActiveTimeout = null;
    if (kwOverviewPending && kwOverviewPending.keyword === item.keyword) {
      finishKwOverviewKeyword(kwOverviewPending.rows.length > 0 ? "" : "timeout");
      return;
    }
    kwOverviewCompletedCount += 1;
    sendKwOverviewProgress();
    siteStatus[item.keyword] = {
      status: "timeout",
      countryCount: 0,
      totalCountries: 1,
      type: "KWOverview",
      rowNumber: item.rowNumber,
    };
    chrome.storage.local.set({ siteStatus });
    setTimeout(() => startNextKwOverview(), 500);
  }, 3 * 60 * 1000);

  const overviewOptions = await getKwCountryOptions();
  const pending =
    kwOverviewPending && kwOverviewPending.keyword === item.keyword
      ? kwOverviewPending
      : null;

  // Same reasoning as Keyword Magic: navigate per keyword so the page is
  // freshly rendered, and let ?db= apply the database. Doing the switch in the
  // URL rather than through the dropdown is the whole point — a ?db= that
  // Semrush does not recognise shows up as a visibly wrong page, whereas a
  // dropdown click that misses fails silently.
  let overviewDb =
    dbCode == null
      ? overviewOptions.topCountry
        ? ""
        : semrushDbCode(overviewOptions.country)
      : dbCode;

  // Only used when no code was available and the dropdown has to be driven.
  let fallbackCountry = overviewDb
    ? ""
    : pending
    ? pending.fallbackCountry
    : overviewOptions.topCountry
    ? ""
    : overviewOptions.country;

  if (!skipSearch) {
    const tab = await chrome.tabs.get(kwOverviewActiveTabId).catch(() => null);
    const url = buildKeywordToolUrl(
      tab?.url,
      "/analytics/keywordoverview/",
      item.keyword,
      overviewDb
    );
    sendLog(
      `[KWOverview] Loading "${item.keyword}" in ${
        overviewDb ? `${semrushDbName(overviewDb)} (${overviewDb})` : "the default database"
      }`
    );
    try {
      // Short settle: the content script gates on the metrics actually
      // resolving, so the flat wait here is time paid on every page load for
      // nothing. Top-country mode loads a page per database, so it multiplies.
      await navigateAndWaitForLoad(kwOverviewActiveTabId, url, "analytics/keywordoverview", 300);
      skipSearch = true;
    } catch (e) {
      sendLog(`[KWOverview] Direct load failed, falling back to the search box: ${e?.message || e}`);
      // The page was never loaded with ?db=, so the dropdown is the only way
      // left to reach the wanted database.
      if (overviewDb) {
        fallbackCountry = semrushDbName(overviewDb) || fallbackCountry;
        overviewDb = "";
      }
    }
  }

  const runMessage = {
    type: "RUN_KW_OVERVIEW",
    keyword: item.keyword,
    rowNumber: item.rowNumber,
    skipSearch,
    // Ask for the Global Volume ranking on the first pass of a top-country run.
    discoverCountries: !!(pending && pending.discover && !pending.discovered),
    countryCount: overviewOptions.countryCount,
    // The database this pass must end up on. Sent even when it went into the
    // URL: the mirrors do not always honour ?db=, so the content script checks
    // what actually loaded and works the dropdown when they disagree. Empty
    // means "no preference" — the top-country discovery pass.
    db: overviewDb || "",
    country: fallbackCountry || semrushDbName(overviewDb) || "",
  };

  try {
    if (!isKwOverviewRunning || stopRequested) {
      if (kwOverviewActiveTimeout) {
        clearTimeout(kwOverviewActiveTimeout);
        kwOverviewActiveTimeout = null;
      }
      sendLog("[triggerKwOverviewScrape] Aborted before sendMessage (Stop/Not running).");
      return;
    }
    await chrome.tabs.sendMessage(kwOverviewActiveTabId, runMessage);
    // Don't clear timeout here - wait for KW_OVERVIEW_RESULT response
  } catch (e) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: kwOverviewActiveTabId },
        files: ["country_select.js", "kwoverview_content.js"],
      });
      await sleep(500);
      await chrome.tabs.sendMessage(kwOverviewActiveTabId, runMessage);
      // Don't clear timeout here - wait for KW_OVERVIEW_RESULT response
    } catch (err) {
      if (retryCount < maxRetries) {
        sendLog(`Retrying KW Overview scrape in 1 second...`);
        if (kwOverviewActiveTimeout) {
          clearTimeout(kwOverviewActiveTimeout);
          kwOverviewActiveTimeout = null;
        }
        await sleep(1000);
        // Keep this pass pinned to the database it was started for.
        return triggerKwOverviewScrape(item, retryCount + 1, skipSearch, overviewDb);
      } else {
        sendLog(`Failed to communicate with KW Overview tab after ${maxRetries + 1} attempts.`);
        if (kwOverviewActiveTimeout) {
          clearTimeout(kwOverviewActiveTimeout);
          kwOverviewActiveTimeout = null;
        }

        // The tab is unreachable, so the remaining databases for this keyword
        // are unreachable too — close it out with whatever was already read
        // instead of leaving the pending keyword stranded.
        if (kwOverviewPending && kwOverviewPending.keyword === item.keyword) {
          kwOverviewPending.lastError = "Could not reach the KW Overview tab";
          finishKwOverviewKeyword(kwOverviewPending.rows.length > 0 ? "" : "error");
          return;
        }

        kwOverviewCompletedCount += 1;
        sendKwOverviewProgress();
        siteStatus[item.keyword] = {
          status: "error",
          countryCount: 0,
          totalCountries: 1,
          type: "KWOverview",
          rowNumber: item.rowNumber,
        };
        chrome.storage.local.set({ siteStatus });
        setTimeout(() => startNextKwOverview(), 500);
      }
    }
  }
}

// Fallback path: the content script couldn't drive the in-page search bar, so
// navigate the tab straight to the keyword's overview URL and scrape in place.
async function retryKwOverviewViaNavigation(item) {
  try {
    const tab = await chrome.tabs.get(kwOverviewActiveTabId);
    // Keep the database this pass was meant to read — dropping it here would
    // hand back a row for the wrong country.
    const db =
      kwOverviewPending && kwOverviewPending.keyword === item.keyword
        ? kwOverviewPending.currentDb || ""
        : "";
    const targetUrl = db
      ? buildKeywordToolUrl(tab?.url, "/analytics/keywordoverview/", item.keyword, db)
      : buildKeywordOverviewUrl(tab?.url, item.keyword);
    sendLog(`[KWOverview] Search bar unavailable — navigating directly: ${targetUrl}`);
    await navigateAndWaitForLoad(
      kwOverviewActiveTabId,
      targetUrl,
      "analytics/keywordoverview"
    );
    await triggerKwOverviewScrape(item, 0, true, db);
    return true;
  } catch (e) {
    sendLog(`[KWOverview] Direct navigation failed: ${e?.message || String(e)}`);
    return false;
  }
}

function sendKwOverviewProgress() {
  let completed = kwOverviewCompletedCount;
  let total = kwOverviewTotalCount;
  let percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  uiState.progress = { completed, total, percentage };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({
      type: "PROGRESS",
      completed,
      total,
      percentage,
    })
    .catch(() => { });

  if (isKwOverviewRunning) {
    chrome.action.setBadgeText({ text: `${completed}/${total}` });
    chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" }); // Amber for KW Overview
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

async function exportKwOverviewCSV() {
  try {
    if (kwOverviewResults.length === 0) {
      sendLog("No KW Overview data to export.");
      return;
    }

    sendLog(`Exporting ${kwOverviewResults.length} KW Overview rows to CSV...`);

    // Header is derived from the rows themselves, so changing the field list in
    // kwoverview_content.js automatically changes the exported columns.
    const header = [];
    kwOverviewResults.forEach((row) => {
      Object.keys(row || {}).forEach((key) => {
        if (!header.includes(key)) header.push(key);
      });
    });

    const lines = [header.join(",")];

    kwOverviewResults.forEach((row) => {
      const safe = header.map((key) => {
        const s = String(row?.[key] ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    });

    // Named after the mode as the popup shows it, so the download itself says
    // which tool produced it.
    await downloadCsv(
      lines.join("\n"),
      `KW Overview data ${localStamp()}.csv`,
      "KW Overview CSV"
    );
  } catch (error) {
    sendLog(`Error exporting KW Overview CSV: ${error.message}`);
  }
}

// ========== TOP PAGES SCRAPING FUNCTIONS ==========
// Top Pages is a DOMAIN report: it lists the best-performing pages of one site,
// so the queue is fed by the "Urls" column of the shared Input CSV (the same
// list Organic Rankings uses), reduced to one host per row.

// "https://www.eleken.co/blog/x" -> "eleken.co". Semrush's Root Domain search
// wants the bare host; a path would make it analyse that single page instead.
function toRootDomainInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.hostname.replace(/^www\./i, "");
  } catch (e) {
    return raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0];
  }
}

function buildTopPagesUrl(originUrl, domain, dbCode) {
  let origin;
  try {
    origin = new URL(originUrl).origin;
  } catch (e) {
    origin = "https://smrs.digitavision.com";
  }
  const u = new URL(`${origin}/analytics/toppages/`);
  u.searchParams.set("q", domain);
  u.searchParams.set("searchType", "domain");
  u.searchParams.set("db", (dbCode || "us").toLowerCase());
  return u.toString();
}

// Country + row limit for a Top Pages run. Shares the Keyword-tools country
// picker (one database per run — there is no top-country loop here).
async function getTopPagesOptions() {
  const { settings } = await chrome.storage.local.get("settings");
  const country = settings?.kwSpecificCountryEnabled
    ? (settings?.kwSpecificCountryName || "").trim()
    : "";
  const rowLimit = Math.max(0, parseInt(settings?.topPagesRowLimit, 10) || 0);
  // How many table pages to walk per domain. 0 keeps paginating until the
  // report runs out; the content script still has its own hard ceiling.
  const pageLimit = Math.max(0, parseInt(settings?.topPagesPageLimit, 10) || 0);
  return {
    dbCode: semrushDbCode(country) || "us",
    countryName: semrushDbName(country) || "United States",
    rowLimit,
    pageLimit,
  };
}

async function startTopPagesScraping() {
  if (isTopPagesRunning) {
    sendLog("Top Pages scraping is already running!");
    return;
  }

  lastRunType = "toppages";
  justScrapeTopPagesFallback = null;

  const { semrushInputs, settings } = await chrome.storage.local.get([
    "semrushInputs",
    "settings",
  ]);
  const inputs =
    (Array.isArray(semrushInputs) && semrushInputs.length ? semrushInputs : null) ||
    (Array.isArray(settings?.urls) ? settings.urls : []);

  // START / END from the popup, in CSV row numbers: row 1 is the header, so row
  // 2 is the first data row and maps to array index 0.
  let startRow = parseInt(settings?.startRow, 10) || 2;
  let endRow = parseInt(settings?.endRow, 10) || 0;
  if (startRow <= 1) startRow = 2;
  if (endRow === 1) endRow = 2;

  const ranged = inputs.slice(startRow - 2, endRow > 0 ? endRow - 1 : undefined);

  // One run per site: the CSV often lists several pages of the same domain, and
  // Top Pages would return an identical table for each of them. Deduped AFTER
  // the range is applied, so START keeps pointing at the CSV row the user typed
  // — and each domain carries the row it first appeared on.
  const seen = new Set();
  topPagesQueue = [];
  ranged.forEach((item, index) => {
    const domain = toRootDomainInput(item?.url || item?.keyword || item);
    if (!domain || seen.has(domain)) return;
    seen.add(domain);
    topPagesQueue.push({ domain, rowNumber: startRow + index });
  });

  if (topPagesQueue.length === 0) {
    sendLog(
      inputs.length > 0
        ? `Error: No URLs in rows ${startRow}-${endRow > 0 ? endRow : "end"} (the CSV has ${inputs.length} data rows).`
        : 'Error: No URLs loaded. Upload an Input CSV with a "Urls" column.'
    );
    return;
  }

  sendLog(
    `Found ${topPagesQueue.length} domains to process (rows ${startRow}-${endRow > 0 ? endRow : "end"} of ${inputs.length})`
  );

  topPagesTotalCount = topPagesQueue.length;
  topPagesCompletedCount = 0;
  isTopPagesRunning = true;
  stopRequested = false;

  setStatus("Running Top Pages");
  sendTopPagesProgress();
  chrome.runtime
    .sendMessage({ type: "SEMRUSH_STATUS_UPDATE", status: "Top Pages Scraping..." })
    .catch(() => { });

  const options = await getTopPagesOptions();
  const targetUrl = buildTopPagesUrl(
    "https://smrs.digitavision.com",
    topPagesQueue[0].domain,
    options.dbCode
  );

  try {
    topPagesActiveTabId = await openSemrushTabAndNavigate(
      targetUrl,
      "analytics/toppages"
    );
  } catch (e) {
    sendLog(`Failed to prepare Top Pages tab: ${e?.message || String(e)}`);
    isTopPagesRunning = false;
    return;
  }

  startNextTopPages();
}

async function startNextTopPages() {
  if (!isTopPagesRunning || stopRequested) {
    if (stopRequested) sendLog("[startNextTopPages] Stop requested by user.");
    return;
  }

  if (topPagesQueue.length === 0) {
    setStatus("Top Pages Completed");
    sendTopPagesProgress();

    if (topPagesResults.length > 0) {
      sendLog(`Top Pages scraping completed! Collected ${topPagesResults.length} rows.`);
      await exportTopPagesCSV();
    } else {
      sendLog("No data was collected from Top Pages.");
    }

    isTopPagesRunning = false;
    sendTopPagesProgress();

    setTimeout(() => {
      chrome.runtime
        .sendMessage({ type: "SEMRUSH_STATUS_UPDATE", status: "Ready to start" })
        .catch(() => { });
    }, 1000);
    return;
  }

  const nextItem = topPagesQueue.shift();
  sendLog(`[startNextTopPages] Processing domain: ${nextItem.domain}`);
  sendTopPagesProgress();

  siteStatus[nextItem.domain] = {
    status: "running",
    countryCount: 0,
    type: "TopPages",
    rowNumber: nextItem.rowNumber,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site: nextItem.domain,
    status: "running",
    countryCount: 0,
    statusType: "TopPages",
    rowNumber: nextItem.rowNumber,
  });

  await triggerTopPagesScrape(nextItem);
}

// The RUN_TOP_PAGES job for one domain. A Just Scrape run takes no row cap and
// walks the number of pages the popup's Just Scrape "Pages" setting asks for.
function topPagesPayloadFor(item, options) {
  return {
    type: "RUN_TOP_PAGES",
    domain: item.domain,
    rowNumber: item.rowNumber,
    rowLimit: item.justScrape ? 0 : options.rowLimit,
    pageLimit: item.justScrape ? justScrapePageLimit : options.pageLimit,
    skipSearch: !!item.justScrape,
  };
}

async function triggerTopPagesScrape(item, retryCount = 0) {
  if (!isTopPagesRunning || stopRequested) return;

  if (!topPagesActiveTabId) {
    const [currentActive] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    topPagesActiveTabId = currentActive?.id || null;
  }

  if (!topPagesActiveTabId) {
    sendLog("No active tab for Top Pages scraping.");
    return;
  }

  const maxRetries = 3;
  const options = await getTopPagesOptions();
  topPagesCurrentItem = item;
  topPagesDispatched = false;
  if (retryCount === 0) topPagesResumes = 0;
  sendLog(
    `Top Pages scrape for: ${item.domain} (${options.countryName}) (attempt ${retryCount + 1}/${maxRetries + 1})`
  );

  // A domain with many pages paginates for a while, so the safety net is longer
  // than the keyword tools' five minutes. A retry re-enters here, so the
  // previous attempt's timer is cleared first — two live timers would each
  // close the domain and skip the next one.
  if (topPagesActiveTimeout) clearTimeout(topPagesActiveTimeout);
  const timeoutMs = item.justScrape ? justScrapeTimeoutMs() : 10 * 60 * 1000;
  topPagesActiveTimeout = setTimeout(() => {
    sendLog(
      `[SAFETY_TIMEOUT] No response for Top Pages after ${Math.round(timeoutMs / 60000)} minutes. Moving to next.`
    );
    topPagesCompletedCount += 1;
    sendTopPagesProgress();
    siteStatus[item.domain] = {
      status: "timeout",
      countryCount: 0,
      type: "TopPages",
      rowNumber: item.rowNumber,
    };
    chrome.storage.local.set({ siteStatus });
    topPagesActiveTimeout = null;
    setTimeout(() => startNextTopPages(), 500);
  }, timeoutMs);

  const payload = topPagesPayloadFor(item, options);

  try {
    // Each domain is loaded straight from the URL — the report carries both the
    // site and the database, so there is no in-page search box to drive.
    // Just Scrape is the exception: the tab is already parked on the report the
    // user wants, and navigating would replace it.
    if (!item.justScrape) {
      const tab = await chrome.tabs.get(topPagesActiveTabId).catch(() => null);
      const url = buildTopPagesUrl(tab?.url, item.domain, options.dbCode);
      await navigateAndWaitForLoad(topPagesActiveTabId, url, "analytics/toppages");
    }

    await chrome.tabs.sendMessage(topPagesActiveTabId, payload);
    topPagesDispatched = true;
  } catch (e) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: topPagesActiveTabId },
        files: ["toppages_content.js"],
      });
      await sleep(500);
      await chrome.tabs.sendMessage(topPagesActiveTabId, payload);
      topPagesDispatched = true;
    } catch (err) {
      if (retryCount < maxRetries) {
        sendLog(`Retrying Top Pages scrape in 1 second...`);
        await sleep(1000);
        return triggerTopPagesScrape(item, retryCount + 1);
      }

      sendLog(`Failed to communicate with Top Pages tab after ${maxRetries + 1} attempts.`);
      if (topPagesActiveTimeout) {
        clearTimeout(topPagesActiveTimeout);
        topPagesActiveTimeout = null;
      }
      topPagesCompletedCount += 1;
      sendTopPagesProgress();
      siteStatus[item.domain] = {
        status: "error",
        countryCount: 0,
        type: "TopPages",
        rowNumber: item.rowNumber,
      };
      chrome.storage.local.set({ siteStatus });
      setTimeout(() => startNextTopPages(), 500);
    }
  }
}

function sendTopPagesProgress() {
  const completed = topPagesCompletedCount;
  const total = topPagesTotalCount;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  uiState.progress = { completed, total, percentage };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({ type: "PROGRESS", completed, total, percentage })
    .catch(() => { });

  if (isTopPagesRunning) {
    chrome.action.setBadgeText({ text: `${completed}/${total}` });
    chrome.action.setBadgeBackgroundColor({ color: "#6366f1" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

async function exportTopPagesCSV() {
  try {
    if (topPagesResults.length === 0) {
      sendLog("No Top Pages data to export.");
      return;
    }

    sendLog(`Exporting ${topPagesResults.length} Top Pages rows to CSV...`);

    const header = ["domain", "country", "url", "traffic", "ref_domains", "top_keyword"];
    const lines = [header.join(",")];

    topPagesResults.forEach((row) => {
      const safe = [
        row.domain,
        row.country || "N/A",
        row.url,
        row.traffic,
        row.refDomains,
        row.topKeyword,
      ].map((v) => {
        const s = String(v ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    });

    await downloadCsv(
      lines.join("\n"),
      `Top Pages data ${localStamp()}.csv`,
      "Top Pages CSV"
    );
  } catch (error) {
    sendLog(`Error exporting Top Pages CSV: ${error.message}`);
  }
}

// ========================= JUST SCRAPE =========================
//
// Every other mode DRIVES Semrush: navigate to a report, type into the search
// box, switch database, then read. Just Scrape does none of that. The user has
// already set up the view they want — the domain, the country, the filters, the
// sort — and each of those steps would throw it away. So it works out which
// report the active tab is on from its URL, hands the job to that report's
// content script with the search step disabled, and lets the ordinary result
// handlers store the rows and write the CSV.
//
// Top Pages is the one report that still moves: its table paginates, so a run
// there walks every page of the report on screen (no row or page cap).

// Longest path first: "/analytics/keywordoverview" is tested before the shorter
// site-report paths so it cannot be claimed by one of them.
const JUST_SCRAPE_ROUTES = [
  { kind: "toppages", path: "/analytics/toppages", mode: "toppages" },
  { kind: "keywordoverview", path: "/analytics/keywordoverview", mode: "kwoverview" },
  { kind: "keywordmagic", path: "/analytics/keywordmagic", mode: "keywordmagic" },
  { kind: "keywordgap", path: "/analytics/keywordgap", mode: "keywordgap" },
  // Only the Positions tab. The other Organic Research tabs (Overview, Pages,
  // Competitors, Changes ...) have different tables, and the positions scraper
  // would click back to Positions — replacing the view the user opened.
  { kind: "organic", path: "/analytics/organic/positions", mode: "organic" },
  { kind: "overview", path: "/analytics/overview", mode: "domainoverview" },
];

// Any other page: read its main table generically.
const JUST_SCRAPE_GENERIC_ROUTE = { kind: "generic", path: "", mode: "generic" };

function detectJustScrapeRoute(tabUrl) {
  let path = "";
  try {
    const u = new URL(tabUrl);
    if (!/^https?:$/.test(u.protocol)) return null;
    path = u.pathname;
  } catch (e) {
    return null;
  }
  return JUST_SCRAPE_ROUTES.find((r) => path.includes(r.path)) || JUST_SCRAPE_GENERIC_ROUTE;
}

// What the open report is ABOUT: the ?q= it was loaded with — a domain or URL
// for the site reports, a keyword for the keyword tools.
function justScrapeSubject(tabUrl, fallback) {
  try {
    const q = new URL(tabUrl).searchParams.get("q") || "";
    const decoded = decodeURIComponent(q).trim();
    if (decoded) return decoded;
  } catch (e) {
    /* fall through to the fallback */
  }
  return fallback;
}

// Deliver a job to the open report, injecting its content script first if the
// manifest never covered this page (a mirror host outside the matches list, or
// a tab that was loaded before the extension was).
async function sendToReportTab(tabId, files, message) {
  // The pager helper must exist even when the report script is already live
  // (a tab opened before the extension was updated has the script but not the
  // helper). It guards itself, so loading it twice is harmless.
  if (files.includes("pager.js")) {
    await chrome.scripting
      .executeScript({ target: { tabId }, files: ["pager.js"] })
      .catch(() => { });
  }
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch (e) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files });
      await sleep(600);
      await chrome.tabs.sendMessage(tabId, message);
      return true;
    } catch (err) {
      sendLog(
        `[Just Scrape] Could not reach the page: ${err?.message || String(err)}`
      );
      return false;
    }
  }
}

// The single row this run is about. Left alongside any earlier rows, the same
// way every other mode adds to the status table.
function markJustScrapeRunning(site, type) {
  siteStatus[site] = {
    status: "running",
    countryCount: 0,
    totalCountries: 1,
    type,
    rowNumber: 0,
  };
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({
    type: "SITE_STATUS",
    site,
    status: "running",
    countryCount: 0,
    totalCountries: 1,
    statusType: type,
    rowNumber: 0,
  });
}

async function startJustScrape() {
  if (
    isSemrushRunning ||
    isTopPagesRunning ||
    isKeywordMagicRunning ||
    isKwOverviewRunning ||
    isKeywordGapRunning ||
    isGenericRunning
  ) {
    sendLog("A scrape is already running!");
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    sendLog("Just Scrape: there is no active tab to read.");
    return;
  }

  const route = detectJustScrapeRoute(tab.url);
  if (!route) {
    sendLog(
      "Just Scrape: the active tab is not a web page. Open the SEMrush page " +
      "you want to scrape, then press Start."
    );
    setStatus("Idle");
    chrome.runtime
      .sendMessage({ type: "SEMRUSH_STATUS_UPDATE", status: "Ready to start" })
      .catch(() => { });
    return;
  }

  stopRequested = false;

  // Just Scrape owns no CSV of its own, so it records which report bucket this
  // run fills — that is what the popup's Download button follows afterwards.
  justScrapeKind = route.mode;
  const { settings } = await chrome.storage.local.get("settings");
  justScrapePageLimit = settings?.justScrapeAllPages === false
    ? Math.max(1, parseInt(settings?.justScrapePageLimit, 10) || 1)
    : 0;
  sendLog(
    `[Just Scrape] Pages: ${justScrapePageLimit > 0 ? `first ${justScrapePageLimit}` : "all"}`
  );
  await chrome.storage.local.set({
    settings: { ...(settings || {}), justScrapeLastKind: route.mode },
  });

  const subject = justScrapeSubject(tab.url, tab.title || "Current page");
  sendLog(
    `[Just Scrape] ${route.kind} report detected — reading "${subject}" from the open tab.`
  );
  chrome.runtime
    .sendMessage({ type: "SEMRUSH_STATUS_UPDATE", status: "Just Scraping..." })
    .catch(() => { });

  if (route.kind === "toppages") return justScrapeTopPages(tab.id, subject);
  if (route.kind === "keywordoverview") return justScrapeKwOverview(tab.id, subject);
  if (route.kind === "keywordmagic") return justScrapeKeywordMagic(tab.id, subject);
  if (route.kind === "keywordgap") return justScrapeKeywordGap(tab.id, subject);
  if (route.kind === "generic") return justScrapeGeneric(tab.id, subject);
  return justScrapeSemrush(tab.id, subject, route.kind);
}

// ---- Generic page reader (any page without a dedicated scraper) ----

function finishGenericRun(statusText) {
  if (genericActiveTimeout) {
    clearTimeout(genericActiveTimeout);
    genericActiveTimeout = null;
  }
  isGenericRunning = false;
  genericActiveTabId = null;
  setStatus(statusText);
  chrome.action.setBadgeText({ text: "" });
  uiState.progress = { completed: 1, total: 1, percentage: 100 };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({ type: "PROGRESS", completed: 1, total: 1, percentage: 100 })
    .catch(() => { });
  setTimeout(() => {
    chrome.runtime
      .sendMessage({ type: "SEMRUSH_STATUS_UPDATE", status: "Ready to start" })
      .catch(() => { });
  }, 1000);
}

function setGenericSiteStatus(subject, status, rowCount, errorReason = "") {
  const payload = {
    status,
    countryCount: status === "complete" ? 1 : 0,
    totalCountries: 1,
    keywordCount: rowCount,
    type: "JustScrape",
    rowNumber: 0,
    errorReason,
  };
  siteStatus[subject] = payload;
  chrome.storage.local.set({ siteStatus });
  broadcastMessage({ type: "SITE_STATUS", site: subject, ...payload, statusType: "JustScrape" });
}

async function justScrapeGeneric(tabId, subject) {
  lastRunType = "justscrape";
  isGenericRunning = true;
  genericActiveTabId = tabId;
  justScrapeKind = "generic";
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...(settings || {}), justScrapeLastKind: "generic" },
  });

  setStatus("Just Scraping page");
  uiState.progress = { completed: 0, total: 1, percentage: 0 };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({ type: "PROGRESS", completed: 0, total: 1, percentage: 0 })
    .catch(() => { });
  setGenericSiteStatus(subject, "running", 0);
  sendLog("[Just Scrape] Reading the main table on this page (all columns).");

  genericActiveTimeout = setTimeout(() => {
    genericActiveTimeout = null;
    sendLog("[Just Scrape] No response from the page in time.");
    setGenericSiteStatus(subject, "timeout", 0, "No response from the page");
    finishGenericRun("Just Scrape timed out");
  }, justScrapeTimeoutMs());

  const delivered = await sendToReportTab(tabId, ["pager.js", "generic_content.js"], {
    type: "RUN_JUST_SCRAPE_GENERIC",
    subject,
    walkPages: true,
    pageLimit: justScrapePageLimit,
  });
  if (!delivered) {
    setGenericSiteStatus(subject, "error", 0, "Could not reach the page");
    finishGenericRun("Just Scrape failed");
  }
}

// One CSV for every generic block stored. Blocks from different pages have
// different columns, so the header is the union of all of them in the order
// they were first seen; a column a block lacks is left empty.
async function exportJustScrapeCSV(blocks = justScrapeGenericResults, label = "") {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    sendLog("No Just Scrape data to export.");
    return;
  }

  const columns = [];
  blocks.forEach((b) =>
    (b.headers || []).forEach((h) => {
      if (!columns.includes(h)) columns.push(h);
    })
  );

  const esc = (v) => {
    const s = String(v ?? "").replace(/"/g, '""');
    return /[",\n\r]/.test(s) ? `"${s}"` : s;
  };

  const lines = [["page", "subject", ...columns].map(esc).join(",")];
  let rowCount = 0;
  blocks.forEach((b) => {
    const index = columns.map((c) => (b.headers || []).indexOf(c));
    (b.rows || []).forEach((row) => {
      const values = index.map((i) => (i >= 0 ? row[i] : ""));
      lines.push([b.pageTitle, b.subject, ...values].map(esc).join(","));
      rowCount++;
    });
  });

  const safeLabel = String(label || "").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60);
  sendLog(`Exporting ${rowCount} Just Scrape rows to CSV...`);
  await downloadCsv(
    lines.join("\n"),
    `Just Scrape${safeLabel ? ` - ${safeLabel}` : ""} ${localStamp()}.csv`,
    "Just Scrape CSV"
  );
}

// The dedicated Top Pages reader failed or read nothing during a Just Scrape:
// end that run quietly and hand the same tab to the generic reader. Returns
// false (and changes nothing) when this is not such a run.
async function fallBackToGeneric(domain, reason) {
  const fb = justScrapeTopPagesFallback;
  if (!fb || fb.domain !== domain || stopRequested) return false;
  justScrapeTopPagesFallback = null;

  isTopPagesRunning = false;
  topPagesCurrentItem = null;
  sendLog(
    `[Just Scrape] Top Pages reader could not read this page (${reason || "unknown"}) — trying the generic table reader.`
  );
  await justScrapeGeneric(fb.tabId, domain);
  return true;
}

// Top Pages: one domain, every pagination page of it.
async function justScrapeTopPages(tabId, domain) {
  // If the dedicated reader cannot make sense of the page, the generic one
  // gets a go on the same tab before the run is called empty.
  justScrapeTopPagesFallback = { tabId, domain };
  lastRunType = "toppages";
  isTopPagesRunning = true;
  topPagesQueue = [];
  topPagesTotalCount = 1;
  topPagesCompletedCount = 0;
  topPagesActiveTabId = tabId;
  topPagesResumes = 0;

  setStatus("Running Top Pages");
  sendTopPagesProgress();
  markJustScrapeRunning(domain, "TopPages");
  sendLog("[Just Scrape] Walking every pagination page of this Top Pages report.");

  await triggerTopPagesScrape({ domain, rowNumber: 0, justScrape: true });
}

// analytics/overview and analytics/organic/* both run on content.js and report
// through the Semrush result handlers, so the empty queue afterwards writes the
// CSV and ends the run.
async function justScrapeSemrush(tabId, site, kind) {
  const isOverview = kind === "overview";

  lastRunType = "semrush";
  currentScrapeMode = isOverview ? "domainoverview" : "organic";
  isSemrushRunning = true;
  isRunning = true;
  semrushQueue = [];
  queue = [];
  semrushTotalCount = 1;
  totalCount = 1;
  semrushCompletedCount = 0;
  completedCount = 0;
  semrushCountriesPerSite = 1;
  semrushActiveTabId = tabId;
  activeTabId = tabId;
  // Nothing follows this run, so there is no next input to rotate the tab for.
  semrushTabRotationDue = false;
  rowNumberMap[site] = 0;

  setStatus(isOverview ? "Running URL Overview" : "Running Semrush");
  sendProgress();
  markJustScrapeRunning(site, "Semrush");

  // Without a reply the run would sit "running" forever, so close it out here.
  semrushActiveTimeout = setTimeout(() => {
    semrushActiveTimeout = null;
    activeTimeout = null;
    sendLog("[Just Scrape] No response from the page after 5 minutes.");
    siteStatus[site] = {
      status: "timeout",
      countryCount: 0,
      totalCountries: 1,
      type: "Semrush",
      rowNumber: 0,
      errorReason: "No response from the page",
    };
    chrome.storage.local.set({ siteStatus });
    semrushCompletedCount += 1;
    completedCount = semrushCompletedCount;
    sendProgress();
    startNextSemrush();
  }, isOverview ? 5 * 60 * 1000 : justScrapeTimeoutMs());
  activeTimeout = semrushActiveTimeout;

  const delivered = await sendToReportTab(tabId, ["pager.js", "content.js"], {
    type: isOverview ? "RUN_JUST_SCRAPE_OVERVIEW" : "RUN_JUST_SCRAPE_POSITIONS",
    site,
    pageLimit: justScrapePageLimit,
  });

  if (!delivered) {
    clearTimeout(semrushActiveTimeout);
    semrushActiveTimeout = null;
    activeTimeout = null;
    semrushCompletedCount += 1;
    completedCount = semrushCompletedCount;
    sendProgress();
    await startNextSemrush();
  }
}

// KW Overview: one keyword, one database — the one already loaded. The pending
// record starts with no databases left to visit, so the result closes the
// keyword out at once instead of looking for more.
async function justScrapeKwOverview(tabId, keyword) {
  lastRunType = "kwoverview";
  isKwOverviewRunning = true;
  kwOverviewQueue = [];
  kwOverviewTotalCount = 1;
  kwOverviewCompletedCount = 0;
  kwOverviewActiveTabId = tabId;
  kwOverviewNavRetried = {};
  kwOverviewPending = {
    keyword,
    rowNumber: 0,
    rows: [],
    discover: false,
    discovered: true,
    navigated: true,
    countryCount: 1,
    remainingDbs: [],
    fallbackCountry: "",
    totalCountries: 1,
  };

  setStatus("Running KW Overview");
  sendKwOverviewProgress();
  markJustScrapeRunning(keyword, "KWOverview");

  // skipSearch keeps the tab where it is; an empty database keeps the content
  // script off the country dropdown.
  await triggerKwOverviewScrape({ keyword, rowNumber: 0 }, 0, true, "");
}

// Keyword Magic: the table as filtered and sorted on screen, no row cap.
async function justScrapeKeywordMagic(tabId, keyword) {
  lastRunType = "keywordmagic";
  isKeywordMagicRunning = true;
  keywordMagicQueue = [];
  keywordMagicTotalCount = 1;
  keywordMagicCompletedCount = 0;
  keywordMagicActiveTabId = tabId;

  setStatus("Running Keyword Magic Tool");
  sendKeywordMagicProgress();
  markJustScrapeRunning(keyword, "KeywordMagic");

  keywordMagicActiveTimeout = setTimeout(() => {
    keywordMagicActiveTimeout = null;
    sendLog("[Just Scrape] No response from the Keyword Magic page in time.");
    keywordMagicCompletedCount += 1;
    sendKeywordMagicProgress();
    siteStatus[keyword] = {
      status: "timeout",
      countryCount: 0,
      type: "KeywordMagic",
      rowNumber: 0,
    };
    chrome.storage.local.set({ siteStatus });
    startNextKeywordMagic();
  }, justScrapeTimeoutMs());

  const delivered = await sendToReportTab(
    tabId,
    ["pager.js", "country_select.js", "keywordmagic_content.js"],
    {
      // Walk the table's pages (pageLimit 0 = all of them).
      walkPages: true,
      pageLimit: justScrapePageLimit,
      type: "RUN_KEYWORD_MAGIC",
      keyword,
      rowNumber: 0,
      // No country and no top-country walk: read the database on screen.
      country: "",
      topCountry: false,
      countryCount: 1,
      // 0 means "no limit" to the content script.
      kwPerCountry: 0,
      skipSearch: true,
    }
  );

  if (!delivered) {
    clearTimeout(keywordMagicActiveTimeout);
    keywordMagicActiveTimeout = null;
    keywordMagicCompletedCount += 1;
    sendKeywordMagicProgress();
    await startNextKeywordMagic();
  }
}

// Keyword Gap: the comparison the user already ran, on whichever result tab
// (Missing / Weak / Strong ...) is open.
async function justScrapeKeywordGap(tabId, subject) {
  lastRunType = "keywordgap";
  isKeywordGapRunning = true;
  keywordGapQueue = [];
  keywordGapTotalCount = 1;
  keywordGapCompletedCount = 0;
  keywordGapActiveTabId = tabId;

  setStatus("Running Keyword Gap");
  sendKeywordGapProgress();
  markJustScrapeRunning(subject, "KeywordGap");

  keywordGapActiveTimeout = setTimeout(() => {
    keywordGapActiveTimeout = null;
    sendLog("[Just Scrape] No response from the Keyword Gap page in time.");
    keywordGapCompletedCount += 1;
    sendKeywordGapProgress();
    siteStatus[subject] = {
      status: "timeout",
      countryCount: 0,
      type: "KeywordGap",
      rowNumber: 0,
    };
    chrome.storage.local.set({ siteStatus });
    startNextKeywordGap();
  }, justScrapeTimeoutMs());

  const delivered = await sendToReportTab(tabId, ["pager.js", "keywordgap_content.js"], {
    type: "RUN_KEYWORD_GAP",
    ourUrl: subject,
    competitors: [],
    rowNumber: 0,
    justScrape: true,
    pageLimit: justScrapePageLimit,
  });

  if (!delivered) {
    clearTimeout(keywordGapActiveTimeout);
    keywordGapActiveTimeout = null;
    keywordGapCompletedCount += 1;
    sendKeywordGapProgress();
    await startNextKeywordGap();
  }
}

// ========== STOP FUNCTION ==========
function stopAllProcesses() {
  sendLog("[STOP] Stop button clicked - stopping all processes immediately");
  stopRequested = true;

  // Stop Semrush
  if (isSemrushRunning) {
    isSemrushRunning = false;
    isRunning = false;
    sendLog("[STOP] Semrush scraping stopped.");

    if (semrushActiveTabId) {
      chrome.tabs
        .sendMessage(semrushActiveTabId, { type: "STOP_SCRAPING" })
        .catch(() => { });
    }

    if (semrushActiveTimeout) {
      clearTimeout(semrushActiveTimeout);
      semrushActiveTimeout = null;
      activeTimeout = null;
    }
  }

  // Stop Keyword Gap
  if (isKeywordGapRunning) {
    isKeywordGapRunning = false;
    sendLog("[STOP] Keyword Gap scraping stopped.");

    if (keywordGapActiveTabId) {
      chrome.tabs
        .sendMessage(keywordGapActiveTabId, { type: "STOP_SCRAPING" })
        .catch(() => { });
    }

    if (keywordGapActiveTimeout) {
      clearTimeout(keywordGapActiveTimeout);
      keywordGapActiveTimeout = null;
    }
  }

  // Stop Keyword Magic Tool
  if (isKeywordMagicRunning) {
    isKeywordMagicRunning = false;
    sendLog("[STOP] Keyword Magic Tool scraping stopped.");

    if (keywordMagicActiveTabId) {
      chrome.tabs
        .sendMessage(keywordMagicActiveTabId, { type: "STOP_SCRAPING" })
        .catch(() => { });
    }

    if (keywordMagicActiveTimeout) {
      clearTimeout(keywordMagicActiveTimeout);
      keywordMagicActiveTimeout = null;
    }
  }

  // Stop KW Overview
  if (isKwOverviewRunning) {
    isKwOverviewRunning = false;
    sendLog("[STOP] KW Overview scraping stopped.");

    // Keep whatever databases were already read for the keyword in flight.
    if (kwOverviewPending) {
      kwOverviewPending.rows.forEach((r) => kwOverviewResults.push(r));
      chrome.storage.local.set({ kwOverviewData: kwOverviewResults });
      kwOverviewPending = null;
    }

    if (kwOverviewActiveTabId) {
      chrome.tabs
        .sendMessage(kwOverviewActiveTabId, { type: "STOP_SCRAPING" })
        .catch(() => { });
    }

    if (kwOverviewActiveTimeout) {
      clearTimeout(kwOverviewActiveTimeout);
      kwOverviewActiveTimeout = null;
    }
  }

  // Stop Top Pages
  if (isTopPagesRunning) {
    isTopPagesRunning = false;
    topPagesCurrentItem = null;
    sendLog("[STOP] Top Pages scraping stopped.");

    if (topPagesActiveTabId) {
      chrome.tabs
        .sendMessage(topPagesActiveTabId, { type: "STOP_SCRAPING" })
        .catch(() => { });
    }

    if (topPagesActiveTimeout) {
      clearTimeout(topPagesActiveTimeout);
      topPagesActiveTimeout = null;
    }
  }

  // Stop Just Scrape (generic page reader)
  justScrapeTopPagesFallback = null;
  if (isGenericRunning) {
    isGenericRunning = false;
    sendLog("[STOP] Just Scrape stopped.");
    if (genericActiveTabId) {
      chrome.tabs
        .sendMessage(genericActiveTabId, { type: "STOP_SCRAPING" })
        .catch(() => { });
    }
    genericActiveTabId = null;
    if (genericActiveTimeout) {
      clearTimeout(genericActiveTimeout);
      genericActiveTimeout = null;
    }
    chrome.action.setBadgeText({ text: "" });
  }

  setStatus("Stopped");
  if (lastRunType === "keywordgap") {
    sendKeywordGapProgress();
  } else if (lastRunType === "keywordmagic") {
    sendKeywordMagicProgress();
  } else if (lastRunType === "kwoverview") {
    sendKwOverviewProgress();
  } else if (lastRunType === "toppages") {
    sendTopPagesProgress();
  } else {
    sendProgress();
  }

  // Reset live status after a brief delay
  setTimeout(() => {
    chrome.runtime
      .sendMessage({ type: "SEMRUSH_STATUS_UPDATE", status: "Ready to start" })
      .catch(() => { });
  }, 500);
}


// Function to load CSV URLs from input.csv.csv
async function loadCsvUrls() {
  try {
    // This would need to be implemented to read the CSV file
    // For now, return empty array as fallback
    return [];
  } catch (error) {
    console.error("Error loading CSV URLs:", error);
    return [];
  }
}

function sendLog(message) {
  chrome.runtime.sendMessage({ type: "LOG", message }).catch(() => { });
}

function setStatus(status) {
  uiState.status = status;
  chrome.storage.local.set({ uiState });
  chrome.runtime.sendMessage({ type: "STATUS", status }).catch(() => { });
}

function sendProgress(currentSite = "", countryCount = 0, totalCountries = 0) {
  // Use Semrush counts
  let completed = semrushCompletedCount;
  let total = semrushTotalCount;
  let percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  uiState.progress = {
    completed: completed,
    total: total,
    percentage,
  };
  chrome.storage.local.set({ uiState });
  chrome.runtime
    .sendMessage({
      type: "PROGRESS",
      completed: completed,
      total: total,
      percentage: percentage,
    })
    .catch(() => { });

  // Send total input count for segmented progress bar
  chrome.runtime
    .sendMessage({
      type: "TOTAL_INPUT_COUNT",
      count: total,
    })
    .catch(() => { });

  if (isSemrushRunning) {
    let badgeText = `${completed}/${total}`;
    if (currentSite && countryCount > 0) {
      badgeText = `${countryCount}/${totalCountries}`;
    }
    chrome.action.setBadgeText({ text: badgeText });
    chrome.action.setBadgeBackgroundColor({ color: "#007bff" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

async function triggerScrapeInActiveTab(siteObj, retryCount = 0) {
  if (!isSemrushRunning || stopRequested) {
    sendLog(
      `[triggerScrapeInActiveTab] Aborted (isSemrushRunning=${isSemrushRunning}, stopRequested=${stopRequested}).`
    );
    return;
  }

  if (!semrushActiveTabId) {
    const [currentActive] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    semrushActiveTabId = currentActive?.id || null;
    activeTabId = semrushActiveTabId; // legacy
  }
  if (!semrushActiveTabId) {
    sendLog(
      "No active tab to run scrape. Open the SEMrush Positions tab and try again."
    );
    return;
  }

  // The working tab must already hold a signed-in SEMrush session.
  let tab = await chrome.tabs.get(semrushActiveTabId);
  if (isLoginPage(tab.url)) {
    sendLog(
      "SEMrush session is signed out. Sign in in that tab, then press Start again."
    );
    return;
  }

  const { settings } = await chrome.storage.local.get("settings");
  const isDomainOverview = currentScrapeMode === "domainoverview";
  const isDomainOverviewFull = currentScrapeMode === "domainoverviewfull";
  const isOverview = isOverviewMode(currentScrapeMode);
  const overviewPeriod = settings?.overviewPeriod || "6M";
  const useTopPage = !isOverview && !!settings?.organicTopPageEnabled;

  // Guard: ensure we are on the correct Semrush page for the selected sub-mode.
  tab = await chrome.tabs.get(semrushActiveTabId);
  if (useTopPage || isOverview) {
    if (!tab.url.includes("analytics/overview")) {
      sendLog(
        `[Domain Overview Guard] Not on Domain Overview. Navigating... (${tab.url})`
      );
      await navigateAndWaitForLoad(
        semrushActiveTabId,
        rebaseUrlToOrigin(SEMRUSH_DOMAIN_OVERVIEW_BOOTSTRAP_URL, tab.url),
        "analytics/overview"
      );
    }
  } else {
    if (!tab.url.includes("analytics/organic/positions")) {
      sendLog(
        `[Organic Guard] Not on Positions page. Navigating to Positions... (${tab.url})`
      );
      await navigateAndWaitForLoad(
        semrushActiveTabId,
        rebaseUrlToOrigin(SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL, tab.url),
        "analytics/organic/positions"
      );
    }
  }

  const maxRetries = 3;
  sendLog(
    `Scraping in current tab for: ${siteObj.url || siteObj.keyword} (Keyword: ${siteObj.keyword
    }) (City: ${siteObj.city}) (attempt ${retryCount + 1}/${maxRetries + 1})`
  );

  // Reduce chances of duplicate content-script injections (sendMessage can fail during SPA transitions).
  await waitForContentScriptReady(semrushActiveTabId, 6);
  if (!isSemrushRunning || stopRequested) {
    sendLog(
      `[triggerScrapeInActiveTab] Aborting before RUN_SCRAPE (isSemrushRunning=${isSemrushRunning}, stopRequested=${stopRequested}).`
    );
    return;
  }

  // Add safety timeout - if no response in 5 minutes, move to next
  semrushActiveTimeout = setTimeout(() => {
    sendLog(
      `[SAFETY_TIMEOUT] No response for ${siteObj.keyword} after 5 minutes. Moving to next keyword.`
    );
    semrushCompletedCount += 1;
    completedCount = semrushCompletedCount; // legacy
    sendProgress();
    semrushTabRotationDue = true;
    siteStatus[siteObj.keyword] = {
      status: "timeout",
      countryCount: 0,
      totalCountries: semrushCountriesPerSite,
      type: "Semrush",
    };
    chrome.storage.local.set({ siteStatus });
    semrushActiveTimeout = null;
    activeTimeout = null; // legacy
    scheduleStartNextSemrush(2000);
  }, 5 * 60 * 1000); // 5 minutes

  activeTimeout = semrushActiveTimeout; // legacy

  const siteKey = siteObj.url || siteObj.keyword;
  const city = siteObj.city || "Unknown";

  const failSemrushSite = (errorMessage) => {
    // Clear timeout since we're handling the error
    if (semrushActiveTimeout) {
      clearTimeout(semrushActiveTimeout);
      semrushActiveTimeout = null;
      activeTimeout = null; // legacy
    }

    sendLog(`ERROR for ${siteKey} (City: ${city}): ${errorMessage}`);
    sendLog(`Skipping ${siteKey} and moving to next keyword...`);

    semrushCompletedCount += 1;
    completedCount = semrushCompletedCount; // legacy
    sendProgress();
    semrushTabRotationDue = true;

    const rowNum = rowNumberMap[siteKey] || 0;
    siteStatus[siteKey] = {
      status: "error",
      countryCount: 0,
      totalCountries: semrushCountriesPerSite,
      type: "Semrush",
      rowNumber: rowNum,
      errorReason: errorMessage || "Unknown error",
    };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site: siteKey,
      status: "error",
      countryCount: 0,
      totalCountries: semrushCountriesPerSite,
      statusType: "Semrush",
      rowNumber: rowNum,
      errorReason: errorMessage || "Unknown error",
    });

    scheduleStartNextSemrush(3000);
  };

  const sendWithOptionalInject = async (payload) => {
    try {
      return await chrome.tabs.sendMessage(semrushActiveTabId, payload);
    } catch (e) {
      await chrome.scripting.executeScript({
        target: { tabId: semrushActiveTabId },
        files: ["content.js"],
      });
      await sleep(1000);
      return await chrome.tabs.sendMessage(semrushActiveTabId, payload);
    }
  };

  try {
    if (!isSemrushRunning || stopRequested) {
      if (semrushActiveTimeout) {
        clearTimeout(semrushActiveTimeout);
        semrushActiveTimeout = null;
        activeTimeout = null; // legacy
      }
      sendLog("[triggerScrapeInActiveTab] Aborted before sendMessage (Stop/Not running).");
      return;
    }

    if (isDomainOverviewFull) {
      // Domain Overview (metrics only): a single Worldwide scrape per URL (no country
      // loop / no keywords). Content returns a DOMAIN_OVERVIEW_FULL_RESULT (which
      // advances the queue), or SCRAPE_ERROR on failure.
      await sendWithOptionalInject({
        type: "RUN_DOMAIN_OVERVIEW_FULL",
        site: siteKey,
        keyword: siteObj.keyword,
        city,
        period: overviewPeriod,
      });
    } else if (isDomainOverview) {
      // URL Overview mode: a single scrape per URL (no country loop / pagination).
      // The content script returns metrics + Top Organic Keywords via a
      // DOMAIN_OVERVIEW_RESULT message (which advances the queue), or SCRAPE_ERROR on failure.
      await sendWithOptionalInject({
        type: "RUN_DOMAIN_OVERVIEW",
        site: siteKey,
        keyword: siteObj.keyword,
        city,
        period: overviewPeriod,
      });
    } else if (useTopPage) {
      const overviewResp = await sendWithOptionalInject({
        type: "RUN_TOP_PAGE_OVERVIEW",
        site: siteKey,
        keyword: siteObj.keyword,
        city,
      });

      if (!overviewResp?.success || !overviewResp?.countryName) {
        failSemrushSite(
          overviewResp?.error ||
            "Could not detect top country from Domain Overview"
        );
        return;
      }

      const tabAfterOverview = await chrome.tabs.get(semrushActiveTabId);

      // Always go to Organic Research -> Positions (not Domain Overview's Organic Rankings view).
      // The country will be selected in the Positions UI by the content script.
      const dbFromOverview =
        extractSemrushDbFromUrl(overviewResp.positionsUrl) ||
        String(overviewResp.countryCode2 || "")
          .trim()
          .toLowerCase();
      const targetPositionsUrl = buildOrganicPositionsUrl(
        tabAfterOverview?.url || SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL,
        siteKey,
        dbFromOverview || "us"
      );

      sendLog(
        `[Top page] Detected top country "${overviewResp.countryName}". Navigating to Organic Rankings (Positions)...`
      );

      await navigateAndWaitForLoad(
        semrushActiveTabId,
        targetPositionsUrl,
        "analytics/organic/positions"
      );

      await waitForContentScriptReady(semrushActiveTabId, 6);
      if (!isSemrushRunning || stopRequested) return;

      await sendWithOptionalInject({
        type: "RUN_TOP_PAGE_POSITIONS",
        site: siteKey,
        keyword: siteObj.keyword,
        city,
        countryName: overviewResp.countryName || "",
      });
    } else {
      await sendWithOptionalInject({
        type: "RUN_SCRAPE",
        site: siteKey,
        keyword: siteObj.keyword,
        city,
      });
    }
  } catch (err) {
    if (retryCount < maxRetries) {
      sendLog(`Retrying scrape for ${siteObj.keyword} in 2 seconds...`);
      await sleep(2000);
      return triggerScrapeInActiveTab(siteObj, retryCount + 1);
    }

    sendLog(
      `Failed to communicate with the SEMrush tab after ${maxRetries + 1
      } attempts. Make sure the correct page is open.`
    );
    failSemrushSite(err?.message || String(err));
  }
}

async function startNext() {
  sendLog(`[startNext] isRunning=${isRunning}, queue.length=${queue.length}`);
  if (!isRunning || stopRequested) {
    // MODIFY THIS LINE
    if (stopRequested) {
      // ADD THESE LINES
      sendLog("[startNext] Stop requested by user.");
    }
    return;
  }
  if (queue.length === 0) {
    sendLog("[startNext] Queue empty, finishing run.");
    sendLog("All keywords processed. Preparing CSV...");
    setStatus("Completed");
    sendProgress();

    if (results.length > 0) {
      sendLog(`Scraping completed! Found ${results.length} keyword entries.`);
      sendLog("CSV will be downloaded automatically...");
      await exportCSV();
    } else {
      sendLog(
        "No data was collected. Please check your keywords and try again."
      );
    }

    isRunning = false;
    sendProgress();
    return;
  }
  const nextSiteObj = queue.shift();
  sendLog(
    `[startNext] Processing: ${nextSiteObj.url || nextSiteObj.keyword
    } (Keyword: ${nextSiteObj.keyword}) (City: ${nextSiteObj.city})`
  );
  sendProgress(nextSiteObj.keyword, 0, 20); // Changed from 5 to 20 to show progress through all countries
  await triggerScrapeInActiveTab(nextSiteObj);
}
async function exportCSV() {
  try {
    if (results.length === 0) {
      sendLog("No data to export. Run the scraper first to collect data.");
      return;
    }

    sendLog(`Exporting ${results.length} rows to CSV...`);

    // HEADER FORMAT: type, keyword, search_volume, country, position, traffic, url, input
    const header = [
      "type",
      "keyword",
      "search_volume",
      "country",
      "position",
      "traffic",
      "url",
      "input",
    ];
    const lines = [header.join(",")];

    results.forEach((row) => {
      if (!row?.keyword) return;

      const safe = [
        row.type || "semrush", // type
        row.keyword, // keyword
        row.search_volume || row.volume || "N/A", // search_volume
        row.country || "Unknown", // country
        row.position || "N/A", // position
        row.traffic || "N/A", // traffic
        row.url || "N/A", // url
        row.input || row.site || "N/A", // input (formerly exact_url)
      ].map((v) => {
        const s = String(v ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    });

    await downloadCsv(
      lines.join("\n"),
      `Organic Rankings data ${localStamp()}.csv`,
      "Organic Rankings CSV"
    );
    sendLog(`Total rows exported: ${results.length}`);
  } catch (error) {
    sendLog(`Error exporting CSV: ${error.message}`);
    console.error("CSV export error:", error);
  }
}

async function exportSingleCSV(city, site, rows) {
  try {
    if (!rows || rows.length === 0) return;

    const cityFolder = city || "Unknown";
    sendLog(`Creating folder for city: ${cityFolder}`);

    // HEADER FORMAT: type, keyword, search_volume, country, position, traffic, url, input
    const header = [
      "type",
      "keyword",
      "search_volume",
      "country",
      "position",
      "traffic",
      "url",
      "input",
    ];
    const lines = [header.join(",")];

    rows.forEach((r) => {
      if (!r?.keyword) return;
      const safe = [
        r.type || "semrush", // type
        r.keyword, // keyword
        r.search_volume || r.volume || "N/A", // search_volume
        r.country || "Unknown", // country
        r.position || "N/A", // position
        r.traffic || "N/A", // traffic
        r.url || "N/A", // url
        r.input || site || "N/A", // input (formerly exact_url)
      ].map((v) => {
        const s = String(v ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    });

    // Sanitize city name for folder creation - remove special chars but keep spaces initially
    let safeCity = (cityFolder || "Unknown")
      .replace(/[^a-zA-Z0-9_\s-]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!safeCity) safeCity = "Unknown";

    let safeSite = (site || "")
      .replace(/https?:\/\//, "")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!safeSite) safeSite = "site";

    // Chrome creates the folders under Downloads/ on its own.
    sendLog(`Saving to folder: output/${safeCity}/`);
    await downloadCsv(
      lines.join("\n"),
      `output/${safeCity}/${safeSite}_${localStamp()}.csv`,
      "Per-site CSV"
    );
  } catch (error) {
    sendLog(`Error exporting per-site CSV: ${error.message}`);
    console.error("Per-site CSV export error:", error);
  }
}

// ===== Domain Overview CSV export (WIDE format) =====
// One row per URL. Top Organic Keywords are spread across columns:
//   input, cited_pages, organic_traffic, organic_keywords,
//   Keyword 1, Position, Volume, Traffic, Keyword 2, Position, Volume, Traffic, ...
const DOMAIN_OVERVIEW_BASE_HEADER = [
  "input",
  "cited_pages",
  "organic_traffic",
  "organic_keywords",
];

function escapeCsvValue(v) {
  const s = String(v ?? "").replace(/"/g, '""');
  return /[",\n]/.test(s) ? `"${s}"` : s;
}

// Largest number of top keywords across all records (drives the column count).
function domainOverviewMaxKeywords(records) {
  let max = 0;
  (records || []).forEach((r) => {
    const n = Array.isArray(r.top_keywords) ? r.top_keywords.length : 0;
    if (n > max) max = n;
  });
  return max;
}

// Build the header for a given max keyword count:
//   ..., Keyword 1, Position, Volume, Traffic, Keyword 2, Position, Volume, Traffic, ...
function domainOverviewHeader(maxKw) {
  const h = [...DOMAIN_OVERVIEW_BASE_HEADER];
  for (let i = 1; i <= maxKw; i++) {
    h.push(`Keyword ${i}`, "Position", "Volume", "Traffic");
  }
  return h;
}

// Turn one record into a single wide CSV row.
function domainOverviewRecordToWideRow(rec, maxKw) {
  const row = [
    rec.input || rec.site || "N/A",
    rec.cited_pages || "N/A",
    rec.organic_traffic || "N/A",
    rec.organic_keywords || "N/A",
  ];
  const top = Array.isArray(rec.top_keywords) ? rec.top_keywords : [];
  for (let i = 0; i < maxKw; i++) {
    const k = top[i];
    row.push(
      k ? k.keyword || "" : "",
      k ? k.position || "" : "",
      k ? k.volume || "" : "",
      k ? k.traffic || "" : ""
    );
  }
  return row;
}

async function exportDomainOverviewCSV() {
  try {
    if (domainOverviewResults.length === 0) {
      sendLog("No Domain Overview data to export. Run the scraper first.");
      return;
    }

    const maxKw = Math.max(1, domainOverviewMaxKeywords(domainOverviewResults));
    const lines = [domainOverviewHeader(maxKw).map(escapeCsvValue).join(",")];
    domainOverviewResults.forEach((rec) => {
      lines.push(domainOverviewRecordToWideRow(rec, maxKw).map(escapeCsvValue).join(","));
    });

    // This mode is labelled "URL Overview" in the popup's mode dropdown.
    await downloadCsv(
      lines.join("\n"),
      `URL Overview data ${localStamp()}.csv`,
      "URL Overview CSV"
    );
    sendLog(`Total domains exported: ${domainOverviewResults.length}`);
  } catch (error) {
    sendLog(`Error exporting Domain Overview CSV: ${error.message}`);
    console.error("Domain Overview CSV export error:", error);
  }
}

// ===== Domain Overview (metrics-only) CSV export =====
// One row per URL. No Top Organic Keywords. Columns:
//   input, ai_visibility, cited_pages, authority_score,
//   organic_traffic, organic_traffic_trend, organic_keywords, organic_keywords_trend
const DOMAIN_OVERVIEW_FULL_HEADER = [
  "input",
  "ai_visibility",
  "cited_pages",
  "authority_score",
  "organic_traffic",
  "organic_traffic_trend",
  "organic_keywords",
  "organic_keywords_trend",
];

function domainOverviewFullRecordToRow(rec) {
  return [
    rec.input || rec.site || "N/A",
    rec.ai_visibility || "N/A",
    rec.cited_pages || "N/A",
    rec.authority_score || "N/A",
    rec.organic_traffic || "N/A",
    rec.organic_traffic_trend || "",
    rec.organic_keywords || "N/A",
    rec.organic_keywords_trend || "",
  ];
}

async function exportDomainOverviewFullCSV() {
  try {
    if (domainOverviewFullResults.length === 0) {
      sendLog("No Domain Overview data to export. Run the scraper first.");
      return;
    }

    const lines = [DOMAIN_OVERVIEW_FULL_HEADER.map(escapeCsvValue).join(",")];
    domainOverviewFullResults.forEach((rec) => {
      lines.push(domainOverviewFullRecordToRow(rec).map(escapeCsvValue).join(","));
    });

    await downloadCsv(
      lines.join("\n"),
      `Domain Overview data ${localStamp()}.csv`,
      "Domain Overview CSV"
    );
    sendLog(`Total domains exported: ${domainOverviewFullResults.length}`);
  } catch (error) {
    sendLog(`Error exporting Domain Overview CSV: ${error.message}`);
    console.error("Domain Overview (metrics) CSV export error:", error);
  }
}

async function exportDomainOverviewSingleCSV(city, site, rec) {
  try {
    if (!rec) return;

    const top = Array.isArray(rec.top_keywords) ? rec.top_keywords : [];
    const maxKw = Math.max(1, top.length);
    const lines = [domainOverviewHeader(maxKw).map(escapeCsvValue).join(",")];
    lines.push(domainOverviewRecordToWideRow(rec, maxKw).map(escapeCsvValue).join(","));

    let safeCity = (city || "Unknown")
      .replace(/[^a-zA-Z0-9_\s-]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!safeCity) safeCity = "Unknown";

    let safeSite = (site || "")
      .replace(/https?:\/\//, "")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!safeSite) safeSite = "site";

    await downloadCsv(
      lines.join("\n"),
      `domain_overview/${safeCity}/${safeSite}_${localStamp()}.csv`,
      "Per-site Domain Overview CSV"
    );
  } catch (error) {
    sendLog(`Error exporting per-site Domain Overview CSV: ${error.message}`);
    console.error("Per-site Domain Overview CSV export error:", error);
  }
}

async function exportReport() {
  try {
    sendLog("Generating report...");

    // Get all input links from settings
    const { settings } = await chrome.storage.local.get("settings");
    const allSites = Array.isArray(settings?.urls) ? settings.urls : [];

    // Use siteStatus for processed links
    const statusMap = siteStatus || {};
    const header = ["Links", "Status", "Country"];
    const lines = [header.join(",")];

    for (const site of allSites) {
      let status = "Not Started";
      let countryCount = 0;
      let totalCountries = 20; // Changed from 5 to 20 to reflect actual maximum countries processed
      if (statusMap[site]) {
        status = statusMap[site].status === "complete" ? "Complete" : "Error";
        countryCount = statusMap[site].countryCount || 0;
      }
      const countryInfo = `${countryCount}/${totalCountries}`;
      const safe = [site, status, countryInfo].map((v) => {
        const s = String(v ?? "").replace(/"/g, '""');
        return /[",\n]/.test(s) ? `"${s}"` : s;
      });
      lines.push(safe.join(","));
    }

    await downloadCsv(
      lines.join("\n"),
      `Semrush report ${localStamp()}.csv`,
      "Report"
    );
    sendLog(`Total sites in report: ${allSites.length}`);
  } catch (error) {
    sendLog(`Error exporting report: ${error.message}`);
    console.error("Report export error:", error);
  }
}


chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // ========== START SEMRUSH ONLY ==========
  if (msg.type === "START_SEMRUSH") {
    (async () => {
      const { settings } = await chrome.storage.local.get("settings");
      let startRow = 1;
      let endRow = 0;
      if (
        settings &&
        typeof settings.startRow === "number"
      ) {
        startRow = settings.startRow;
      }
      if (
        settings &&
        typeof settings.endRow === "number" &&
        settings.endRow > 0
      ) {
        endRow = settings.endRow;
      }
      // Note: Auto-adjustment of startRow/endRow happens inside startSemrushScraping
      await startSemrushScraping(startRow, endRow);
    })();
    // Respond right away so the popup's await sendMessage resolves cleanly
    // (avoids "message channel closed before a response was received").
    sendResponse({ started: true });
    return true;
  }

  // ========== START JUST SCRAPE ==========
  if (msg.type === "START_JUST_SCRAPE") {
    (async () => {
      await startJustScrape();
    })();
    sendResponse({ started: true });
    return true;
  }

  // ========== START KEYWORD GAP ==========
  if (msg.type === "START_KEYWORD_GAP") {
    (async () => {
      await startKeywordGapScraping();
    })();
    return true;
  }

  // ========== KEYWORD GAP RESULT ==========
  if (msg.type === "KEYWORD_GAP_RESULT") {
    (async () => {
      const { ourUrl, rows, rowNumber } = msg;

      if (Array.isArray(rows)) {
        rows.forEach((r) => {
          keywordGapResults.push({
            keyword: r.keyword,
            volume: r.volume,
            kd: r.kd || "",
            ourUrl: ourUrl,
          });
        });
      }

      chrome.storage.local.set({ keywordGapData: keywordGapResults });
      broadcastMessage({
        type: "DATA_UPDATE",
        count: keywordGapResults.length,
        sample: keywordGapResults.slice(-5),
      });

      // Update status
      const status = rows && rows.length > 0 ? "complete" : "error";
      siteStatus[ourUrl] = {
        status,
        countryCount: rows ? rows.length : 0,
        type: "KeywordGap",
        rowNumber,
      };
      chrome.storage.local.set({ siteStatus });
      broadcastMessage({
        type: "SITE_STATUS",
        site: ourUrl,
        status,
        countryCount: rows ? rows.length : 0,
        statusType: "KeywordGap",
        rowNumber,
      });

      keywordGapCompletedCount += 1;
      sendKeywordGapProgress();
      sendLog(
        `[KEYWORD_GAP_RESULT] Completed for ${ourUrl}. Found ${rows ? rows.length : 0} keywords.`
      );
      setTimeout(() => startNextKeywordGap(), 1000);
    })();
    return true;
  }

  // ========== KEYWORD GAP ERROR ==========
  if (msg.type === "KEYWORD_GAP_ERROR") {
    const { ourUrl, error, rowNumber } = msg;

    if (keywordGapActiveTimeout) {
      clearTimeout(keywordGapActiveTimeout);
      keywordGapActiveTimeout = null;
    }

    sendLog(`Keyword Gap ERROR for ${ourUrl}: ${error}`);

    keywordGapCompletedCount += 1;
    sendKeywordGapProgress();

    siteStatus[ourUrl] = {
      status: "error",
      countryCount: 0,
      type: "KeywordGap",
      rowNumber,
    };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site: ourUrl,
      status: "error",
      countryCount: 0,
      statusType: "KeywordGap",
      rowNumber,
    });

    setTimeout(() => startNextKeywordGap(), 2000);
  }

  // ========== START KEYWORD MAGIC ==========
  if (msg.type === "START_KEYWORD_MAGIC") {
    (async () => {
      await startKeywordMagicScraping();
    })();
    return true;
  }

  // ========== KEYWORD MAGIC PAGE RESULT (stores the scraped first page) ==========
  if (msg.type === "KEYWORD_MAGIC_PAGE_RESULT") {
    const { keyword, country, rows, rowNumber } = msg;

    sendLog(
      `[KeywordMagic] ${keyword} - ${country}: Found ${rows ? rows.length : 0} keywords`
    );

    if (Array.isArray(rows)) {
      rows.forEach((r) => {
        keywordMagicResults.push({
          searchKeyword: keyword,
          country: r.country || country || "Unknown",
          keyword: r.keyword,
          volume: r.volume,
          kd: r.kd || "",
        });
      });
    }

    chrome.storage.local.set({ keywordMagicData: keywordMagicResults });
    broadcastMessage({
      type: "DATA_UPDATE",
      count: keywordMagicResults.length,
      sample: keywordMagicResults.slice(-5),
    });

    siteStatus[keyword] = {
      status: "running",
      countryCount: 1,
      totalCountries: 1,
      currentCountry: country,
      keywordCount: keywordMagicResults.filter((r) => r.searchKeyword === keyword).length,
      type: "KeywordMagic",
      rowNumber,
    };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site: keyword,
      status: "running",
      countryCount: 1,
      totalCountries: 1,
      currentCountry: country,
      keywordCount: keywordMagicResults.filter((r) => r.searchKeyword === keyword).length,
      statusType: "KeywordMagic",
      rowNumber,
    });

    return true;
  }

  // ========== KEYWORD MAGIC RESULT (Final) ==========
  if (msg.type === "KEYWORD_MAGIC_RESULT") {
    (async () => {
      const { keyword, rows, rowNumber, country } = msg;

      if (keywordMagicActiveTimeout) {
        clearTimeout(keywordMagicActiveTimeout);
        keywordMagicActiveTimeout = null;
      }

      // Rows were already stored by KEYWORD_MAGIC_PAGE_RESULT — this is the
      // completion signal for the keyword.
      chrome.storage.local.set({ keywordMagicData: keywordMagicResults });
      broadcastMessage({
        type: "DATA_UPDATE",
        count: keywordMagicResults.length,
        sample: keywordMagicResults.slice(-5),
      });

      const status = rows && rows.length > 0 ? "complete" : "error";
      siteStatus[keyword] = {
        status,
        countryCount: 1,
        totalCountries: 1,
        currentCountry: country || "",
        keywordCount: rows ? rows.length : 0,
        type: "KeywordMagic",
        rowNumber,
        errorReason: status === "error" ? "No rows found on the first page" : "",
      };
      chrome.storage.local.set({ siteStatus });
      broadcastMessage({
        type: "SITE_STATUS",
        site: keyword,
        status,
        countryCount: 1,
        totalCountries: 1,
        currentCountry: country || "",
        keywordCount: rows ? rows.length : 0,
        statusType: "KeywordMagic",
        rowNumber,
        errorReason: status === "error" ? "No rows found on the first page" : "",
      });

      keywordMagicCompletedCount += 1;
      sendKeywordMagicProgress();
      sendLog(
        `[KEYWORD_MAGIC_RESULT] Completed for ${keyword}. Found ${rows ? rows.length : 0} keywords (${country || "Unknown"}).`
      );
      setTimeout(() => startNextKeywordMagic(), 300);
    })();
    return true;
  }

  // ========== KEYWORD MAGIC ERROR ==========
  if (msg.type === "KEYWORD_MAGIC_ERROR") {
    const { keyword, error, rowNumber } = msg;

    if (keywordMagicActiveTimeout) {
      clearTimeout(keywordMagicActiveTimeout);
      keywordMagicActiveTimeout = null;
    }

    sendLog(`Keyword Magic ERROR for ${keyword}: ${error}`);

    keywordMagicCompletedCount += 1;
    sendKeywordMagicProgress();

    siteStatus[keyword] = {
      status: "error",
      countryCount: 0,
      type: "KeywordMagic",
      rowNumber,
    };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site: keyword,
      status: "error",
      countryCount: 0,
      statusType: "KeywordMagic",
      rowNumber,
    });

    setTimeout(() => startNextKeywordMagic(), 500); // Reduced from 2000ms
  }


  // ========== START TOP PAGES ==========
  if (msg.type === "START_TOP_PAGES") {
    (async () => {
      await startTopPagesScraping();
    })();
    return true;
  }

  // ========== TOP PAGES PAGE RESULT (rows streamed while paginating) ==========
  if (msg.type === "TOP_PAGES_PAGE_RESULT") {
    const { domain, rows, rowNumber, db } = msg;
    const country = semrushDbName(db) || db || "Unknown";

    sendLog(`[TopPages] ${domain} - ${country}: +${rows ? rows.length : 0} pages`);

    if (Array.isArray(rows)) {
      rows.forEach((r) => {
        topPagesResults.push({
          domain,
          country,
          url: r.url,
          traffic: r.traffic,
          refDomains: r.refDomains,
          topKeyword: r.topKeyword,
        });
      });
    }

    chrome.storage.local.set({ topPagesData: topPagesResults });
    broadcastMessage({
      type: "DATA_UPDATE",
      count: topPagesResults.length,
      sample: topPagesResults.slice(-5),
    });

    const pageCount = topPagesResults.filter((r) => r.domain === domain).length;
    siteStatus[domain] = {
      status: "running",
      countryCount: 1,
      totalCountries: 1,
      currentCountry: country,
      keywordCount: pageCount,
      type: "TopPages",
      rowNumber,
    };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site: domain,
      status: "running",
      countryCount: 1,
      totalCountries: 1,
      currentCountry: country,
      keywordCount: pageCount,
      statusType: "TopPages",
      rowNumber,
    });

    return true;
  }

  // ========== TOP PAGES RESULT (Final) ==========
  if (msg.type === "TOP_PAGES_RESULT") {
    (async () => {
      const { domain, rows, rowNumber, db } = msg;
      const country = semrushDbName(db) || db || "Unknown";

      if (topPagesActiveTimeout) {
        clearTimeout(topPagesActiveTimeout);
        topPagesActiveTimeout = null;
      }

      // Just Scrape that came back empty: let the generic reader try the page.
      if (!(rows && rows.length) && (await fallBackToGeneric(domain, "no rows read"))) return;
      justScrapeTopPagesFallback = null;

      // Rows already landed via TOP_PAGES_PAGE_RESULT — this is the completion
      // signal for the domain.
      chrome.storage.local.set({ topPagesData: topPagesResults });
      broadcastMessage({
        type: "DATA_UPDATE",
        count: topPagesResults.length,
        sample: topPagesResults.slice(-5),
      });

      const status = rows && rows.length > 0 ? "complete" : "error";
      const statusPayload = {
        status,
        countryCount: 1,
        totalCountries: 1,
        currentCountry: country,
        keywordCount: rows ? rows.length : 0,
        type: "TopPages",
        rowNumber,
        errorReason: status === "error" ? "No pages found in the Top Pages table" : "",
      };
      siteStatus[domain] = statusPayload;
      chrome.storage.local.set({ siteStatus });
      broadcastMessage({
        type: "SITE_STATUS",
        site: domain,
        ...statusPayload,
        statusType: "TopPages",
      });

      topPagesCurrentItem = null;
      topPagesCompletedCount += 1;
      sendTopPagesProgress();
      sendLog(
        `[TOP_PAGES_RESULT] Completed for ${domain}. Found ${rows ? rows.length : 0} pages (${country}).`
      );
      setTimeout(() => startNextTopPages(), 300);
    })();
    return true;
  }

  // ========== TOP PAGES ERROR ==========
  if (msg.type === "TOP_PAGES_ERROR") {
    const { domain, error, rowNumber } = msg;

    if (topPagesActiveTimeout) {
      clearTimeout(topPagesActiveTimeout);
      topPagesActiveTimeout = null;
    }

    if (justScrapeTopPagesFallback && justScrapeTopPagesFallback.domain === domain) {
      fallBackToGeneric(domain, error);
      return true;
    }

    sendLog(`Top Pages ERROR for ${domain}: ${error}`);

    topPagesCurrentItem = null;
    topPagesCompletedCount += 1;
    sendTopPagesProgress();

    siteStatus[domain] = {
      status: "error",
      countryCount: 0,
      type: "TopPages",
      rowNumber,
      errorReason: error || "",
    };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site: domain,
      status: "error",
      countryCount: 0,
      statusType: "TopPages",
      rowNumber,
      errorReason: error || "",
    });

    setTimeout(() => startNextTopPages(), 500);
  }

  // ========== TOP PAGES CONTENT SCRIPT (RE)LOADED ==========
  // Typing into the page's search box can navigate the tab, which kills the
  // scrape that was running in the old document. The fresh content script says
  // hello here, and the domain in flight is handed to it again — this time the
  // page is already on the right report, so it goes straight to reading rows.
  if (msg.type === "TOP_PAGES_READY") {
    if (isTopPagesRunning && !stopRequested && topPagesCurrentItem && topPagesDispatched) {
      if (topPagesResumes >= 2) {
        sendLog(`[TopPages] Not resuming ${topPagesCurrentItem.domain} again (resume limit reached).`);
        return true;
      }
      topPagesResumes += 1;
      const item = topPagesCurrentItem;
      const tabId = sender?.tab?.id;
      sendLog(`[TopPages] Page reloaded mid-run — resuming ${item.domain}.`);
      (async () => {
        if (tabId) topPagesActiveTabId = tabId;
        const options = await getTopPagesOptions();
        await sleep(800);
        chrome.tabs
          .sendMessage(topPagesActiveTabId, topPagesPayloadFor(item, options))
          .catch(() => { });
      })();
    }
    return true;
  }

  // ========== START KW OVERVIEW ==========
  if (msg.type === "START_KW_OVERVIEW") {
    (async () => {
      await startKwOverviewScraping();
    })();
    return true;
  }

  // ========== KW OVERVIEW RESULT ==========
  if (msg.type === "KW_OVERVIEW_RESULT") {
    (async () => {
      const { keyword, row, rows, rowNumber, topCountries, currentDb } = msg;

      if (kwOverviewActiveTimeout) {
        clearTimeout(kwOverviewActiveTimeout);
        kwOverviewActiveTimeout = null;
      }

      // One row per page load; older builds sent a single `row`. Accept both.
      const resultRows = Array.isArray(rows)
        ? rows.filter((r) => r && typeof r === "object")
        : row && typeof row === "object"
        ? [row]
        : [];

      const pending = kwOverviewPending;
      if (!pending || pending.keyword !== keyword) {
        // Unsolicited result (a stale tab, or a retry that outlived its
        // keyword) — bank the rows rather than dropping them, but do not touch
        // the queue.
        resultRows.forEach((r) => kwOverviewResults.push(r));
        chrome.storage.local.set({ kwOverviewData: kwOverviewResults });
        sendLog(`[KW_OVERVIEW_RESULT] Ignoring out-of-band result for "${keyword}".`);
        return;
      }

      // One row per database. A pass that could not reach the database it was
      // sent for re-reads the one already captured, and exporting the same
      // country three times reads as three countries' worth of data.
      for (const resultRow of resultRows) {
        const name = String(resultRow?.country || "").trim();
        if (name && name !== "Unknown" && pending.rows.some((r) => r.country === name)) {
          sendLog(
            `[KWOverview] Dropping a duplicate ${name} row for "${keyword}" — that database switch did not take.`
          );
          continue;
        }
        pending.rows.push(resultRow);
      }

      // First pass of a top-country run: the Global Volume list tells us which
      // databases to visit, and each is then loaded through its own ?db= URL.
      if (pending.discover && !pending.discovered) {
        pending.discovered = true;

        const wanted = [];
        for (const entry of Array.isArray(topCountries) ? topCountries : []) {
          const code = semrushDbCode(entry);
          if (!code) {
            sendLog(`[KWOverview] "${entry}" is not a Semrush database — skipping it.`);
            continue;
          }
          if (!wanted.includes(code)) wanted.push(code);
        }

        const targets = wanted.slice(0, pending.countryCount);
        const here = semrushDbCode(currentDb);

        if (targets.length === 0) {
          sendLog(
            `[KWOverview] No usable Global Volume ranking for "${keyword}" — keeping the loaded database only.`
          );
          pending.totalCountries = 1;
        } else if (here && targets.includes(here)) {
          // The discovery load happened to be one of the wanted databases.
          pending.remainingDbs = targets.filter((c) => c !== here);
          pending.totalCountries = targets.length;
          sendLog(
            `[KWOverview] Top ${targets.length} database(s) for "${keyword}": ${targets.join(", ")} (already on ${here}).`
          );
        } else {
          // Discovery ran on a database nobody asked for — its row is not part
          // of the requested top-N, so drop it.
          pending.rows = pending.rows.filter((r) => !resultRows.includes(r));
          pending.remainingDbs = targets;
          pending.totalCountries = targets.length;
          sendLog(
            `[KWOverview] Top ${targets.length} database(s) for "${keyword}": ${targets.join(", ")}.`
          );
        }
      }

      if (pending.remainingDbs.length > 0 && isKwOverviewRunning && !stopRequested) {
        setTimeout(() => runNextKwOverviewPass(), 150);
        return;
      }

      finishKwOverviewKeyword();
    })();
    return true;
  }

  // ========== KW OVERVIEW ERROR ==========
  if (msg.type === "KW_OVERVIEW_ERROR") {
    (async () => {
      const { keyword, error, rowNumber, code } = msg;

      if (kwOverviewActiveTimeout) {
        clearTimeout(kwOverviewActiveTimeout);
        kwOverviewActiveTimeout = null;
      }

      // The search bar wasn't usable — retry this keyword once via direct URL.
      if (code === "NO_SEARCHBAR" && !kwOverviewNavRetried[keyword] && isKwOverviewRunning && !stopRequested) {
        kwOverviewNavRetried[keyword] = true;
        const navigated = await retryKwOverviewViaNavigation({ keyword, rowNumber });
        if (navigated) return;
      }

      sendLog(`KW Overview ERROR for ${keyword}: ${error}`);

      const pending = kwOverviewPending;
      if (pending && pending.keyword === keyword) {
        pending.lastError = error || "Scrape failed";

        // One database failing should not cost the keyword the others — in
        // top-country mode the remaining ones are still worth reading.
        if (pending.remainingDbs.length > 0 && isKwOverviewRunning && !stopRequested) {
          sendLog(`[KWOverview] Moving on to the next database for "${keyword}".`);
          setTimeout(() => runNextKwOverviewPass(), 500);
          return;
        }

        finishKwOverviewKeyword(pending.rows.length > 0 ? "" : "error");
        return;
      }

      kwOverviewCompletedCount += 1;
      sendKwOverviewProgress();

      siteStatus[keyword] = {
        status: "error",
        countryCount: 0,
        totalCountries: 1,
        type: "KWOverview",
        rowNumber,
        errorReason: error || "Scrape failed",
      };
      chrome.storage.local.set({ siteStatus });
      broadcastMessage({
        type: "SITE_STATUS",
        site: keyword,
        status: "error",
        countryCount: 0,
        totalCountries: 1,
        statusType: "KWOverview",
        rowNumber,
        errorReason: error || "Scrape failed",
      });

      setTimeout(() => startNextKwOverview(), 500);
    })();
    return true;
  }

  // ========== STOP ALL ==========
  if (msg.type === "STOP_RUN") {
    stopAllProcesses();
  }

  // ========== LEGACY START_RUN (maps to START_SEMRUSH) ==========
  if (msg.type === "START_RUN") {
    (async () => {
      const { settings } = await chrome.storage.local.get("settings");
      let startRow = 1;
      let endRow = 0;
      if (
        settings &&
        typeof settings.startRow === "number"
      ) {
        startRow = settings.startRow;
      }
      if (
        settings &&
        typeof settings.endRow === "number" &&
        settings.endRow > 0
      ) {
        endRow = settings.endRow;
      }
      // Note: Auto-adjustment of startRow/endRow happens inside startSemrushScraping
      await startSemrushScraping(startRow, endRow);
    })();
    sendResponse({ started: true });
    return true;
  }
  if (msg.type === "DOMAIN_OVERVIEW_RESULT") {
    (async () => {
      const site = msg.site;
      const city = msg.city || "Unknown";
      const data = msg.data || {};

      // Clear the safety timeout — we got a result.
      if (semrushActiveTimeout) {
        clearTimeout(semrushActiveTimeout);
        semrushActiveTimeout = null;
        activeTimeout = null; // legacy
      }

      const topKeywords = Array.isArray(data.topKeywords) ? data.topKeywords : [];
      const record = {
        site,
        input: site,
        cited_pages: data.citedPages || "N/A",
        organic_traffic: data.organicTraffic || "N/A",
        organic_keywords: data.organicKeywords || "N/A",
        top_keywords: topKeywords,
      };

      // Replace any prior record for the same site (e.g. on retry), else append.
      const existingIdx = domainOverviewResults.findIndex((r) => r.site === site);
      if (existingIdx >= 0) {
        domainOverviewResults[existingIdx] = record;
      } else {
        domainOverviewResults.push(record);
      }
      chrome.storage.local.set({ domainOverviewData: domainOverviewResults });

      broadcastMessage({
        type: "DATA_UPDATE",
        count: domainOverviewResults.length,
        sample: domainOverviewResults.slice(-5),
      });

      // Accumulate only — a single combined CSV is written at the end of the run
      // (and on demand via the Download button). No per-URL files.
      sendLog(
        `Domain Overview for ${site}: cited=${record.cited_pages}, traffic=${record.organic_traffic}, kws=${record.organic_keywords}, top=${topKeywords.length}`
      );

      const rowNum = rowNumberMap[site] || 0;
      siteStatus[site] = {
        status: "complete",
        countryCount: 1,
        totalCountries: 1,
        type: "Semrush",
        rowNumber: rowNum,
      };
      chrome.storage.local.set({ siteStatus });
      broadcastMessage({
        type: "SITE_STATUS",
        site,
        status: "complete",
        countryCount: 1,
        totalCountries: 1,
        statusType: "Semrush",
        rowNumber: rowNum,
      });

      semrushCompletedCount += 1;
      completedCount = semrushCompletedCount; // legacy
      sendProgress();
      sendLog(
        `[DOMAIN_OVERVIEW_RESULT] Completed for ${site}. Calling startNextSemrush in 3s...`
      );
      semrushTabRotationDue = true;
      scheduleStartNextSemrush(3000);
    })();
    return true;
  }
  if (msg.type === "DOMAIN_OVERVIEW_FULL_RESULT") {
    (async () => {
      const site = msg.site;
      const data = msg.data || {};

      // Clear the safety timeout — we got a result.
      if (semrushActiveTimeout) {
        clearTimeout(semrushActiveTimeout);
        semrushActiveTimeout = null;
        activeTimeout = null; // legacy
      }

      const record = {
        site,
        input: site,
        ai_visibility: data.aiVisibility || "N/A",
        cited_pages: data.citedPages || "N/A",
        authority_score: data.authorityScore || "N/A",
        organic_traffic: data.organicTraffic || "N/A",
        organic_traffic_trend: data.organicTrafficTrend || "",
        organic_keywords: data.organicKeywords || "N/A",
        organic_keywords_trend: data.organicKeywordsTrend || "",
      };

      // Replace any prior record for the same site (e.g. on retry), else append.
      const existingIdx = domainOverviewFullResults.findIndex(
        (r) => r.site === site
      );
      if (existingIdx >= 0) {
        domainOverviewFullResults[existingIdx] = record;
      } else {
        domainOverviewFullResults.push(record);
      }
      chrome.storage.local.set({ domainOverviewFullData: domainOverviewFullResults });

      broadcastMessage({
        type: "DATA_UPDATE",
        count: domainOverviewFullResults.length,
        sample: domainOverviewFullResults.slice(-5),
      });

      sendLog(
        `Domain Overview for ${site}: AI=${record.ai_visibility}, cited=${record.cited_pages}, AS=${record.authority_score}, traffic=${record.organic_traffic} (${record.organic_traffic_trend || "-"}), kws=${record.organic_keywords} (${record.organic_keywords_trend || "-"})`
      );

      const rowNum = rowNumberMap[site] || 0;
      siteStatus[site] = {
        status: "complete",
        countryCount: 1,
        totalCountries: 1,
        type: "Semrush",
        rowNumber: rowNum,
      };
      chrome.storage.local.set({ siteStatus });
      broadcastMessage({
        type: "SITE_STATUS",
        site,
        status: "complete",
        countryCount: 1,
        totalCountries: 1,
        statusType: "Semrush",
        rowNumber: rowNum,
      });

      semrushCompletedCount += 1;
      completedCount = semrushCompletedCount; // legacy
      sendProgress();
      sendLog(
        `[DOMAIN_OVERVIEW_FULL_RESULT] Completed for ${site}. Calling startNextSemrush in 3s...`
      );
      semrushTabRotationDue = true;
      scheduleStartNextSemrush(3000);
    })();
    return true;
  }
  if (msg.type === "SCRAPE_RESULT") {
    (async () => {
      const site = msg.site;
      const city = msg.city || "Unknown";
      const isPartial = msg.isPartial || false;
      const countryName = msg.countryName || "Unknown";

      // Don't clear siteResults for partial updates
      if (!isPartial) {
        siteResults = [];
      }

      if (Array.isArray(msg.rows)) {
        msg.rows.forEach((r) => {
          const rowWithSite = { site, city, ...r };
          semrushResults.push(rowWithSite);
          results = semrushResults; // legacy sync
          siteResults.push(rowWithSite);
        });
      }
      chrome.storage.local.set({ scrapedData: semrushResults });
      const sampleData = semrushResults.slice(-5);
      broadcastMessage({
        type: "DATA_UPDATE",
        count: semrushResults.length,
        sample: sampleData,
      });

      // Export per-country CSV immediately
      if (siteResults.length > 0) {
        sendLog(
          `Downloading CSV for ${site} - ${countryName} (City: ${city})...`
        );
        await exportSingleCSV(city, site, siteResults);
        sendLog(`CSV download complete for ${site} - ${countryName}`);

        // Calculate total countries processed so far for this site
        const allSiteResults = semrushResults.filter((r) => r.site === site);
        const totalCountryCount = new Set(allSiteResults.map((r) => r.country)).size;

        // Update status for both partial and final updates
        const currentStatus = isPartial ? "running" : (siteResults.length > 0 ? "complete" : "error");
        const rowNum = rowNumberMap[site] || 0;

        siteStatus[site] = {
          status: currentStatus,
          countryCount: totalCountryCount,
          totalCountries: semrushCountriesPerSite,
          type: "Semrush",
          rowNumber: rowNum,
        };
        chrome.storage.local.set({ siteStatus });
        broadcastMessage({
          type: "SITE_STATUS",
          site,
          status: currentStatus,
          countryCount: totalCountryCount,
          totalCountries: semrushCountriesPerSite,
          statusType: "Semrush",
          rowNumber: rowNum,
        });
      }

      // Only proceed to next if not partial
      if (!isPartial) {
        semrushCompletedCount += 1;
        completedCount = semrushCompletedCount; // legacy sync
        sendProgress();
        sendLog(
          `[SCRAPE_RESULT] Completed for ${site}. Calling startNextSemrush in 1s...`
        );
        semrushTabRotationDue = true;
        siteResults = [];
        scheduleStartNextSemrush(1000);
      } else {
        // For partial updates, clear siteResults after export
        siteResults = [];
      }
    })();
    return true;
  }
  if (msg.type === "SCRAPE_COMPLETE") {
    const site = msg.site;
    const city = msg.city || "Unknown";

    // Clear any active timeout since we got completion
    if (semrushActiveTimeout) {
      clearTimeout(semrushActiveTimeout);
      semrushActiveTimeout = null;
      activeTimeout = null; // legacy
    }

    sendLog(`[SCRAPE_COMPLETE] All countries processed for ${site}`);

    // Update final status
    const relevantResults = semrushResults.filter((r) => r.site === site);
    const countryCount = new Set(relevantResults.map((r) => r.country)).size;

    const finalStatus = relevantResults.length > 0 ? "complete" : "error";

    const rowNum = rowNumberMap[site] || 0;
    siteStatus[site] = {
      status: finalStatus,
      countryCount: relevantResults.length > 0 ? countryCount : 0,
      totalCountries: semrushCountriesPerSite,
      type: "Semrush",
      rowNumber: rowNum,
    };
    chrome.storage.local.set({ siteStatus });

    sendLog(
      `[SCRAPE_COMPLETE] Setting status to ${finalStatus} for ${site} with ${countryCount} countries`
    );

    broadcastMessage({
      type: "SITE_STATUS",
      site,
      status: finalStatus,
      countryCount: relevantResults.length > 0 ? countryCount : 0,
      totalCountries: semrushCountriesPerSite,
      statusType: "Semrush",
      rowNumber: rowNum,
    });

    semrushCompletedCount += 1;
    completedCount = semrushCompletedCount; // legacy
    sendProgress();
    sendLog(
      `[SCRAPE_COMPLETE] Completed ${semrushCompletedCount}/${semrushTotalCount} keywords. Calling startNextSemrush in 1s...`
    );
    semrushTabRotationDue = true;
    scheduleStartNextSemrush(1000);

    return true;
  }
  if (msg.type === "COUNTRY_PROGRESS") {
    sendProgress(msg.site, msg.countryCount, semrushCountriesPerSite);
  }
  if (msg.type === "SCRAPE_ERROR") {
    // Handle scraping errors gracefully
    const site = msg.site;
    const city = msg.city || "Unknown";
    const error = msg.error;

    // Clear any active timeout since we got an error response
    if (semrushActiveTimeout) {
      clearTimeout(semrushActiveTimeout);
      semrushActiveTimeout = null;
      activeTimeout = null; // legacy
    }

    sendLog(`ERROR for ${site} (City: ${city}): ${error}`);
    sendLog(`Skipping ${site} and moving to next keyword...`);

    // Still count as completed to avoid getting stuck
    semrushCompletedCount += 1;
    completedCount = semrushCompletedCount; // legacy
    sendProgress();

    // Mark as error and notify UI
    const rowNum = rowNumberMap[site] || 0;
    const errorReason = String(error || "Unknown error").substring(0, 50);
    siteStatus[site] = { status: "error", countryCount: 0, totalCountries: semrushCountriesPerSite, type: "Semrush", rowNumber: rowNum, errorReason };
    chrome.storage.local.set({ siteStatus });
    broadcastMessage({
      type: "SITE_STATUS",
      site,
      status: "error",
      countryCount: 0,
      totalCountries: semrushCountriesPerSite,
      statusType: "Semrush",
      rowNumber: rowNum,
      errorReason,
    });

    // Wait a bit longer before next to give SEMrush time to recover
    sendLog(
      `[SCRAPE_ERROR] Error for ${site}. Completed ${semrushCompletedCount}/${semrushTotalCount} keywords. Calling startNextSemrush in 3s...`
    );
    semrushTabRotationDue = true;
    scheduleStartNextSemrush(3000);
  }
  if (msg.type === "DOWNLOAD_CSV") {
    (async () => {
      // Download Semrush data if available
      if (semrushResults.length > 0) {
        await exportCSV();
        sendLog(`Downloaded Semrush data: ${semrushResults.length} entries`);
      } else {
        sendLog("No data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_DOMAIN_OVERVIEW_CSV") {
    (async () => {
      if (domainOverviewResults.length > 0) {
        await exportDomainOverviewCSV();
        sendLog(`Downloaded URL Overview data: ${domainOverviewResults.length} domains`);
      } else {
        sendLog("No URL Overview data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_DOMAIN_OVERVIEW_FULL_CSV") {
    (async () => {
      if (domainOverviewFullResults.length > 0) {
        await exportDomainOverviewFullCSV();
        sendLog(`Downloaded Domain Overview data: ${domainOverviewFullResults.length} domains`);
      } else {
        sendLog("No Domain Overview data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_KEYWORD_GAP_CSV") {
    (async () => {
      // Download Keyword Gap data if available
      if (keywordGapResults.length > 0) {
        await exportKeywordGapCSV();
        sendLog(`Downloaded Keyword Gap data: ${keywordGapResults.length} entries`);
      } else {
        sendLog("No Keyword Gap data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_KEYWORD_MAGIC_CSV") {
    (async () => {
      // Download Keyword Magic data if available
      if (keywordMagicResults.length > 0) {
        await exportKeywordMagicCSV();
        sendLog(`Downloaded Keyword Magic data: ${keywordMagicResults.length} entries`);
      } else {
        sendLog("No Keyword Magic data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_KW_OVERVIEW_CSV") {
    (async () => {
      // Download KW Overview data if available
      if (kwOverviewResults.length > 0) {
        await exportKwOverviewCSV();
        sendLog(`Downloaded KW Overview data: ${kwOverviewResults.length} entries`);
      } else {
        sendLog("No KW Overview data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_JUST_SCRAPE_CSV") {
    (async () => {
      if (justScrapeGenericResults.length > 0) {
        await exportJustScrapeCSV(justScrapeGenericResults, "all pages");
      } else {
        sendLog("No Just Scrape data available to download. Please run scraping first.");
      }
    })();
  }

  // ========== JUST SCRAPE (generic page reader) RESULT ==========
  if (msg.type === "JUST_SCRAPE_GENERIC_RESULT") {
    (async () => {
      if (!isGenericRunning) return; // stopped meanwhile
      const subject = msg.subject || "Current page";
      const block = {
        subject,
        pageTitle: msg.pageTitle || "",
        pageUrl: msg.pageUrl || "",
        headers: Array.isArray(msg.headers) ? msg.headers : [],
        rows: Array.isArray(msg.rows) ? msg.rows : [],
        scrapedAt: new Date().toISOString(),
      };

      if (block.rows.length === 0) {
        sendLog(`[Just Scrape] The table on this page had no rows.`);
        setGenericSiteStatus(subject, "error", 0, "No rows in the page's table");
        finishGenericRun("Just Scrape found no data");
        return;
      }

      justScrapeGenericResults.push(block);
      await chrome.storage.local.set({ justScrapeData: justScrapeGenericResults });
      const total = justScrapeGenericResults.reduce((n, b) => n + b.rows.length, 0);
      broadcastMessage({ type: "DATA_UPDATE", count: total, sample: [] });

      sendLog(
        `[Just Scrape] Read ${block.rows.length} rows (${block.headers.length} columns, ${msg.pages || 1} page(s)) from "${block.pageTitle || subject}".`
      );
      setGenericSiteStatus(subject, "complete", block.rows.length);

      // This run's file holds this page only; Download gives every page kept.
      await exportJustScrapeCSV([block], block.pageTitle || subject);
      finishGenericRun("Just Scrape Completed");
    })();
    return true;
  }

  if (msg.type === "JUST_SCRAPE_GENERIC_ERROR") {
    if (isGenericRunning) {
      const subject = msg.subject || "Current page";
      sendLog(`[Just Scrape] ERROR: ${msg.error || "unknown"}`);
      setGenericSiteStatus(subject, "error", 0, String(msg.error || "").slice(0, 50));
      finishGenericRun("Just Scrape failed");
    }
    return true;
  }

  if (msg.type === "DOWNLOAD_TOP_PAGES_CSV") {
    (async () => {
      if (topPagesResults.length > 0) {
        await exportTopPagesCSV();
        sendLog(`Downloaded Top Pages data: ${topPagesResults.length} entries`);
      } else {
        sendLog("No Top Pages data available to download. Please run scraping first.");
      }
    })();
  }
  if (msg.type === "DOWNLOAD_REPORT") {
    exportReport();
  }
  if (msg.type === "CLEAR_FETCHED_URLS_ONLY") {
    (async () => {
      try {
        // Get current URLs and settings
        const { settings, uiState: currentUiState } =
          await chrome.storage.local.get(["settings", "uiState"]);
        const currentUrls = currentUiState?.urls || settings?.urls || [];

        // Load CSV URLs to preserve them
        const csvUrls = await loadCsvUrls();

        // Update UI state with only CSV URLs
        uiState.urls = csvUrls;
        uiState.progress = {
          completed: 0,
          total: csvUrls.length,
          percentage: 0,
        };
        uiState.status = "Idle";
        totalCount = csvUrls.length;
        completedCount = 0;

        // Update settings with only CSV URLs
        const updatedSettings = { ...settings, urls: csvUrls };
        await chrome.storage.local.set({ settings: updatedSettings });
        await chrome.storage.local.set({ uiState });

        chrome.runtime
          .sendMessage({
            type: "PROGRESS",
            completed: 0,
            total: csvUrls.length,
            percentage: 0,
          })
          .catch(() => { });
        chrome.action.setBadgeText({ text: "" });
        sendLog(`Cleared fetched URLs. Preserved ${csvUrls.length} CSV URLs.`);

        sendResponse({ success: true, csvUrlCount: csvUrls.length });
      } catch (error) {
        sendLog(`Error clearing fetched URLs: ${error.message}`);
        sendResponse({ success: false, error: error.message });
      }
    })();
    return true;
  }
  if (msg.type === "CLEAR_SCRAPED_DATA") {
    (async () => {
      // Clear all scraped data for all modes
      results = [];
      semrushResults = [];
      domainOverviewResults = [];
      domainOverviewFullResults = [];
      keywordGapResults = [];
      keywordMagicResults = [];
      kwOverviewResults = [];
      topPagesResults = [];
      justScrapeGenericResults = [];
      siteStatus = {};
      rowNumberMap = {};

      // Also clear the INPUT list. Without this, the old input count (e.g. 42)
      // persists in semrushInputs/settings.urls and the popup never re-seeds from
      // the current input.csv (it only seeds when the list is empty). After this
      // clear the popup re-seeds, so INPUT reflects input.csv / a freshly loaded CSV.
      uiState.urls = [];
      if (uiState.progress) uiState.progress.total = 0;
      totalCount = 0;

      await chrome.storage.local.remove([
        "scrapedData",
        "domainOverviewData",
        "domainOverviewFullData",
        "keywordGapData",
        "keywordMagicData",
        "kwOverviewData",
        "topPagesData",
        "justScrapeData",
        "siteStatus",
        "rowNumberMap",
        "semrushInputs",
      ]);
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({
        settings: { ...(settings || {}), urls: [] },
        uiState,
      });

      broadcastMessage({ type: "DATA_UPDATE", count: 0, sample: [] });
      broadcastMessage({ type: "SITE_STATUS_CLEAR" });
      sendLog("All scraped data and inputs cleared.");
      sendResponse({ success: true });
    })();
    return true;
  }
  if (msg.type === "GET_UI_STATE") {
    // ADD: Ensure URL count is accurate
    if (uiState.urls && Array.isArray(uiState.urls)) {
      uiState.progress.total = uiState.urls.length;
      console.log(`[GET_UI_STATE] Returning ${uiState.urls.length} URLs`);
    }
    sendResponse(uiState);
    return true;
  }
  // ========== SHARED INPUT CSV (kws + Urls in one file) ==========
  // Routes each column to the storage the modes already read from, so the mode
  // selected in the popup picks up the column it needs:
  //   kws  -> Keyword Magic Tool + KW Overview
  //   Urls -> Organic Rankings + URL Overview + Domain Overview
  // A column that's absent/empty leaves its bucket untouched, so a keywords-only
  // file doesn't wipe a previously loaded URL list (and vice versa).
  if (msg.type === "SET_INPUT_CSV") {
    (async () => {
      try {
        const keywords = Array.isArray(msg.keywords) ? msg.keywords.filter(Boolean) : [];
        const rawUrls = Array.isArray(msg.urls) ? msg.urls.filter(Boolean) : [];

        // URL modes expect { city, keyword, url } records.
        const urlObjects = rawUrls.map((url) => ({
          city: "Unknown",
          keyword: url,
          url,
        }));

        if (urlObjects.length > 0) {
          const { settings } = await chrome.storage.local.get("settings");
          uiState.urls = urlObjects;
          uiState.progress = {
            completed: 0,
            total: urlObjects.length,
            percentage: 0,
          };
          totalCount = urlObjects.length;
          completedCount = 0;
          await chrome.storage.local.set({
            settings: { ...(settings || {}), urls: urlObjects },
            semrushInputs: urlObjects,
            uiState,
          });
        }

        if (keywords.length > 0) {
          await chrome.storage.local.set({
            keywordMagicKeywords: keywords,
            kwOverviewKeywords: keywords,
          });
        }

        sendLog(
          `[InputCSV] Loaded ${keywords.length} keywords and ${urlObjects.length} URLs from the shared input CSV.`
        );

        sendResponse({
          success: true,
          keywordCount: keywords.length,
          urlCount: urlObjects.length,
        });
      } catch (error) {
        sendLog(`[InputCSV] Error saving input CSV: ${error.message}`);
        sendResponse({ success: false, error: error.message });
      }
    })();
    return true;
  }

  if (msg.type === "CHECK_STOP_STATUS") {
    sendResponse({ stopRequested: stopRequested });
    return true;
  }

  // Check if any scraping process is running (for login control)
  if (msg.type === "CHECK_RUNNING_STATUS") {
    sendResponse({
      isRunning:
        isSemrushRunning ||
        isKeywordGapRunning ||
        isKeywordMagicRunning ||
        isKwOverviewRunning ||
        isTopPagesRunning ||
        isGenericRunning,
      isSemrushRunning,
      isKeywordGapRunning,
      isKeywordMagicRunning,
      isKwOverviewRunning,
      isTopPagesRunning,
      // Just Scrape borrows one of the machineries above (or runs the generic
      // reader), so it is "running" exactly while that one is.
      isJustScrapeRunning:
        isGenericRunning ||
        (!!justScrapeKind &&
          (isSemrushRunning ||
            isKeywordGapRunning ||
            isKeywordMagicRunning ||
            isKwOverviewRunning ||
            isTopPagesRunning)),
    });
    return true;
  }

  // ========== UPDATE EXTENSION BADGE ==========
  if (msg.type === "UPDATE_BADGE") {
    const text = msg.text || "";
    const color = msg.color || "#10b981";

    chrome.action.setBadgeText({ text });
    chrome.action.setBadgeBackgroundColor({ color });
    return true;
  }

  // ========== RETRY FAILED ITEMS ==========
  if (msg.type === "RETRY_FAILED_ITEMS") {
    (async () => {
      const rows = msg.rows || [];
      if (rows.length === 0) return;

      const { settings } = await chrome.storage.local.get("settings");
      const mode = settings?.scrapeMode || "organic";

      // Clear error status for items being retried
      for (const row of rows) {
        for (const [site, data] of Object.entries(siteStatus)) {
          if (data.rowNumber === row) {
            delete siteStatus[site];
          }
        }
      }
      await chrome.storage.local.set({ siteStatus });
      broadcastMessage({ type: "SITE_STATUS_CLEAR" });

      // Re-run scraping for the failed items
      if (mode === "organic" || isOverviewMode(mode)) {
        // For organic / overview modes, we filter the URLs by row number
        const allUrls = settings?.urls || [];
        const filteredUrls = allUrls.filter((_, index) => {
          const rowNum = index + 2; // CSV row = array index + 2
          return rows.includes(rowNum);
        }).map((item, index) => ({
          ...item,
          rowNumber: rows[index]
        }));

        if (filteredUrls.length > 0) {
          // Temporarily override settings with just the failed items
          currentScrapeMode = isOverviewMode(mode) ? mode : "organic";
          const isOverview = isOverviewMode(currentScrapeMode);
          lastRunType = "semrush";
          semrushQueue = filteredUrls;
          queue = semrushQueue; // legacy
          semrushTotalCount = filteredUrls.length;
          semrushCompletedCount = 0;
          semrushCountriesPerSite = isOverview
            ? 1
            : (settings?.organicExactCountryEnabled || settings?.organicTopPageEnabled ? 1 : 20);
          isSemrushRunning = true;
          isRunning = true; // legacy
          stopRequested = false;

          // Rebuild row map for the retried items
          rowNumberMap = {};
          semrushQueue.forEach((item) => {
            const key = item.url || item.keyword;
            rowNumberMap[key] = item.rowNumber;
          });
          chrome.storage.local.set({ rowNumberMap });

          setStatus("Retrying failed items...");
          sendProgress();

          // Bootstrap a fresh authenticated SEMrush tab, then process the queue.
          try {
            const bootstrapUrl = isOverview
              ? SEMRUSH_DOMAIN_OVERVIEW_BOOTSTRAP_URL
              : SEMRUSH_ORGANIC_POSITIONS_BOOTSTRAP_URL;
            const expectedPattern = isOverview
              ? "analytics/overview"
              : "analytics/organic/positions";
            // Reuse an open mirror tab if there is one (required for the
            // 1clkaccess.store fallback, which the login portal can't reach).
            const existingRetry = await findExistingSemrushTab();
            if (existingRetry?.id) {
              await chrome.tabs.update(existingRetry.id, { active: true }).catch(() => { });
              await navigateAndWaitForLoad(
                existingRetry.id,
                rebaseUrlToOrigin(bootstrapUrl, existingRetry.url),
                expectedPattern
              );
              semrushActiveTabId = existingRetry.id;
            } else {
              semrushActiveTabId = await openSemrushTabAndNavigate(
                bootstrapUrl,
                expectedPattern
              );
            }
            activeTabId = semrushActiveTabId; // legacy
            startNextSemrush();
          } catch (e) {
            sendLog(`Retry failed to prepare SEMrush tab: ${e?.message || String(e)}`);
            isSemrushRunning = false;
            isRunning = false;
          }
        }
      }
    })();
    return true;
  }

  // ========== BROADCAST TOTAL INPUT COUNT ==========
  if (msg.type === "GET_TOTAL_INPUT_COUNT") {
    (async () => {
      const { settings, semrushInputs, ourWebsiteUrls, keywordMagicKeywords, kwOverviewKeywords } =
        await chrome.storage.local.get([
          "settings", "semrushInputs", "ourWebsiteUrls", "keywordMagicKeywords", "kwOverviewKeywords"
        ]);
      const mode = settings?.scrapeMode || "organic";
      let count = 0;

      if (mode === "keywordgap") {
        count = Array.isArray(ourWebsiteUrls) ? ourWebsiteUrls.length : 0;
      } else if (mode === "keywordmagic") {
        count = Array.isArray(keywordMagicKeywords) ? keywordMagicKeywords.length : 0;
      } else if (mode === "kwoverview") {
        count = Array.isArray(kwOverviewKeywords) ? kwOverviewKeywords.length : 0;
      } else if (mode === "toppages") {
        // One run per site, so repeated pages of the same domain count once.
        count = new Set(
          (Array.isArray(semrushInputs) ? semrushInputs : [])
            .map((i) => toRootDomainInput(i?.url || i?.keyword))
            .filter(Boolean)
        ).size;
      } else {
        count = Array.isArray(semrushInputs) ? semrushInputs.length : 0;
      }

      sendResponse({ count });
    })();
    return true;
  }

  // Handle auto-start after home page redirect
  if (msg.type === "HOME_REDIRECT_READY") {
    sendLog(
      "Received HOME_REDIRECT_READY (ignored). Scraping only starts when the user presses Start."
    );
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === semrushActiveTabId) {
    semrushActiveTabId = null;
    activeTabId = null; // legacy
  }
  if (tabId === kwOverviewActiveTabId) {
    kwOverviewActiveTabId = null;
  }
  if (tabId === topPagesActiveTabId) {
    topPagesActiveTabId = null;
  }
  // The page being read is gone, so the generic run can never report back.
  if (tabId === genericActiveTabId && isGenericRunning) {
    sendLog("[Just Scrape] The tab was closed mid-run.");
    finishGenericRun("Just Scrape stopped (tab closed)");
  }
});
