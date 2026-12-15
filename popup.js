// DOM Elements
const statusEl = document.getElementById("status");
const clearBtn = document.getElementById("clearBtn");
const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const progressBar = document.getElementById("progressBar");
const progressCountEl = document.getElementById("progressCount");
const downloadBtn = document.getElementById("downloadBtn");
const clearScrapedBtn = document.getElementById("clearScrapedBtn");
const semrushInputCount = document.getElementById("semrushInputCount");
const semrushDoneCount = document.getElementById("semrushDoneCount");
const semrushStoredCount = document.getElementById("semrushStoredCount");
const semrushErrorCount = document.getElementById("semrushErrorCount");
const liveStatusHeader = document.getElementById("liveStatusHeader");
const startRowInput = document.getElementById("startRowInput");
const endRowInput = document.getElementById("endRowInput");
const toggleStatusBtn = document.getElementById("toggleStatusBtn");
const statusTableScroll = document.getElementById("statusTableScroll");
const statusTableHeader = document.getElementById("statusTableHeader");

// Segmented Progress Elements
const segmentDone = document.getElementById("segmentDone");
const segmentError = document.getElementById("segmentError");
const segmentPending = document.getElementById("segmentPending");

// Error Log Elements
const errorLogContainer = document.getElementById("errorLogContainer");
const errorLogCount = document.getElementById("errorLogCount");
const errorLogTableBody = document.getElementById("errorLogTableBody");
const errorLogScroll = document.getElementById("errorLogScroll");
const toggleErrorLogBtn = document.getElementById("toggleErrorLogBtn");
const errorLogHeader = document.getElementById("errorLogHeader");
const retryFailedBtn = document.getElementById("retryFailedBtn");

// Notification Elements
const enableNotifications = document.getElementById("enableNotifications");

// Keyword Gap Mode Elements
const scrapeMode = document.getElementById("scrapeMode");
// Shared Input CSV Elements (kws + Urls in one file)
const inputCsvRow = document.getElementById("inputCsvRow");
const inputCsvInput = document.getElementById("inputCsvInput");
const loadInputCsvBtn = document.getElementById("loadInputCsvBtn");
const inputCsvKwCount = document.getElementById("inputCsvKwCount");
const inputCsvUrlCount = document.getElementById("inputCsvUrlCount");
const keywordGapCsvRow = document.getElementById("keywordGapCsvRow");
const reloadKeywordGapBtn = document.getElementById("reloadKeywordGapBtn");
const ourWebsiteCount = document.getElementById("ourWebsiteCount");
const competitorsCount = document.getElementById("competitorsCount");

// Keyword Magic / KW Overview: Specific Country Elements
const kwCountryRow = document.getElementById("kwCountryRow");
const kwCountryToggle = document.getElementById("kwCountryToggle");
const kwCountrySelectRow = document.getElementById("kwCountrySelectRow");
const kwCountrySelect = document.getElementById("kwCountrySelect");
const kwTopCountryRow = document.getElementById("kwTopCountryRow");
const kwTopCountryToggle = document.getElementById("kwTopCountryToggle");
const kwLimitsRow = document.getElementById("kwLimitsRow");
const kwCountryCountInput = document.getElementById("kwCountryCountInput");
const kwPerCountryGroup = document.getElementById("kwPerCountryGroup");
const kwPerCountryInput = document.getElementById("kwPerCountryInput");

// Just Scrape: reads whatever report the current tab is on, so it has no inputs
const justScrapeInfoRow = document.getElementById("justScrapeInfoRow");
const rowRangeRow = document.getElementById("rowRangeRow");
const justScrapePagesRow = document.getElementById("justScrapePagesRow");
const justScrapePagesMode = document.getElementById("justScrapePagesMode");
const justScrapePageLimitInput = document.getElementById("justScrapePageLimitInput");

// Just Scrape "Pages": All, or page 1 up to N. Stored as
// settings.justScrapeAllPages + settings.justScrapePageLimit.
function syncJustScrapePagesInput() {
  const custom = justScrapePagesMode?.value === "custom";
  if (justScrapePageLimitInput) {
    justScrapePageLimitInput.style.display = custom ? "inline-block" : "none";
  }
}

async function saveJustScrapePages() {
  let limit = parseInt(justScrapePageLimitInput?.value, 10);
  if (!Number.isFinite(limit) || limit < 1) limit = 1;
  if (justScrapePageLimitInput) justScrapePageLimitInput.value = String(limit);
  syncJustScrapePagesInput();

  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: {
      ...(settings || {}),
      justScrapeAllPages: justScrapePagesMode?.value !== "custom",
      justScrapePageLimit: limit,
    },
  });
}

justScrapePagesMode?.addEventListener("change", saveJustScrapePages);
justScrapePageLimitInput?.addEventListener("change", saveJustScrapePages);

// Top Pages: rows collected per domain
const topPagesLimitsRow = document.getElementById("topPagesLimitsRow");
const topPagesRowLimitInput = document.getElementById("topPagesRowLimitInput");
const topPagesPageLimitInput = document.getElementById("topPagesPageLimitInput");

// Organic Research: Exact Country Elements
const organicExactCountryRow = document.getElementById("organicExactCountryRow");
const organicExactCountryToggle = document.getElementById(
  "organicExactCountryToggle"
);
const organicCountrySelectRow = document.getElementById("organicCountrySelectRow");
const organicExactCountrySelect = document.getElementById("organicExactCountrySelect");

// Organic Research: Top page mode
const organicTopPageRow = document.getElementById("organicTopPageRow");
const organicTopPageToggle = document.getElementById("organicTopPageToggle");

// Organic Research: how many countries + keywords per country
const organicLimitsRow = document.getElementById("organicLimitsRow");
const organicCountryCountInput = document.getElementById("organicCountryCountInput");
const organicKeywordCountInput = document.getElementById("organicKeywordCountInput");

// Organic Research: Tab reset/rotation control
const semrushTabResetDelayRow = document.getElementById("semrushTabResetDelayRow");
const semrushTabResetDelayInput = document.getElementById("semrushTabResetDelayInput");

// Keyword Gap State
let ourWebsiteUrls = [];
let competitorUrls = [];

// Keyword Magic Tool State
let keywordMagicKeywords = [];

// KW Overview State
let kwOverviewKeywords = [];

// Organic Research country cache (from Semrush UI)
let organicCountriesCache = [];

let siteStatusMap = {};
let semrushErrors = 0;
let semrushDone = 0;
let isCurrentlyRunning = false;

// Error tracking for detailed error log
let errorLog = [];
let totalInputCount = 0;
let isErrorLogVisible = false;
let notificationsEnabled = false;

// Status icons
const STATUS_ICONS = {
  complete: '✅',
  error: '❌',
  running: '⏳',
  pending: '⏸️'
};

// Per-mode default for the "x/y" progress cell in the status tables.
// KW Overview scrapes a single page per keyword, so its denominator is 1.
function defaultTotalCountries(type) {
  // Keyword Magic and KW Overview both scrape a single page per keyword, and
  // Top Pages reads a single database per domain.
  if (type === "KeywordMagic" || type === "KWOverview" || type === "TopPages") return 1;
  return 20;
}

// Function to update button visual states
function setBtnState(btn, state) {
  if (!btn) return;
  btn.classList.remove("btn-active");
  btn.classList.remove("btn-inactive");
  if (state === "active") btn.classList.add("btn-active");
  if (state === "inactive") btn.classList.add("btn-inactive");
}

function updateButtonStates(isRunning, activeType = "Semrush") {
  isCurrentlyRunning = isRunning;

  if (isRunning) {
    setBtnState(stopBtn, "normal");
    setBtnState(startBtn, "active");
  } else {
    setBtnState(startBtn, "normal");
    setBtnState(stopBtn, "inactive");
  }
}

function appendLog(message) {
  console.log(message);
}

function setStatus(status) {
  if (statusEl) statusEl.textContent = status;
  chrome.storage.local.set({ status });
}

function updateExtractionStatus() {
  const tbody = document.getElementById("extractionStatusTableBody");
  if (!tbody) return;

  tbody.innerHTML = "";

  if (Object.keys(siteStatusMap).length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML =
      '<td colspan="3" class="empty-state">No links processed yet</td>';
    tbody.appendChild(tr);
    return;
  }

  for (const [site, data] of Object.entries(siteStatusMap)) {
    const tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid #1f2937";

    const typeCell = document.createElement("td");
    const type = data.type || "Semrush";
    typeCell.textContent = type;
    typeCell.style.padding = "8px";
    typeCell.style.fontWeight = "bold";
    typeCell.style.color = "#3b82f6";

    const linkCell = document.createElement("td");
    const rowNumber = data.rowNumber || 0;
    linkCell.textContent = rowNumber > 0 ? `Row ${rowNumber}` : site;
    linkCell.style.padding = "8px";
    linkCell.style.wordBreak = "break-all";
    linkCell.style.maxWidth = "250px";

    const statusCell = document.createElement("td");
    const status = data.status || "N/A";
    const countryCount = data.countryCount || 0;
    const totalCountries = data.totalCountries || defaultTotalCountries(type);

    statusCell.textContent = `${countryCount}/${totalCountries}`;

    statusCell.style.padding = "8px";
    statusCell.style.fontWeight = "600";
    statusCell.style.textAlign = "center";

    if (status === "Complete" || status === "complete") {
      statusCell.style.color = "#22c55e";
    } else if (status === "Error" || status === "error") {
      statusCell.style.color = "#ef4444";
    } else if (status === "Running" || status === "running") {
      statusCell.style.color = "#22d3ee";
    } else {
      statusCell.style.color = "#94a3b8";
    }

    tr.appendChild(typeCell);
    tr.appendChild(linkCell);
    tr.appendChild(statusCell);
    tbody.appendChild(tr);
  }
}

function renderSiteStatusList() {
  const tbody = document.getElementById("extractionStatusTableBody");
  if (!tbody) return;

  const entries = Object.entries(siteStatusMap);
  if (entries.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="3" class="empty-state">No links processed yet</td></tr>';
    return;
  }

  tbody.innerHTML = entries
    .map(([site, data]) => {
      const status = data.status || "N/A";
      const type = data.type || "Semrush";
      const countryCount = data.countryCount || 0;
      const totalCountries = data.totalCountries || defaultTotalCountries(type);
      const keywordCount = data.keywordCount || 0;
      const currentCountry = data.currentCountry || "";
      const rowNumber = data.rowNumber || 0;
      const color =
        status === "complete"
          ? "#22c55e"
          : status === "error"
          ? "#ef4444"
          : status === "running"
          ? "#22d3ee"
          : "#94a3b8";
      const typeColor =
        type === "KeywordMagic"
          ? "#10b981"
          : type === "KWOverview"
          ? "#f59e0b"
          : type === "TopPages"
          ? "#6366f1"
          : type === "JustScrape"
          ? "#ec4899"
          : "#3b82f6";

      // Just Scrape rows are named after the page (its ?q= or tab title), which
      // is page-controlled text — escape it before it goes into innerHTML.
      const displayText = (rowNumber > 0 ? `Row ${rowNumber}` : String(site))
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

      // Get status icon
      const icon = STATUS_ICONS[status] || STATUS_ICONS.pending;
      const iconClass = `status-icon status-icon-${status}`;

      // For KeywordMagic show country progress + keyword count if complete
      let statusText;
      if (type === "JustScrape") {
        statusText =
          status === "running" ? "reading" : `${keywordCount || 0} rows`;
      } else if (type === "TopPages") {
        // The useful number here is how many page rows came back, not a
        // country counter — Top Pages only ever visits one database.
        statusText =
          status === "running" && keywordCount === 0
            ? currentCountry || "loading"
            : `${keywordCount} pages`;
      } else if (type === "KeywordMagic") {
        if (status === "complete") {
          statusText = `${countryCount}/${totalCountries} (${keywordCount} kw)`;
        } else if (status === "running" && currentCountry) {
          statusText = `${countryCount}/${totalCountries} - ${currentCountry}`;
        } else {
          statusText = `${countryCount}/${totalCountries}`;
        }
      } else {
        statusText = `${countryCount}/${totalCountries}`;
      }

      return `
      <tr style="border-bottom:1px solid #1f2937;">
        <td style="padding:8px; color:${typeColor}; font-weight:bold;"><span class="${iconClass}">${icon}</span> ${type}</td>
        <td style="padding:8px; word-break:break-all; max-width:250px;">${displayText}</td>
        <td style="padding:8px; text-align:center; color:${color}; font-weight:600;">${statusText}</td>
      </tr>
    `;
    })
    .join("");
}

function updateDataPreview(count, sample) {
  console.log(`Data updated: ${count} records`);
  if (sample && sample.length > 0) {
    console.log("Sample data:", sample);
  }
}

function updateStorageCount() {
  chrome.storage.local.get(["scrapedData", "domainOverviewData", "domainOverviewFullData", "keywordGapData", "keywordMagicData", "kwOverviewData", "topPagesData", "justScrapeData", "settings"], (data) => {
    // Just Scrape stores into whichever report's bucket it last filled, so the
    // counter follows that instead of the mode name.
    const selectedMode = data.settings?.scrapeMode || "organic";
    const currentMode =
      selectedMode === "justscrape"
        ? data.settings?.justScrapeLastKind || "organic"
        : selectedMode;
    let storedCount = 0;

    if (currentMode === "generic") {
      // One block per page read; count the rows inside them.
      storedCount = Array.isArray(data.justScrapeData)
        ? data.justScrapeData.reduce((n, b) => n + (b?.rows?.length || 0), 0)
        : 0;
    } else if (currentMode === "keywordgap") {
      storedCount = Array.isArray(data.keywordGapData) ? data.keywordGapData.length : 0;
    } else if (currentMode === "keywordmagic") {
      storedCount = Array.isArray(data.keywordMagicData) ? data.keywordMagicData.length : 0;
    } else if (currentMode === "kwoverview") {
      storedCount = Array.isArray(data.kwOverviewData) ? data.kwOverviewData.length : 0;
    } else if (currentMode === "toppages") {
      storedCount = Array.isArray(data.topPagesData) ? data.topPagesData.length : 0;
    } else if (currentMode === "domainoverviewfull") {
      storedCount = Array.isArray(data.domainOverviewFullData) ? data.domainOverviewFullData.length : 0;
    } else if (currentMode === "domainoverview") {
      storedCount = Array.isArray(data.domainOverviewData) ? data.domainOverviewData.length : 0;
    } else {
      storedCount = Array.isArray(data.scrapedData) ? data.scrapedData.length : 0;
    }

    if (semrushStoredCount) semrushStoredCount.textContent = storedCount;
  });
}

// Top Pages analyses a SITE, so an input list of many pages from one domain is
// a single run. Mirrors toRootDomainInput() in background.js.
function countDistinctDomains(inputs) {
  if (!Array.isArray(inputs)) return 0;
  const domains = new Set();
  inputs.forEach((item) => {
    const raw = String(item?.url || item?.keyword || item || "").trim();
    if (!raw) return;
    let host = "";
    try {
      host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
    } catch (e) {
      host = raw.replace(/^https?:\/\//i, "").split("/")[0];
    }
    host = host.replace(/^www\./i, "");
    if (host) domains.add(host);
  });
  return domains.size;
}

function updateInputCounts() {
  chrome.storage.local.get(["semrushInputs", "ourWebsiteUrls", "keywordMagicKeywords", "kwOverviewKeywords", "settings"], (data) => {
    const currentMode = data.settings?.scrapeMode || "organic";
    let inputCount = 0;

    if (currentMode === "justscrape") {
      // One report — the one already open in the tab.
      inputCount = 1;
    } else if (currentMode === "keywordgap") {
      inputCount = Array.isArray(data.ourWebsiteUrls) ? data.ourWebsiteUrls.length : 0;
    } else if (currentMode === "keywordmagic") {
      inputCount = Array.isArray(data.keywordMagicKeywords) ? data.keywordMagicKeywords.length : 0;
    } else if (currentMode === "kwoverview") {
      inputCount = Array.isArray(data.kwOverviewKeywords) ? data.kwOverviewKeywords.length : 0;
    } else if (currentMode === "toppages") {
      // Top Pages runs once per site, so repeated pages of one domain count once.
      inputCount = countDistinctDomains(data.semrushInputs);
    } else {
      inputCount = Array.isArray(data.semrushInputs) ? data.semrushInputs.length : 0;
    }

    if (semrushInputCount) semrushInputCount.textContent = inputCount;
  });
}

function updateErrorCounts() {
  if (semrushErrorCount) semrushErrorCount.textContent = semrushErrors;
}

function updateDoneCounts() {
  if (semrushDoneCount) semrushDoneCount.textContent = semrushDone;
}

// Update the segmented progress bar
function updateSegmentedProgressBar() {
  if (!segmentDone || !segmentError || !segmentPending) return;

  const total = totalInputCount || Object.keys(siteStatusMap).length || 1;
  const done = semrushDone;
  const errors = semrushErrors;
  const pending = Math.max(0, total - done - errors);

  const donePercent = (done / total) * 100;
  const errorPercent = (errors / total) * 100;
  const pendingPercent = (pending / total) * 100;

  segmentDone.style.width = `${donePercent}%`;
  segmentError.style.width = `${errorPercent}%`;
  segmentPending.style.width = `${pendingPercent}%`;
}

// Update error log display
function updateErrorLog() {
  if (!errorLogContainer || !errorLogTableBody || !errorLogCount) return;

  // Filter error items from siteStatusMap
  const errors = Object.entries(siteStatusMap)
    .filter(([_, data]) => data.status === 'error')
    .map(([site, data]) => ({
      site,
      rowNumber: data.rowNumber || 0,
      reason: data.errorReason || 'Unknown error',
      type: data.type || 'Semrush'
    }));

  errorLog = errors;
  errorLogCount.textContent = errors.length;

  // Show/hide error log container based on whether there are errors
  if (errors.length > 0) {
    errorLogContainer.style.display = 'block';

    errorLogTableBody.innerHTML = errors.map(err => `
      <tr>
        <td style="padding:8px; text-align:center; font-weight:600;">${err.rowNumber > 0 ? err.rowNumber : '-'}</td>
        <td style="padding:8px; word-break:break-all; max-width:200px;" title="${err.site}">${err.rowNumber > 0 ? 'Row ' + err.rowNumber : err.site.substring(0, 40)}...</td>
        <td style="padding:8px; color:var(--danger); font-size:11px;">${err.reason}</td>
      </tr>
    `).join('');
  } else {
    errorLogContainer.style.display = 'none';
  }
}

// Show desktop notification
function showNotification(title, message, isError = false) {
  if (!notificationsEnabled) return;

  // Check if notifications are supported and permitted
  if (!("Notification" in window)) return;

  if (Notification.permission === "granted") {
    new Notification(title, {
      body: message,
      icon: isError ? undefined : undefined,
      silent: false
    });
  } else if (Notification.permission !== "denied") {
    Notification.requestPermission().then(permission => {
      if (permission === "granted") {
        new Notification(title, {
          body: message,
          silent: false
        });
      }
    });
  }

  // Also play a sound
  playNotificationSound(isError);
}

// Play notification sound
function playNotificationSound(isError = false) {
  if (!notificationsEnabled) return;

  try {
    // Create audio context for notification sound
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);

    // Different sound for error vs success
    oscillator.frequency.value = isError ? 300 : 800;
    oscillator.type = 'sine';

    gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.5);

    oscillator.start(audioContext.currentTime);
    oscillator.stop(audioContext.currentTime + 0.5);
  } catch (e) {
    console.log('Could not play notification sound:', e);
  }
}

// Update extension badge
function updateExtensionBadge() {
  const total = totalInputCount || Object.keys(siteStatusMap).length;
  const done = semrushDone;
  const errors = semrushErrors;

  if (total === 0) {
    chrome.runtime.sendMessage({ type: "UPDATE_BADGE", text: "", color: "#10b981" });
    return;
  }

  if (errors > 0 && !isCurrentlyRunning) {
    // Show error count in red when stopped with errors
    chrome.runtime.sendMessage({ type: "UPDATE_BADGE", text: String(errors), color: "#ef4444" });
  } else if (isCurrentlyRunning) {
    // Show progress while running
    chrome.runtime.sendMessage({ type: "UPDATE_BADGE", text: `${done}/${total}`, color: "#3b82f6" });
  } else if (done === total && total > 0) {
    // Show checkmark when complete
    chrome.runtime.sendMessage({ type: "UPDATE_BADGE", text: "✓", color: "#10b981" });
  } else {
    chrome.runtime.sendMessage({ type: "UPDATE_BADGE", text: "", color: "#10b981" });
  }
}

// Keyword lists come from the shared Input CSV; these just read what was stored.
async function loadKeywordMagicFromCsv() {
  const { keywordMagicKeywords: stored } = await chrome.storage.local.get("keywordMagicKeywords");
  keywordMagicKeywords = Array.isArray(stored) ? stored : [];
  updateInputCounts();
}

async function loadKwOverviewFromCsv() {
  const { kwOverviewKeywords: stored } = await chrome.storage.local.get("kwOverviewKeywords");
  kwOverviewKeywords = Array.isArray(stored) ? stored : [];
  updateInputCounts();
}

// Function to load Keyword Gap data from Keyword Gap.csv
async function loadKeywordGapFromCsv() {
  try {
    // Only seed from the bundled CSV on first run; keep user-loaded URLs otherwise.
    const { ourWebsiteUrls: existingOur, competitorUrls: existingComp } =
      await chrome.storage.local.get(["ourWebsiteUrls", "competitorUrls"]);
    if ((Array.isArray(existingOur) && existingOur.length > 0) ||
        (Array.isArray(existingComp) && existingComp.length > 0)) {
      ourWebsiteUrls = existingOur || [];
      competitorUrls = existingComp || [];
      if (ourWebsiteCount) ourWebsiteCount.textContent = ourWebsiteUrls.length;
      if (competitorsCount) competitorsCount.textContent = competitorUrls.length;
      updateInputCounts();
      return;
    }

    const response = await fetch(chrome.runtime.getURL("Keyword Gap.csv"));
    const csvText = await response.text();

    const lines = csvText.split("\n").filter((line) => line.trim());
    if (lines.length === 0) {
      console.log("[KeywordGap] CSV file is empty");
      ourWebsiteUrls = [];
      competitorUrls = [];
      if (ourWebsiteCount) ourWebsiteCount.textContent = "0";
      if (competitorsCount) competitorsCount.textContent = "0";
      await chrome.storage.local.set({ ourWebsiteUrls: [], competitorUrls: [] });
      return;
    }

    const header = lines[0].split(",").map((h) => h.trim().toLowerCase());

    // Find column indices for our_url and Competitors_url
    const ourUrlIdx = header.findIndex(
      (h) => h === "our_url" || h === "our url" || h === "oururl"
    );
    const compUrlIdx = header.findIndex(
      (h) => h === "competitors_url" || h === "competitors url" || h === "competitorsurl" || h === "competitor_url" || h === "competitor url"
    );

    if (ourUrlIdx === -1 && compUrlIdx === -1) {
      console.log("[KeywordGap] No valid columns found in Keyword Gap.csv");
      return;
    }

    const ourUrls = [];
    const compUrls = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const parts = line.split(",").map((p) => p.trim().replace(/^"|"$/g, ""));

      // Extract our_url (only non-empty values)
      if (ourUrlIdx !== -1) {
        const ourUrl = parts[ourUrlIdx];
        if (ourUrl && ourUrl.startsWith("http") && !ourUrls.includes(ourUrl)) {
          ourUrls.push(ourUrl);
        }
      }

      // Extract Competitors_url (only non-empty values)
      if (compUrlIdx !== -1) {
        const compUrl = parts[compUrlIdx];
        if (compUrl && compUrl.startsWith("http")) {
          compUrls.push(compUrl);
        }
      }
    }

    console.log(`[KeywordGap] Loaded ${ourUrls.length} our URLs and ${compUrls.length} competitor URLs from Keyword Gap.csv`);

    // Update state and storage
    ourWebsiteUrls = ourUrls;
    competitorUrls = compUrls;
    if (ourWebsiteCount) ourWebsiteCount.textContent = ourUrls.length;
    if (competitorsCount) competitorsCount.textContent = compUrls.length;
    await chrome.storage.local.set({ ourWebsiteUrls: ourUrls, competitorUrls: compUrls });

    updateInputCounts();
  } catch (error) {
    console.warn("[KeywordGap] Keyword Gap.csv not available (optional). Add it to the extension folder to use Keyword Gap mode.");
    ourWebsiteUrls = [];
    competitorUrls = [];
    if (ourWebsiteCount) ourWebsiteCount.textContent = "0";
    if (competitorsCount) competitorsCount.textContent = "0";
  }
}

// Seed inputs from the bundled input.csv. It uses the same "kws" + "Urls"
// layout as an uploaded file, so both columns are read here too.
async function loadSemrushUrlsFromCsv() {
  try {
    // Preserve the user's own inputs: only seed from the bundled input.csv on the
    // very first run (when nothing has been saved yet). If the user has uploaded
    // their own CSV, those inputs are kept and this seed is skipped — re-reading
    // the bundled file would wipe them.
    const { semrushInputs: existingInputs } = await chrome.storage.local.get("semrushInputs");
    if (Array.isArray(existingInputs) && existingInputs.length > 0) {
      updateInputCounts();
      return;
    }

    const response = await fetch(chrome.runtime.getURL("input.csv"));
    const csvText = await response.text();
    const { keywords, urls } = parseInputCsv(csvText);

    const urlObjects = urls.map((url) => ({
      city: "Unknown",
      keyword: url,
      url,
    }));

    await chrome.storage.local.set({ semrushInputs: urlObjects });
    if (urlObjects.length > 0) {
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({
        settings: { ...(settings || {}), urls: urlObjects },
      });
    }

    // Seed the keyword modes too, but never over an already-loaded list.
    if (keywords.length > 0) {
      const { keywordMagicKeywords: magic, kwOverviewKeywords: overview } =
        await chrome.storage.local.get(["keywordMagicKeywords", "kwOverviewKeywords"]);
      const seed = {};
      if (!Array.isArray(magic) || magic.length === 0) seed.keywordMagicKeywords = keywords;
      if (!Array.isArray(overview) || overview.length === 0) seed.kwOverviewKeywords = keywords;
      if (Object.keys(seed).length > 0) await chrome.storage.local.set(seed);
    }

    console.log(
      `[InputCSV] Seeded ${keywords.length} keywords and ${urlObjects.length} URLs from input.csv`
    );
    updateInputCounts();
  } catch (error) {
    console.error("Error loading inputs from input.csv:", error);
    await chrome.storage.local.set({ semrushInputs: [] });
    updateInputCounts();
  }
}

// Message listener for background script updates
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "LOG") appendLog(msg.message);
  if (msg.type === "STATUS") {
    setStatus(msg.status);
    // Update button states based on status
    const statusText = String(msg.status || "");
    const stoppedStatuses = [
      "Stopped",
      "Completed",
      "Semrush Completed",
      "Keyword Gap Completed",
      "Keyword Magic Tool Completed",
      "Idle",
    ];

    const isStopped = stoppedStatuses.some((s) => statusText.includes(s));
    if (isStopped) {
      updateButtonStates(false);
      updateExtensionBadge();

      // Show notification on completion
      if (statusText.includes("Completed")) {
        const totalErrors = semrushErrors;
        const totalDone = semrushDone;
        if (totalErrors > 0) {
          showNotification(
            "Scraping Complete with Errors",
            `Done: ${totalDone}, Errors: ${totalErrors}`,
            true
          );
        } else {
          showNotification(
            "Scraping Complete!",
            `Successfully processed ${totalDone} items`,
            false
          );
        }
      }
    } else {
      const lower = statusText.toLowerCase();
      const isRunning =
        lower.includes("running") ||
        lower.includes("starting") ||
        lower.includes("scraping");
      if (isRunning) {
        updateButtonStates(true, "Semrush");
      }
    }
  }
  if (msg.type === "DATA_UPDATE") {
    updateDataPreview(msg.count, msg.sample);
    updateStorageCount();
  }
  if (msg.type === "SEMRUSH_STATUS_UPDATE") {
    if (liveStatusHeader)
      liveStatusHeader.textContent = msg.status || "Live Status";
  }
  if (msg.type === "PROGRESS") {
    const completed =
      typeof msg.completed === "number" && Number.isFinite(msg.completed)
        ? msg.completed
        : 0;
    const total =
      typeof msg.total === "number" && Number.isFinite(msg.total) ? msg.total : 0;

    const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
    if (progressBar) {
      progressBar.style.width = pct + "%";
      progressBar.textContent = pct + "%";
    }

    if (progressCountEl) progressCountEl.textContent = `${completed}/${total}`;
  }
  if (msg.type === "DATA_UPDATE") {
    updateDataPreview(msg.count, msg.sample);
    updateStorageCount();
  }
  if (msg.type === "SITE_STATUS") {
    siteStatusMap[msg.site] = {
      status: msg.status,
      countryCount: msg.countryCount,
      totalCountries: msg.totalCountries || defaultTotalCountries(msg.statusType),
      currentCountry: msg.currentCountry || "",
      keywordCount: msg.keywordCount || 0,
      type: msg.statusType || "Semrush",
      rowNumber: msg.rowNumber || 0,
      errorReason: msg.errorReason || "",
    };

    // Count errors and done
    semrushErrors = 0;
    semrushDone = 0;
    Object.values(siteStatusMap).forEach((data) => {
      if (data.status === "error") {
        semrushErrors++;
      } else if (data.status === "complete") {
        semrushDone++;
      }
    });
    updateErrorCounts();
    updateDoneCounts();
    renderSiteStatusList();
    updateSegmentedProgressBar();
    updateErrorLog();
    updateExtensionBadge();
  }
  if (msg.type === "SITE_STATUS_CLEAR") {
    siteStatusMap = {};
    semrushErrors = 0;
    semrushDone = 0;
    errorLog = [];
    updateErrorCounts();
    updateDoneCounts();
    renderSiteStatusList();
    updateSegmentedProgressBar();
    updateErrorLog();
    updateExtensionBadge();
  }
  if (msg.type === "TOTAL_INPUT_COUNT") {
    totalInputCount = msg.count || 0;
    updateSegmentedProgressBar();
  }
  if (msg.type === "CLEAR_SCRAPED_DATA") {
    updateStorageCount();
  }
});

// Storage change listener
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.uiState || changes.settings)) {
    updateInputCounts();
  }
});

function setOrganicControlsVisibility(mode) {
  const isOrganic = mode === "organic";
  if (organicExactCountryRow) {
    organicExactCountryRow.style.display = isOrganic ? "flex" : "none";
  }
  if (organicTopPageRow) {
    organicTopPageRow.style.display = isOrganic ? "flex" : "none";
  }
  if (semrushTabResetDelayRow) {
    semrushTabResetDelayRow.style.display = isOrganic ? "flex" : "none";
  }
  if (organicLimitsRow) {
    organicLimitsRow.style.display = isOrganic ? "flex" : "none";
  }
  if (!isOrganic && organicCountrySelectRow) {
    organicCountrySelectRow.style.display = "none";
  }
}

// Persist the country/keyword limits (used by Organic Rankings mode).
async function saveOrganicLimits() {
  const { settings } = await chrome.storage.local.get("settings");
  let countries = parseInt(organicCountryCountInput?.value, 10);
  let keywords = parseInt(organicKeywordCountInput?.value, 10);
  if (!Number.isFinite(countries) || countries < 1) countries = 3;
  if (!Number.isFinite(keywords) || keywords < 1) keywords = 20;
  if (organicCountryCountInput) organicCountryCountInput.value = String(countries);
  if (organicKeywordCountInput) organicKeywordCountInput.value = String(keywords);
  await chrome.storage.local.set({
    settings: { ...(settings || {}), organicCountryCount: countries, organicKeywordCount: keywords },
  });
}

organicCountryCountInput?.addEventListener("change", saveOrganicLimits);
organicKeywordCountInput?.addEventListener("change", saveOrganicLimits);

function applyOrganicTopPageUiState(isTopPageEnabled, mode) {
  const isOrganic = (mode || (scrapeMode?.value || "organic")) === "organic";
  const enabled = !!isTopPageEnabled && isOrganic;

  if (organicExactCountryToggle) {
    organicExactCountryToggle.disabled = enabled;
    if (enabled) organicExactCountryToggle.checked = false;
  }
  if (organicExactCountrySelect) {
    organicExactCountrySelect.disabled = enabled || organicExactCountrySelect.disabled;
  }
  if (enabled) {
    setOrganicCountrySelectVisibility(false);
  } else {
    // Restore visibility based on the exact-country toggle state
    setOrganicCountrySelectVisibility(!!organicExactCountryToggle?.checked && isOrganic);
  }
}

function setOrganicCountrySelectVisibility(visible) {
  if (!organicCountrySelectRow) return;
  organicCountrySelectRow.style.display = visible ? "flex" : "none";
}

function populateOrganicCountrySelect(countries, selectedName) {
  if (!organicExactCountrySelect) return;
  organicExactCountrySelect.innerHTML = "";

  if (!Array.isArray(countries) || countries.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Open Semrush tab to load countries";
    organicExactCountrySelect.appendChild(opt);
    organicExactCountrySelect.disabled = true;
    return;
  }

  organicExactCountrySelect.disabled = false;

  countries.forEach((c) => {
    const name = typeof c === "string" ? c : c?.name;
    if (!name) return;
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    organicExactCountrySelect.appendChild(opt);
  });

  if (selectedName) {
    organicExactCountrySelect.value = selectedName;
  } else if (organicExactCountrySelect.options.length > 0) {
    organicExactCountrySelect.selectedIndex = 0;
  }
}

async function loadOrganicCountriesCache(selectedName) {
  const { organicCountriesCache: cache } = await chrome.storage.local.get([
    "organicCountriesCache",
  ]);
  organicCountriesCache = Array.isArray(cache) ? cache : [];
  populateOrganicCountrySelect(organicCountriesCache, selectedName);
}

async function refreshOrganicCountriesFromActiveTab(selectedName) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return false;

    const resp = await chrome.tabs.sendMessage(tab.id, { type: "GET_COUNTRY_LIST" });
    if (!resp?.success || !Array.isArray(resp.countries) || resp.countries.length === 0) {
      return false;
    }

    const normalized = resp.countries
      .map((c) => (typeof c === "string" ? { name: c } : c))
      .filter((c) => c?.name)
      .map((c) => ({ name: c.name }));

    organicCountriesCache = normalized;
    await chrome.storage.local.set({ organicCountriesCache: normalized });
    populateOrganicCountrySelect(organicCountriesCache, selectedName);
    return true;
  } catch (e) {
    return false;
  }
}

// ============ Keyword Magic / KW Overview: Specific Country ============
// Same pair of controls as Organic Rankings. The country list comes from an
// open Semrush tab when possible; this list is the offline fallback so the
// selector is usable before any Semrush tab exists.
//
// Every name here must have a ?db= code in background.js's SEMRUSH_DB_NAMES —
// that code is what actually switches the database, so a name it does not
// recognise falls back to driving the in-page dropdown.
const COMMON_SEMRUSH_DATABASES = [
  "Afghanistan", "Albania", "Algeria", "Angola", "Argentina", "Armenia",
  "Australia", "Austria", "Azerbaijan", "Bahamas", "Bahrain", "Bangladesh",
  "Belarus", "Belgium", "Belize", "Bolivia", "Bosnia and Herzegovina",
  "Botswana", "Brazil", "Bulgaria", "Cambodia", "Cameroon", "Canada",
  "Chile", "China", "Colombia", "Congo", "Costa Rica", "Croatia", "Cyprus",
  "Czech Republic", "Denmark", "Dominican Republic", "Ecuador", "Egypt",
  "El Salvador", "Estonia", "Ethiopia", "Finland", "France", "Georgia",
  "Germany", "Ghana", "Greece", "Guatemala", "Guyana", "Haiti", "Honduras",
  "Hong Kong", "Hungary", "Iceland", "India", "Indonesia", "Ireland",
  "Israel", "Italy", "Jamaica", "Japan", "Jordan", "Kazakhstan", "Kenya",
  "Kuwait", "Latvia", "Lebanon", "Libya", "Lithuania", "Luxembourg",
  "Madagascar", "Malaysia", "Malta", "Mauritius", "Mexico", "Moldova",
  "Mongolia", "Montenegro", "Morocco", "Mozambique", "Namibia", "Nepal",
  "Netherlands", "New Zealand", "Nicaragua", "Nigeria", "Norway", "Oman",
  "Pakistan", "Panama", "Paraguay", "Peru", "Philippines", "Poland",
  "Portugal", "Qatar", "Romania", "Russia", "Saudi Arabia", "Senegal",
  "Serbia", "Singapore", "Slovakia", "Slovenia", "South Africa",
  "South Korea", "Spain", "Sri Lanka", "Sweden", "Switzerland", "Taiwan",
  "Thailand", "Trinidad and Tobago", "Tunisia", "Turkey", "Ukraine",
  "United Arab Emirates", "United Kingdom", "United States", "Uruguay",
  "Venezuela", "Vietnam", "Zambia", "Zimbabwe",
];

// Modes driven by the shared Semrush database picker. Top Pages joins them for
// the country choice only — it reads one database per run, so it has no
// top-country loop and no per-country keyword count.
function isKwCountryMode(mode) {
  return mode === "keywordmagic" || mode === "kwoverview" || mode === "toppages";
}

function setKwCountryControlsVisibility(mode) {
  const applies = isKwCountryMode(mode);
  const supportsTopCountry = applies && mode !== "toppages";
  const topEnabled = supportsTopCountry && !!kwTopCountryToggle?.checked;

  if (kwCountryRow) kwCountryRow.style.display = applies ? "flex" : "none";
  if (kwTopCountryRow) {
    kwTopCountryRow.style.display = supportsTopCountry ? "flex" : "none";
  }
  if (topPagesLimitsRow) {
    topPagesLimitsRow.style.display = mode === "toppages" ? "flex" : "none";
  }

  // Top country picks the database itself, so the manual selector stands down —
  // same precedence Organic uses between "Top page" and "Exact Country".
  if (kwCountryToggle) {
    kwCountryToggle.disabled = topEnabled;
    if (topEnabled) kwCountryToggle.checked = false;
  }
  if (kwCountrySelectRow) {
    kwCountrySelectRow.style.display =
      applies && !topEnabled && kwCountryToggle?.checked ? "flex" : "none";
  }

  // Countries / KW-per-country belong to top-country mode, so they appear only
  // while it is on. The saved KW-per-country limit still applies to other runs.
  if (kwLimitsRow) kwLimitsRow.style.display = topEnabled ? "flex" : "none";
  if (kwCountryCountInput) kwCountryCountInput.disabled = false;

  // KW Overview reads the overview panels for each country, not a keyword
  // list, so a per-country row count means nothing there.
  if (kwPerCountryGroup) {
    kwPerCountryGroup.style.display = mode === "kwoverview" ? "none" : "flex";
  }
}

// Persist the country/row limits used by Keyword Magic and KW Overview.
async function saveKwLimits() {
  let countries = parseInt(kwCountryCountInput?.value, 10);
  let perCountry = parseInt(kwPerCountryInput?.value, 10);
  if (!Number.isFinite(countries) || countries < 1) countries = 3;
  if (!Number.isFinite(perCountry) || perCountry < 1) perCountry = 20;

  if (kwCountryCountInput) kwCountryCountInput.value = String(countries);
  if (kwPerCountryInput) kwPerCountryInput.value = String(perCountry);

  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: {
      ...(settings || {}),
      kwCountryCount: countries,
      kwPerCountryCount: perCountry,
    },
  });
}

// Persist the two Top Pages limits. Either can be 0 for "no limit", and a
// domain stops at whichever one it reaches first.
async function saveTopPagesLimits() {
  let rowLimit = parseInt(topPagesRowLimitInput?.value, 10);
  if (!Number.isFinite(rowLimit) || rowLimit < 0) rowLimit = 0;
  if (topPagesRowLimitInput) topPagesRowLimitInput.value = String(rowLimit);

  let pageLimit = parseInt(topPagesPageLimitInput?.value, 10);
  if (!Number.isFinite(pageLimit) || pageLimit < 0) pageLimit = 0;
  if (topPagesPageLimitInput) topPagesPageLimitInput.value = String(pageLimit);

  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: {
      ...(settings || {}),
      topPagesRowLimit: rowLimit,
      topPagesPageLimit: pageLimit,
    },
  });
}

topPagesRowLimitInput?.addEventListener("change", saveTopPagesLimits);
topPagesPageLimitInput?.addEventListener("change", saveTopPagesLimits);

kwCountryCountInput?.addEventListener("change", saveKwLimits);
kwPerCountryInput?.addEventListener("change", saveKwLimits);

function populateKwCountrySelect(countries, selectedName) {
  if (!kwCountrySelect) return;

  const list =
    Array.isArray(countries) && countries.length > 0
      ? countries.map((c) => (typeof c === "string" ? c : c?.name)).filter(Boolean)
      : COMMON_SEMRUSH_DATABASES;

  kwCountrySelect.innerHTML = "";
  kwCountrySelect.disabled = false;

  list.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    kwCountrySelect.appendChild(opt);
  });

  if (selectedName && list.includes(selectedName)) {
    kwCountrySelect.value = selectedName;
  } else if (selectedName) {
    // Keep a saved country that isn't in the current list.
    const opt = document.createElement("option");
    opt.value = selectedName;
    opt.textContent = selectedName;
    kwCountrySelect.insertBefore(opt, kwCountrySelect.firstChild);
    kwCountrySelect.value = selectedName;
  }
}

// Pull the live database list from an open Keyword Magic / KW Overview tab.
async function refreshKwCountriesFromSemrushTab(selectedName) {
  try {
    const tabs = await chrome.tabs.query({});
    const target = tabs.find(
      (t) =>
        t.url &&
        /analytics\/(keywordmagic|keywordoverview)/i.test(t.url)
    );
    if (!target?.id) return false;

    const resp = await chrome.tabs.sendMessage(target.id, { type: "GET_COUNTRY_LIST" });
    if (!resp?.success || !Array.isArray(resp.countries) || resp.countries.length === 0) {
      return false;
    }

    const normalized = resp.countries
      .map((c) => (typeof c === "string" ? { name: c } : c))
      .filter((c) => c?.name)
      .map((c) => ({ name: c.name }));

    await chrome.storage.local.set({ kwCountriesCache: normalized });
    populateKwCountrySelect(normalized, selectedName);
    return true;
  } catch (e) {
    return false;
  }
}

async function loadKwCountriesCache(selectedName) {
  const { kwCountriesCache } = await chrome.storage.local.get(["kwCountriesCache"]);
  populateKwCountrySelect(kwCountriesCache, selectedName);
}

kwCountryToggle?.addEventListener("change", async (e) => {
  const enabled = !!e.target.checked;
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...(settings || {}), kwSpecificCountryEnabled: enabled },
  });

  if (kwCountrySelectRow) {
    kwCountrySelectRow.style.display = enabled ? "flex" : "none";
  }

  if (enabled) {
    await loadKwCountriesCache(settings?.kwSpecificCountryName);
    await refreshKwCountriesFromSemrushTab(settings?.kwSpecificCountryName);
    // Persist whatever ends up selected so Start always has a country.
    if (kwCountrySelect?.value) {
      const { settings: latest } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({
        settings: { ...(latest || {}), kwSpecificCountryName: kwCountrySelect.value },
      });
    }
  }
});

kwTopCountryToggle?.addEventListener("change", async (e) => {
  const enabled = !!e.target.checked;
  const { settings } = await chrome.storage.local.get("settings");

  const next = { ...(settings || {}), kwTopCountryEnabled: enabled };
  // Turning top-country on clears the manual choice, so the two can't disagree.
  if (enabled) next.kwSpecificCountryEnabled = false;
  await chrome.storage.local.set({ settings: next });

  setKwCountryControlsVisibility(scrapeMode?.value || "organic");
});

kwCountrySelect?.addEventListener("change", async (e) => {
  const name = e.target.value || "";
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...(settings || {}), kwSpecificCountryName: name },
  });
});

// Initialize
(async function init() {
  await loadSemrushUrlsFromCsv();

  // Keyword Gap keeps its own bundled CSV; the keyword modes read the list the
  // shared Input CSV stored. Loaded per mode so unrelated modes stay quiet.
  const { settings: initSettings } = await chrome.storage.local.get("settings");
  const initMode = initSettings?.scrapeMode || "organic";
  if (initMode === "keywordmagic") {
    await loadKeywordMagicFromCsv();
  } else if (initMode === "keywordgap") {
    await loadKeywordGapFromCsv();
  } else if (initMode === "kwoverview") {
    await loadKwOverviewFromCsv();
  }

  // Check if scraping is currently running and update button states
  try {
    const response = await chrome.runtime.sendMessage({ type: "CHECK_RUNNING_STATUS" });
    if (response) {
      const isRunning =
        response.isSemrushRunning ||
        response.isKeywordGapRunning ||
        response.isKeywordMagicRunning ||
        response.isKwOverviewRunning ||
        response.isTopPagesRunning ||
        response.isJustScrapeRunning;
      if (!isRunning) {
        updateButtonStates(false);
      } else {
        updateButtonStates(true, "Semrush");
      }
    }
  } catch (e) {
    // If background script not available, default to stopped state
    updateButtonStates(false);
  }

  const {
    settings,
    scrapedData,
    log,
    status,
    siteStatus,
    ourWebsiteUrls: savedOurUrls,
    competitorUrls: savedCompUrls,
    keywordMagicKeywords: savedMagicKeywords,
    kwOverviewKeywords: savedKwOverviewKeywords,
  } =
    await chrome.storage.local.get([
      "settings",
      "scrapedData",
      "log",
      "status",
      "siteStatus",
      "ourWebsiteUrls",
      "competitorUrls",
      "keywordMagicKeywords",
      "kwOverviewKeywords",
    ]);

  // Restore scrape mode
  if (settings?.scrapeMode && scrapeMode) {
    scrapeMode.value = settings.scrapeMode;
    if (keywordGapCsvRow) {
      keywordGapCsvRow.style.display =
        settings.scrapeMode === "keywordgap" ? "flex" : "none";
    }
  }

  const currentMode = settings?.scrapeMode || "organic";
  setOrganicControlsVisibility(currentMode);
  setInputCsvRowVisibility(currentMode);

  // Restore the Keyword Magic / KW Overview country options
  if (kwTopCountryToggle) {
    kwTopCountryToggle.checked = !!settings?.kwTopCountryEnabled;
  }
  if (kwCountryToggle) {
    kwCountryToggle.checked =
      !settings?.kwTopCountryEnabled && !!settings?.kwSpecificCountryEnabled;
  }
  if (kwCountryCountInput) {
    kwCountryCountInput.value = String(settings?.kwCountryCount || 3);
  }
  if (kwPerCountryInput) {
    kwPerCountryInput.value = String(settings?.kwPerCountryCount || 20);
  }
  if (justScrapePagesMode) {
    justScrapePagesMode.value = settings?.justScrapeAllPages === false ? "custom" : "all";
  }
  if (justScrapePageLimitInput) {
    const saved = parseInt(settings?.justScrapePageLimit, 10);
    justScrapePageLimitInput.value = String(saved > 0 ? saved : 1);
  }
  syncJustScrapePagesInput();
  if (topPagesRowLimitInput) {
    const saved = settings?.topPagesRowLimit;
    topPagesRowLimitInput.value = String(
      Number.isFinite(saved) && saved >= 0 ? saved : 0
    );
  }
  if (topPagesPageLimitInput) {
    const saved = settings?.topPagesPageLimit;
    topPagesPageLimitInput.value = String(
      Number.isFinite(saved) && saved >= 0 ? saved : 0
    );
  }
  setKwCountryControlsVisibility(currentMode);
  if (isKwCountryMode(currentMode)) {
    await loadKwCountriesCache(settings?.kwSpecificCountryName);
    if (settings?.kwSpecificCountryEnabled) {
      await refreshKwCountriesFromSemrushTab(settings?.kwSpecificCountryName);
    }
  }

  // Restore Organic Research country/keyword limits
  if (organicCountryCountInput) {
    organicCountryCountInput.value = String(settings?.organicCountryCount || 3);
  }
  if (organicKeywordCountInput) {
    organicKeywordCountInput.value = String(settings?.organicKeywordCount || 20);
  }

  // Restore Organic Research top-page settings
  if (organicTopPageToggle) {
    organicTopPageToggle.checked = !!settings?.organicTopPageEnabled;
  }
  applyOrganicTopPageUiState(!!settings?.organicTopPageEnabled, currentMode);

  // Restore Organic Research exact-country settings
  if (organicExactCountryToggle) {
    // If top-page is enabled, force exact-country off in the UI (top-page takes precedence)
    organicExactCountryToggle.checked =
      !settings?.organicTopPageEnabled && !!settings?.organicExactCountryEnabled;
  }
  setOrganicCountrySelectVisibility(
    !settings?.organicTopPageEnabled &&
      !!settings?.organicExactCountryEnabled &&
      currentMode === "organic"
  );
  await loadOrganicCountriesCache(settings?.organicExactCountryName);
  if (
    !settings?.organicTopPageEnabled &&
    settings?.organicExactCountryEnabled &&
    currentMode === "organic"
  ) {
    await refreshOrganicCountriesFromActiveTab(settings?.organicExactCountryName);
  }

  // Restore keyword gap URL counts
  if (savedOurUrls) {
    ourWebsiteUrls = savedOurUrls;
    if (ourWebsiteCount) ourWebsiteCount.textContent = savedOurUrls.length;
  }
  if (savedCompUrls) {
    competitorUrls = savedCompUrls;
    if (competitorsCount) competitorsCount.textContent = savedCompUrls.length;
  }

  // Restore the keyword lists fed by the shared Input CSV
  if (savedMagicKeywords) keywordMagicKeywords = savedMagicKeywords;
  if (savedKwOverviewKeywords) kwOverviewKeywords = savedKwOverviewKeywords;

  await refreshInputCsvCounts();

  // Initialize start row input
  if (startRowInput) {
    if (settings && typeof settings.startRow === "number") {
      // Auto-adjust display: if saved value is 0 or 1, show as 2
      let displayStartRow = settings.startRow <= 1 ? 2 : settings.startRow;
      startRowInput.value = displayStartRow;
    } else {
      // If no saved settings, ensure default is 2
      startRowInput.value = 2;
      // Re-read settings before writing: init awaits several async steps, and
      // the `settings` snapshot above can be stale by now (e.g. the user already
      // picked a different Scrape Mode). Writing the stale object would revert it.
      const { settings: latestSettings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({
        settings: { ...(latestSettings || {}), startRow: 2 },
      });
    }
  }

  // Initialize end row input
  if (endRowInput) {
    if (settings && typeof settings.endRow === "number" && settings.endRow > 0) {
      // Auto-adjust display: if saved value is 1, show as 2
      let displayEndRow = settings.endRow === 1 ? 2 : settings.endRow;
      endRowInput.value = displayEndRow;
    }
    // If no saved endRow or endRow is 0, leave it empty (means "All")
  }

  // Initialize Semrush tab reset delay (Organic mode only)
  if (semrushTabResetDelayInput) {
    const v = settings?.semrushTabResetDelaySec;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      semrushTabResetDelayInput.value = String(v);
    } else {
      semrushTabResetDelayInput.value = "";
    }
  }
  if (log) {
    console.log(log);
  }
  if (status && statusEl) statusEl.textContent = status;
  if (siteStatus) {
    siteStatusMap = siteStatus;
    renderSiteStatusList();
  }

  const scrapedCountVal = Array.isArray(scrapedData) ? scrapedData.length : 0;

  // Set initial counts
  if (semrushStoredCount) semrushStoredCount.textContent = scrapedCountVal;

  // Initialize live status header
  if (liveStatusHeader) liveStatusHeader.textContent = "Ready to start";

  updateStorageCount();
  updateInputCounts();
  updateErrorCounts();
  updateDoneCounts();
})();

// Mode Selection Event Listener
scrapeMode?.addEventListener("change", async (e) => {
  const mode = e.target.value;

  // Persist the selection FIRST. Everything below awaits CSV fetches and tab
  // queries; if the popup closes (or the user reloads) mid-handler, a save at
  // the end never lands and the old mode comes back on reopen.
  const { settings: settingsBeforeModeChange } = await chrome.storage.local.get(
    "settings"
  );
  await chrome.storage.local.set({
    settings: { ...(settingsBeforeModeChange || {}), scrapeMode: mode },
  });

  // Keyword Gap keeps its own two-column CSV; every other mode is fed by the
  // shared Input CSV uploader.
  if (keywordGapCsvRow) keywordGapCsvRow.style.display = "none";

  if (mode === "keywordgap") {
    if (keywordGapCsvRow) keywordGapCsvRow.style.display = "flex";
    await loadKeywordGapFromCsv();
  } else if (mode === "keywordmagic") {
    await loadKeywordMagicFromCsv();
  } else if (mode === "kwoverview") {
    await loadKwOverviewFromCsv();
  }

  setOrganicControlsVisibility(mode);
  setInputCsvRowVisibility(mode);
  setKwCountryControlsVisibility(mode);

  if (isKwCountryMode(mode)) {
    const { settings: kwSettings } = await chrome.storage.local.get("settings");
    await loadKwCountriesCache(kwSettings?.kwSpecificCountryName);
    if (kwSettings?.kwSpecificCountryEnabled) {
      await refreshKwCountriesFromSemrushTab(kwSettings?.kwSpecificCountryName);
    }
  }

  if (mode === "organic") {
    const { settings } = await chrome.storage.local.get("settings");
    applyOrganicTopPageUiState(!!settings?.organicTopPageEnabled, mode);
    setOrganicCountrySelectVisibility(
      !settings?.organicTopPageEnabled && !!settings?.organicExactCountryEnabled
    );
    if (!settings?.organicTopPageEnabled && settings?.organicExactCountryEnabled) {
      await loadOrganicCountriesCache(settings?.organicExactCountryName);
      await refreshOrganicCountriesFromActiveTab(settings?.organicExactCountryName);
    }
  }

  // Update counts to reflect the new mode
  updateInputCounts();
  updateStorageCount();
  updateErrorCounts();
  updateDoneCounts();
});

organicTopPageToggle?.addEventListener("change", async (e) => {
  const enabled = !!e.target.checked;
  const { settings } = await chrome.storage.local.get("settings");

  const nextSettings = {
    ...(settings || {}),
    organicTopPageEnabled: enabled,
  };

  // Top page mode takes precedence over exact-country selection
  if (enabled) {
    nextSettings.organicExactCountryEnabled = false;
    nextSettings.organicExactCountryName = "";
  }

  await chrome.storage.local.set({ settings: nextSettings });

  applyOrganicTopPageUiState(enabled, scrapeMode?.value || "organic");
});

organicExactCountryToggle?.addEventListener("change", async (e) => {
  const enabled = !!e.target.checked;
  const { settings } = await chrome.storage.local.get("settings");
  const nextSettings = {
    ...settings,
    organicExactCountryEnabled: enabled,
  };
  if (!enabled) {
    nextSettings.organicExactCountryName = "";
  }
  await chrome.storage.local.set({ settings: nextSettings });

  setOrganicCountrySelectVisibility(enabled && (scrapeMode?.value || "organic") === "organic");
  if (enabled) {
    await loadOrganicCountriesCache(nextSettings.organicExactCountryName);
    await refreshOrganicCountriesFromActiveTab(nextSettings.organicExactCountryName);
  }
});

organicExactCountrySelect?.addEventListener("change", async (e) => {
  const selectedName = e.target.value || "";
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...settings, organicExactCountryName: selectedName },
  });
});

semrushTabResetDelayInput?.addEventListener("blur", async () => {
  const raw = (semrushTabResetDelayInput.value || "").trim();
  const { settings } = await chrome.storage.local.get("settings");
  const nextSettings = { ...(settings || {}) };

  if (!raw) {
    delete nextSettings.semrushTabResetDelaySec;
    semrushTabResetDelayInput.value = "";
  } else {
    let v = parseFloat(raw);
    if (!Number.isFinite(v) || v < 0) v = 0;
    v = Math.round(v); // seconds
    nextSettings.semrushTabResetDelaySec = v;
    semrushTabResetDelayInput.value = String(v);
  }

  await chrome.storage.local.set({ settings: nextSettings });
});

// Parse URL-only CSV (for Keyword Gap mode)
function parseUrlCsv(csvText) {
  const lines = csvText.split("\n").filter((line) => line.trim());
  const header = lines[0].split(",").map((h) => h.trim().toLowerCase());

  // Look for "url" or "urls" column
  const urlIdx = header.findIndex(
    (h) => h === "url" || h === "urls" || h === "competitors urls" || h === "competitor urls"
  );

  if (urlIdx === -1) {
    console.log('No URL column found in CSV');
    return [];
  }

  const urls = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const parts = line.split(",").map((p) => p.trim().replace(/^"|"$/g, ""));
    const url = parts[urlIdx];

    if (url && url.startsWith("http")) {
      urls.push(url);
    }
  }
  return urls;
}

// Keyword Gap CSV Reload Button Event Listener
reloadKeywordGapBtn?.addEventListener("click", async () => {
  await loadKeywordGapFromCsv();
  console.log("[KeywordGap] Reloaded Keyword Gap.csv");
});

// ===================== SHARED INPUT CSV (kws + Urls) =====================
// One upload that feeds every mode: keyword modes take the "kws" column,
// URL modes take the "Urls" column. Whichever mode is selected in the Scrape
// Mode dropdown uses the column it needs.

// Split one CSV line, honouring quoted fields (keywords can contain commas).
function splitCsvLine(line) {
  const out = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  out.push(current.trim());
  return out;
}

const INPUT_CSV_KEYWORD_HEADERS = ["kws", "kw", "keyword", "keywords"];
const INPUT_CSV_URL_HEADERS = ["urls", "url", "competitors urls", "competitor urls"];

// Parse the shared input CSV. The file may carry a "kws" column, a "Urls"
// column, or both — each is optional and read independently.
// Returns { keywords, urls, error }
function parseInputCsv(csvText) {
  const lines = String(csvText || "")
    .replace(/^﻿/, "") // strip the BOM Excel writes on UTF-8 CSVs
    .split("\n")
    .filter((line) => line.trim());

  if (lines.length === 0) {
    return { keywords: [], urls: [], error: "CSV file is empty" };
  }

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  let kwIdx = header.findIndex((h) => INPUT_CSV_KEYWORD_HEADERS.includes(h));
  let urlIdx = header.findIndex((h) => INPUT_CSV_URL_HEADERS.includes(h));
  let firstDataRow = 1;

  if (kwIdx === -1 && urlIdx === -1) {
    // No recognised header. A single-column file is still unambiguous — decide
    // by content and read from row 1, since there's no header line to skip.
    if (header.length === 1 && header[0]) {
      if (/^https?:\/\//i.test(header[0])) {
        urlIdx = 0;
      } else {
        kwIdx = 0;
      }
      firstDataRow = 0;
    } else {
      return {
        keywords: [],
        urls: [],
        error: 'CSV needs a "kws" and/or "Urls" column',
      };
    }
  }

  const keywords = [];
  const urls = [];

  for (let i = firstDataRow; i < lines.length; i++) {
    const parts = splitCsvLine(lines[i]);

    if (kwIdx !== -1) {
      const kw = (parts[kwIdx] || "").trim();
      if (kw && !keywords.includes(kw)) keywords.push(kw);
    }

    if (urlIdx !== -1) {
      const url = (parts[urlIdx] || "").trim();
      if (url && !urls.includes(url)) urls.push(url);
    }
  }

  return { keywords, urls, error: null };
}

// Show what is actually stored, not just what the last file contained — a
// keywords-only upload leaves the existing URL list in place, and vice versa.
async function refreshInputCsvCounts() {
  const { kwOverviewKeywords: storedKeywords, semrushInputs: storedUrls } =
    await chrome.storage.local.get(["kwOverviewKeywords", "semrushInputs"]);

  if (inputCsvKwCount) {
    inputCsvKwCount.textContent = Array.isArray(storedKeywords)
      ? storedKeywords.length
      : 0;
  }
  if (inputCsvUrlCount) {
    inputCsvUrlCount.textContent = Array.isArray(storedUrls)
      ? storedUrls.length
      : 0;
  }
}

loadInputCsvBtn?.addEventListener("click", () => {
  inputCsvInput?.click();
});

inputCsvInput?.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (event) => {
    const { keywords, urls, error } = parseInputCsv(event.target.result);

    if (error) {
      setStatus(`Error: ${error}`);
      console.warn(`[InputCSV] ${error}`);
      return;
    }

    const response = await chrome.runtime.sendMessage({
      type: "SET_INPUT_CSV",
      keywords,
      urls,
    });

    if (!response?.success) {
      setStatus(`Error: ${response?.error || "Could not save input CSV"}`);
      return;
    }

    // Keep the in-popup keyword state in sync with the shared list.
    if (keywords.length > 0) {
      keywordMagicKeywords = keywords;
      kwOverviewKeywords = keywords;
    }

    await refreshInputCsvCounts();
    updateInputCounts();
    updateStorageCount();
    setStatus(`Loaded ${keywords.length} keywords / ${urls.length} URLs`);
    console.log(`[InputCSV] Loaded ${keywords.length} keywords and ${urls.length} URLs`);
  };
  reader.readAsText(file);

  // Allow re-uploading the same file back-to-back.
  e.target.value = "";
});

// The shared CSV can't drive Keyword Gap (that mode needs two separate URL sets),
// and Just Scrape takes no list at all — it reads the report already on screen.
function setInputCsvRowVisibility(mode) {
  const isJustScrape = mode === "justscrape";
  if (inputCsvRow) {
    inputCsvRow.style.display =
      mode === "keywordgap" || isJustScrape ? "none" : "flex";
  }
  if (justScrapeInfoRow) {
    justScrapeInfoRow.style.display = isJustScrape ? "flex" : "none";
  }
  if (justScrapePagesRow) {
    justScrapePagesRow.style.display = isJustScrape ? "flex" : "none";
  }
  // START / END slice a CSV, so they mean nothing for a single open report.
  if (rowRangeRow) rowRangeRow.style.display = isJustScrape ? "none" : "flex";
}

// Read the START / END row boxes and persist them for the background to slice
// with. Row numbers are CSV row numbers, so row 1 is the header and row 2 is the
// first piece of data — entering 0 or 1 is treated as "start at the beginning".
async function saveRowRange(settings) {
  let startRow = 1;
  let endRow = 0;

  if (startRowInput) {
    startRow = parseInt(startRowInput.value, 10) || 1;
    // Auto-adjust: row 0 or 1 becomes row 2 (first data row after header)
    if (startRow <= 1) {
      startRow = 2;
      startRowInput.value = 2;
    }
  }
  if (endRowInput) {
    endRow = parseInt(endRowInput.value, 10) || 0;
    // Auto-adjust: row 1 becomes row 2
    if (endRow === 1) {
      endRow = 2;
      endRowInput.value = 2;
    }
  }

  await chrome.storage.local.set({
    settings: { ...(settings || {}), startRow, endRow },
  });
  return { startRow, endRow };
}

// Event Listeners
// Start Semrush Only
startBtn?.addEventListener("click", async () => {
  const { settings } = await chrome.storage.local.get("settings");
  const mode = settings?.scrapeMode || "organic";

  // Update button states to show running
  updateButtonStates(true);

  // Keyword Magic / KW Overview share the country options. Top country picks
  // the database on its own, so only the manual mode needs a value.
  if (
    isKwCountryMode(mode) &&
    !settings?.kwTopCountryEnabled &&
    settings?.kwSpecificCountryEnabled
  ) {
    const country = (settings?.kwSpecificCountryName || "").trim();
    if (!country) {
      setStatus("Error: Select an Exact Country");
      updateButtonStates(false);
      return;
    }
  }

  if (mode === "justscrape") {
    // No list, no navigation: the background reads the active tab's URL, works
    // out which report it is, and scrapes it where it stands.
    // Save first: a number typed without leaving the box has not fired
    // "change" yet, and the background reads the setting at start.
    await saveJustScrapePages();
    setStatus("Starting Just Scrape...");
    await chrome.runtime.sendMessage({ type: "START_JUST_SCRAPE" });
  } else if (mode === "keywordgap") {
    // Keyword Gap mode
    setStatus("Loading Keyword Gap.csv...");

    // Always reload fresh data from CSV before starting
    await loadKeywordGapFromCsv();

    // Validate we have URLs
    if (!ourWebsiteUrls || ourWebsiteUrls.length === 0) {
      setStatus("Error: No our_url found in Keyword Gap.csv");
      updateButtonStates(false);
      return;
    }
    if (!competitorUrls || competitorUrls.length === 0) {
      setStatus("Error: No Competitors_url found in Keyword Gap.csv");
      updateButtonStates(false);
      return;
    }

    setStatus("Starting Keyword Gap...");
    await chrome.runtime.sendMessage({ type: "START_KEYWORD_GAP" });
  } else if (mode === "keywordmagic") {
    // Keyword Magic Tool mode
    setStatus("Loading keywords from CSV...");

    // Always reload fresh keywords from CSV before starting
    await loadKeywordMagicFromCsv();

    // Validate we have keywords
    if (!keywordMagicKeywords || keywordMagicKeywords.length === 0) {
      setStatus("Error: No keywords loaded. Upload an Input CSV with a \"kws\" column.");
      updateButtonStates(false);
      return;
    }

    setStatus("Starting Keyword Magic Tool...");
    await chrome.runtime.sendMessage({ type: "START_KEYWORD_MAGIC" });
  } else if (mode === "kwoverview") {
    // KW Overview mode
    setStatus("Loading keywords from CSV...");

    // Always reload fresh keywords from CSV before starting
    await loadKwOverviewFromCsv();

    // Validate we have keywords
    if (!kwOverviewKeywords || kwOverviewKeywords.length === 0) {
      setStatus("Error: No keywords found for KW Overview");
      updateButtonStates(false);
      return;
    }

    setStatus("Starting KW Overview...");
    await chrome.runtime.sendMessage({ type: "START_KW_OVERVIEW" });
  } else if (mode === "toppages") {
    // Top Pages reads the shared Input CSV's "Urls" column, reduced to one run
    // per site by the background script.
    const { semrushInputs } = await chrome.storage.local.get("semrushInputs");
    if (countDistinctDomains(semrushInputs) === 0) {
      setStatus('Error: No URLs loaded. Upload an Input CSV with a "Urls" column.');
      updateButtonStates(false);
      return;
    }

    await saveTopPagesLimits();
    await saveRowRange(settings);
    setStatus("Starting Top Pages...");
    await chrome.runtime.sendMessage({ type: "START_TOP_PAGES" });
  } else {
    // Organic Research mode (existing behavior) + Domain/URL Overview modes (share URL inputs)
    if (mode !== "domainoverview" && mode !== "domainoverviewfull") {
      const topPageEnabled = !!settings?.organicTopPageEnabled;
      const exactEnabled = !!settings?.organicExactCountryEnabled;
      const exactName = (settings?.organicExactCountryName || "").trim();
      if (!topPageEnabled && exactEnabled && !exactName) {
        setStatus("Error: Select an Exact Country");
        updateButtonStates(false);
        return;
      }
    }

    setStatus(
      mode === "domainoverviewfull"
        ? "Starting Domain Overview..."
        : mode === "domainoverview"
        ? "Starting URL Overview..."
        : "Starting Semrush..."
    );
    await saveRowRange(settings);
    await chrome.runtime.sendMessage({ type: "START_SEMRUSH" });
  }
});

stopBtn?.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "STOP_RUN" });
  setStatus("Stopped");
  // Update button states to show stopped
  updateButtonStates(false);
});

downloadBtn?.addEventListener("click", async () => {
  try {
    const { settings } = await chrome.storage.local.get("settings");
    const selectedMode = settings?.scrapeMode || "organic";
    // Just Scrape has no CSV of its own — it hands back the report type it last
    // collected, so the download follows that bucket.
    const mode =
      selectedMode === "justscrape"
        ? settings?.justScrapeLastKind || "organic"
        : selectedMode;

    if (mode === "generic") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_JUST_SCRAPE_CSV" });
    } else if (mode === "keywordgap") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_KEYWORD_GAP_CSV" });
    } else if (mode === "keywordmagic") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_KEYWORD_MAGIC_CSV" });
    } else if (mode === "kwoverview") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_KW_OVERVIEW_CSV" });
    } else if (mode === "toppages") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_TOP_PAGES_CSV" });
    } else if (mode === "domainoverviewfull") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_DOMAIN_OVERVIEW_FULL_CSV" });
    } else if (mode === "domainoverview") {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_DOMAIN_OVERVIEW_CSV" });
    } else {
      await chrome.runtime.sendMessage({ type: "DOWNLOAD_CSV" });
    }
  } catch (error) {
    console.error("Download error:", error);
  }
});

clearScrapedBtn?.addEventListener("click", async () => {
  try {
    await chrome.runtime.sendMessage({ type: "CLEAR_SCRAPED_DATA" });
    // The clear wiped semrushInputs, so this re-seeds the INPUT list from the
    // bundled input.csv (the count now reflects input.csv instead of stale data).
    await loadSemrushUrlsFromCsv();
    updateInputCounts();
    updateStorageCount();
    semrushErrors = 0;
    semrushDone = 0;
    updateErrorCounts();
    updateDoneCounts();
    if (progressBar) progressBar.style.width = "0%";
    if (progressBar) progressBar.textContent = "0%";
    if (progressCountEl) progressCountEl.textContent = "0/0";
    if (statusEl) statusEl.textContent = "Idle";
    siteStatusMap = {};
    renderSiteStatusList();
    // Reset button states to stopped
    updateButtonStates(false);
  } catch (e) {
    console.error("Clear error:", e);
  }
});

// Toggle Status Table
let isStatusTableVisible = false;

toggleStatusBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  isStatusTableVisible = !isStatusTableVisible;

  if (isStatusTableVisible) {
    statusTableScroll.style.display = "block";
    toggleStatusBtn.querySelector(".chevron-icon").classList.remove("rotated");
  } else {
    statusTableScroll.style.display = "none";
    toggleStatusBtn.querySelector(".chevron-icon").classList.add("rotated");
  }
});

// Also toggle when clicking the header (except the button)
statusTableHeader?.addEventListener("click", (e) => {
  if (e.target !== toggleStatusBtn && !toggleStatusBtn.contains(e.target)) {
    toggleStatusBtn.click();
  }
});

// Save startRow/endRow inputs on change
startRowInput?.addEventListener("input", async () => {
  let startRow = parseInt(startRowInput.value, 10) || 1;
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...settings, startRow },
  });
});

// Auto-adjust on blur (when user leaves the field)
startRowInput?.addEventListener("blur", async () => {
  let startRow = parseInt(startRowInput.value, 10) || 1;
  if (startRow <= 1) {
    startRow = 2;
    startRowInput.value = 2;
    // Save the adjusted value to settings
    const { settings } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({
      settings: { ...settings, startRow },
    });
  }
});

endRowInput?.addEventListener("input", async () => {
  let endRow = parseInt(endRowInput.value, 10) || 0;
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...settings, endRow },
  });
});

// Auto-adjust on blur (when user leaves the field)
endRowInput?.addEventListener("blur", async () => {
  let endRow = parseInt(endRowInput.value, 10);
  if (endRow === 1) {
    endRow = 2;
    endRowInput.value = 2;
    // Save the adjusted value to settings
    const { settings } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({
      settings: { ...settings, endRow },
    });
  }
});

// ========== ERROR LOG TOGGLE ==========
toggleErrorLogBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  isErrorLogVisible = !isErrorLogVisible;

  if (isErrorLogVisible) {
    errorLogScroll.style.display = "block";
    toggleErrorLogBtn.querySelector(".chevron-icon")?.classList.remove("rotated");
  } else {
    errorLogScroll.style.display = "none";
    toggleErrorLogBtn.querySelector(".chevron-icon")?.classList.add("rotated");
  }
});

errorLogHeader?.addEventListener("click", (e) => {
  if (e.target !== toggleErrorLogBtn && !toggleErrorLogBtn?.contains(e.target) &&
      e.target !== retryFailedBtn && !retryFailedBtn?.contains(e.target)) {
    toggleErrorLogBtn?.click();
  }
});

// ========== RETRY FAILED BUTTON ==========
retryFailedBtn?.addEventListener("click", async () => {
  if (errorLog.length === 0) {
    console.log("No failed items to retry");
    return;
  }

  // Get the failed row numbers
  const failedRows = errorLog
    .filter(err => err.rowNumber > 0)
    .map(err => err.rowNumber);

  if (failedRows.length === 0) {
    console.log("No valid row numbers to retry");
    return;
  }

  // Sort and get the range
  failedRows.sort((a, b) => a - b);

  // For now, just send a message to retry these specific items
  // This will trigger a new scrape with just the failed items
  try {
    await chrome.runtime.sendMessage({
      type: "RETRY_FAILED_ITEMS",
      rows: failedRows
    });
    setStatus("Retrying failed items...");
  } catch (error) {
    console.error("Error retrying failed items:", error);
  }
});

// ========== NOTIFICATION TOGGLE ==========
enableNotifications?.addEventListener("change", async (e) => {
  notificationsEnabled = e.target.checked;

  // Save preference
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({
    settings: { ...settings, notificationsEnabled }
  });

  // Request notification permission if enabling
  if (notificationsEnabled && "Notification" in window && Notification.permission === "default") {
    Notification.requestPermission();
  }
});

// Load notification preference on init
(async function loadNotificationPreference() {
  const { settings } = await chrome.storage.local.get("settings");
  notificationsEnabled = !!settings?.notificationsEnabled;
  if (enableNotifications) {
    enableNotifications.checked = notificationsEnabled;
  }
})();
