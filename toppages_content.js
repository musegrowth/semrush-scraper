// Runs on the SEMrush "Top Pages" report (analytics/organic/pages).
//
// Scrapes URL / Traffic / Ref. Domains / Top Keyword for every page row of the
// analysed domain, walking the virtualised grid (rows only exist while they are
// on screen) and then the pagination at the bottom of the table.
//
// Column positions are resolved GEOMETRICALLY: each header cell's horizontal
// span is measured, and a body cell is assigned to the header it sits under.
// Index-based mapping breaks here — the header row and the body rows do not
// carry the same number of leading cells — but the grid is pixel-aligned, so
// "which column is this cell in" is always answerable from its position.
(function () {
  // The background re-injects this file when a sendMessage fails, so a second
  // copy can land on a tab the manifest already covered. Two live listeners
  // would run the scrape twice and report every row twice.
  const GUARD = "__semrushScraper_topPages_loaded_v1";
  if (window[GUARD]) {
    console.debug("[TopPages] Duplicate injection detected; skipping.");
    return;
  }
  window[GUARD] = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let shouldStop = false;

  // Hard ceiling on pagination clicks for one domain, whatever the limits say.
  // This is a runaway backstop for a mis-detected "next" arrow, NOT a scraping
  // budget — set high enough that a real report finishes on its own first, and
  // the run logs whenever it is the thing that stopped a domain.
  const MAX_PAGES = 500;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "STOP_SCRAPING") {
      shouldStop = true;
      console.log("[TopPages] Stop signal received from background");
    }
    if (msg.type === "PING") {
      sendResponse({ status: "ready" });
      return true;
    }
  });

  // ---------------------------------------------------------------- helpers
  function normText(el) {
    if (!el) return "";
    return (el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function sendLog(message) {
    console.log(`[TopPages] ${message}`);
    chrome.runtime
      .sendMessage({ type: "LOG", message: `[TopPages] ${message}` })
      .catch(() => {});
  }

  function currentDbCode() {
    try {
      return (
        new URL(window.location.href).searchParams.get("db") || ""
      ).toLowerCase();
    } catch (e) {
      return "";
    }
  }

  // Every element under `root` that has no element children of its own — the
  // nodes that actually carry the visible captions.
  function leafElements(root) {
    const out = [];
    const nodes = (root || document).querySelectorAll("div, span, th, p, a, button");
    for (const node of nodes) {
      if (node.children.length === 0) out.push(node);
    }
    return out;
  }

  // ------------------------------------------------------------ header lookup
  // The four columns we export, matched against the captions Semrush renders.
  // Anything else in the header row is ignored.
  const COLUMNS = [
    { key: "url", test: (t) => t === "url" },
    { key: "traffic", test: (t) => t === "traffic" },
    { key: "refDomains", test: (t) => /^ref\.?\s*domains?$/.test(t) },
    { key: "topKeyword", test: (t) => /^top\s*keywords?$/.test(t) },
  ];

  // Find the element holding the column captions. Starts from the "URL" caption
  // and climbs until an ancestor turns out to be MEASURABLE — i.e. its direct
  // children are the column cells. Tying the search to measureColumns() rather
  // than to "contains the word Traffic" is what stops it from settling on a
  // wrapper whose children are whole sections instead of cells.
  function findHeaderRow() {
    const urlCaptions = leafElements(document).filter(
      (n) => normText(n).toLowerCase() === "url"
    );

    for (const caption of urlCaptions) {
      let node = caption;
      for (let level = 0; level < 8; level++) {
        node = node.parentElement;
        if (!node || node === document.body) break;
        if (measureColumns(node)) return node;
      }
    }
    return null;
  }

  // Horizontal span of each wanted column, taken from the header cells. Cells
  // are the header row's direct children; a caption nested deeper is attributed
  // to whichever direct child contains it.
  function measureColumns(headerRow) {
    if (!headerRow) return null;

    const spans = {};
    for (const cell of Array.from(headerRow.children)) {
      const text = normText(cell).toLowerCase();
      const column = COLUMNS.find((c) => c.test(text));
      if (!column || spans[column.key]) continue;

      const rect = cell.getBoundingClientRect();
      if (rect.width <= 0) continue;
      spans[column.key] = { left: rect.left, right: rect.left + rect.width };
    }

    // URL and Traffic are the minimum needed to call this a results grid.
    if (!spans.url || !spans.traffic) return null;
    return spans;
  }

  // Which measured column does this cell sit under? Uses the cell's midpoint so
  // padding differences between header and body cannot push it into a neighbour.
  function columnForCell(cell, spans) {
    const rect = cell.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const mid = rect.left + rect.width / 2;

    for (const key of Object.keys(spans)) {
      const span = spans[key];
      if (mid >= span.left && mid <= span.right) return key;
    }
    return null;
  }

  // ---------------------------------------------------------------- row read
  // The URL cell carries the page link plus a small "open in new tab" icon. The
  // href is the real page URL; the visible text can be wrapped or elided, so the
  // href wins whenever it points off Semrush.
  function readUrlCell(cell) {
    for (const a of cell.querySelectorAll("a")) {
      const href = a.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) continue;
      if (/semrush\.com|digitavision\.com|1clkaccess\.store/i.test(href)) continue;
      return href;
    }
    return normText(cell);
  }

  function readKeywordCell(cell) {
    const link = cell.querySelector('[data-ui-name="Link.Text"], a');
    return normText(link) || normText(cell);
  }

  // Numbers arrive as "6.5K" / "1,234" / "-246". Kept exactly as displayed —
  // the raw Semrush figure is what the sheet gets compared against.
  function readNumberCell(cell) {
    return normText(cell).replace(/−/g, "-");
  }

  function readRow(row, spans) {
    const cells = Array.from(row.children);
    if (cells.length === 0) return null;

    const record = { url: "", traffic: "", refDomains: "", topKeyword: "" };
    let matched = 0;

    for (const cell of cells) {
      const key = columnForCell(cell, spans);
      if (!key || record[key]) continue;

      if (key === "url") record.url = readUrlCell(cell);
      else if (key === "topKeyword") record.topKeyword = readKeywordCell(cell);
      else record[key] = readNumberCell(cell);

      if (record[key]) matched++;
    }

    if (!record.url) return null;
    if (record.url.toLowerCase() === "url") return null; // header row leaked in
    if (matched < 2) return null;
    return record;
  }

  // Body rows: the sibling block that follows the header row holds them, one
  // element per row. Falls back to a sweep of the grid when that shape changes.
  function findRowElements(headerRow, spans) {
    if (!headerRow) return [];

    const container = headerRow.nextElementSibling;
    if (container && container.children.length > 0) {
      const direct = Array.from(container.children);
      // Virtualised grids sometimes nest the rows one level deeper, inside a
      // single sized spacer element.
      if (direct.length === 1 && direct[0].children.length > 1) {
        const nested = Array.from(direct[0].children);
        if (nested.some((r) => readRow(r, spans))) return nested;
      }
      if (direct.some((r) => readRow(r, spans))) return direct;
    }

    const scope = headerRow.parentElement || document;
    return Array.from(scope.querySelectorAll("div")).filter(
      (node) =>
        node !== headerRow && node.children.length >= 3 && readRow(node, spans)
    );
  }

  function firstRowUrl() {
    const headerRow = findHeaderRow();
    const spans = measureColumns(headerRow);
    if (!spans) return "";
    for (const row of findRowElements(headerRow, spans)) {
      const record = readRow(row, spans);
      if (record) return record.url;
    }
    return "";
  }

  // ------------------------------------------------------- scroll + collect
  // Rendered rows live inside a scroll container (Semrush ids it
  // igc-ui-kit-rv-scroll-container) — but on some layouts the grid has no scroll
  // box of its own and virtualises against the window instead. Both are wrapped
  // in the same tiny interface so the collector does not care which it got.
  function elementScroller(el) {
    return {
      get top() {
        return el.scrollTop;
      },
      set top(v) {
        el.scrollTop = v;
      },
      get viewport() {
        return el.clientHeight;
      },
      get extent() {
        return el.scrollHeight;
      },
    };
  }

  function windowScroller() {
    const doc = document.scrollingElement || document.documentElement;
    return {
      get top() {
        return doc.scrollTop;
      },
      set top(v) {
        window.scrollTo(0, v);
      },
      get viewport() {
        return window.innerHeight;
      },
      get extent() {
        return doc.scrollHeight;
      },
    };
  }

  function findScrollContainer(from) {
    const named = document.querySelector('[id*="rv-scroll-container"]');
    if (named && named.scrollHeight > named.clientHeight + 4) {
      return elementScroller(named);
    }

    let node = from;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 4) {
        return elementScroller(node);
      }
      node = node.parentElement;
    }

    const doc = document.scrollingElement || document.documentElement;
    if (doc && doc.scrollHeight > window.innerHeight + 4) return windowScroller();
    return null;
  }

  // Put whichever scroller drives the grid back at the top, so a new page of
  // results is read from its first row.
  function resetScroll() {
    const scroller = findScrollContainer(
      findHeaderRow()?.nextElementSibling || findHeaderRow()
    );
    if (scroller) scroller.top = 0;
  }

  // Read every row of the current page, scrolling the virtualised body so rows
  // that have not been rendered yet get a chance to exist. Keyed by URL, so a
  // row seen in two overlapping scroll windows is stored once.
  async function collectCurrentPage(collected, limit) {
    if (!measureColumns(findHeaderRow())) {
      sendLog("Could not locate the Top Pages column headers");
      return;
    }

    const scroller = findScrollContainer(
      findHeaderRow()?.nextElementSibling || findHeaderRow()
    );
    let lastScrollTop = -1;
    let idleSweeps = 0;

    for (let sweep = 0; sweep < 200; sweep++) {
      if (shouldStop) return;

      // Re-measured each sweep: a sticky header can shift as the body scrolls,
      // and a stale span would silently mis-assign every cell.
      const headerRow = findHeaderRow();
      const spans = measureColumns(headerRow);
      if (!spans) return;

      const beforeCount = collected.size;

      for (const row of findRowElements(headerRow, spans)) {
        const record = readRow(row, spans);
        if (!record || collected.has(record.url)) continue;
        collected.set(record.url, record);
        if (limit && collected.size >= limit) return;
      }

      if (!scroller) return; // nothing virtualised — one read is the whole page

      const foundNothing = collected.size === beforeCount;
      const stalled = scroller.top === lastScrollTop;
      const atBottom = scroller.top + scroller.viewport >= scroller.extent - 4;

      if (atBottom && foundNothing) return;
      if (foundNothing && stalled && ++idleSweeps >= 3) return;
      if (!foundNothing || !stalled) idleSweeps = 0;

      lastScrollTop = scroller.top;
      scroller.top = Math.min(
        scroller.extent,
        scroller.top + Math.max(200, scroller.viewport * 0.8)
      );
      await sleep(350);
    }
  }

  // ------------------------------------------------------------- pagination
  // The pager sits in a <nav> under the table. Prefer an explicitly labelled
  // "next" control; otherwise the trailing button in the nav is the arrow.
  function findNextButton() {
    const navs = Array.from(document.querySelectorAll("nav")).filter((nav) =>
      nav.querySelector("button")
    );
    const nav = navs.length ? navs[navs.length - 1] : null;
    if (!nav) return null;

    const buttons = Array.from(nav.querySelectorAll("button"));
    if (buttons.length === 0) return null;

    const labelled = buttons.find((b) => {
      const label = [
        b.getAttribute("aria-label"),
        b.getAttribute("title"),
        b.getAttribute("data-ui-name"),
        b.getAttribute("data-test"),
      ]
        .filter(Boolean)
        .join(" ");
      return /next/i.test(label);
    });
    const candidate = labelled || buttons[buttons.length - 1];

    // A numbered trailing button is a page jump, not the arrow — which means
    // this pager has no next arrow left to press.
    if (!labelled && /^\d+$/.test(normText(candidate))) return null;

    const disabled =
      candidate.disabled ||
      candidate.getAttribute("aria-disabled") === "true" ||
      candidate.getAttribute("data-disabled") === "true";
    return disabled ? null : candidate;
  }

  // Wait until the table shows a different first row than before the click.
  async function waitForPageChange(previousFirstUrl, timeoutMs = 30000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;
      const current = firstRowUrl();
      if (current && current !== previousFirstUrl) return true;
      await sleep(300);
    }
    return false;
  }

  // ------------------------------------------------------------ search box
  // Loading the report straight from the URL is preferred, but Semrush drops an
  // unrecognised ?q= and lands on the tool's empty start page instead. When that
  // happens the domain is typed into the page's own search box, which works
  // whatever the query parameter is actually called.

  // React keeps its own copy of an input's value. Assigning `input.value`
  // updates what you SEE but not what React submits, so Search would run with
  // an empty query. Going through the native setter keeps the two in sync.
  function setNativeValue(input, value) {
    const proto = Object.getPrototypeOf(input);
    const desc =
      Object.getOwnPropertyDescriptor(proto, "value") ||
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (desc && desc.set) desc.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findSearchBox() {
    const selectors = [
      'input[data-test="searchbar_input"]',
      'input[placeholder*="Enter domain" i]',
      'input[placeholder*="domain" i]',
      'input[data-at="searchbar_input"]',
    ];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) return el;
    }
    const visible = (el) =>
      !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    return (
      Array.from(document.querySelectorAll('input[type="search"], input[type="text"]'))
        .filter(visible)
        .find((el) => !/keyword/i.test(el.getAttribute("placeholder") || "")) || null
    );
  }

  // The results view offers Root Domain / Subdomain / Exact URL. Top Pages is a
  // site report, so Root Domain is the one we want; absent on the start page,
  // where the search defaults to it anyway.
  async function selectRootDomainType() {
    const trigger = document.querySelector(
      'button[data-test="searchbar_searchtype_trigger"], [data-test="searchbar_searchtype_trigger"], [data-at="searchbar-searchtype-trigger"]'
    );
    if (!trigger) return;

    trigger.click();
    await sleep(400);

    const options = document.querySelectorAll(
      '[data-ui-name="Select.Option"], [role="option"], div[data-at="select-option"]'
    );
    for (const wanted of ["root domain", "domain"]) {
      for (const option of options) {
        if (normText(option).toLowerCase() === wanted) {
          option.click();
          await sleep(300);
          return;
        }
      }
    }
    // Nothing matched — close the dropdown so it cannot swallow the Search click.
    trigger.click();
    await sleep(200);
  }

  async function clickSearchButton(input) {
    const button = document.querySelector(
      'button[data-test="searchbar_search_submit"], button[aria-label="Search"], button[type="submit"]'
    );
    if (button) {
      button.click();
      return true;
    }

    for (const b of document.querySelectorAll("button")) {
      if (normText(b).toLowerCase() === "search") {
        b.click();
        return true;
      }
    }

    if (input) {
      ["keydown", "keypress", "keyup"].forEach((type) => {
        input.dispatchEvent(
          new KeyboardEvent(type, { key: "Enter", keyCode: 13, bubbles: true })
        );
      });
      return true;
    }
    return false;
  }

  async function searchDomain(domain) {
    const input = findSearchBox();
    if (!input) {
      sendLog("Search box not found on the Top Pages page");
      return false;
    }

    input.focus();
    setNativeValue(input, "");
    await sleep(100);
    setNativeValue(input, domain);

    // Dismiss the search-history suggestions, which otherwise sit over the
    // Search button and swallow the click.
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true })
    );
    await sleep(300);

    await selectRootDomainType();
    sendLog(`Searching for "${domain}" via the page search box`);
    return clickSearchButton(input);
  }

  // Confirm the report is showing the domain we asked for before any row is
  // read. Domains are loaded by navigation, so ?q= is authoritative — without
  // this check a slow SPA re-render would hand back the PREVIOUS domain's
  // pages, which look like perfectly valid data.
  async function waitForDomainApplied(domain, timeoutMs = 20000) {
    const target = String(domain || "").trim().toLowerCase();
    if (!target) return true;

    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;
      try {
        const q = (new URL(window.location.href).searchParams.get("q") || "")
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, "")
          .replace(/^www\./, "")
          .replace(/\/$/, "");
        if (q === target) return true;
      } catch (e) {
        /* ignore malformed URLs */
      }

      // The report can render before the address bar settles, so a heading that
      // names the domain counts as applied too.
      for (const heading of document.querySelectorAll('h1, h2, [data-ui-name="Title"]')) {
        if (normText(heading).toLowerCase().includes(target)) return true;
      }

      await sleep(200);
    }
    return false;
  }

  // Rows have to be present before anything is read; they stream in, so the
  // first non-zero count is not the final one.
  async function waitForTableData(timeoutMs = 60000) {
    const start = Date.now();
    let lastCount = -1;
    let stableChecks = 0;

    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;

      const headerRow = findHeaderRow();
      const spans = measureColumns(headerRow);
      let count = 0;
      if (spans) {
        for (const row of findRowElements(headerRow, spans)) {
          if (readRow(row, spans)) count++;
        }
      }

      if (count > 0) {
        if (count === lastCount) {
          if (++stableChecks >= 2) {
            console.log(`[TopPages] Table ready with ${count} visible rows`);
            return true;
          }
        } else {
          lastCount = count;
          stableChecks = 0;
        }
      }

      await sleep(300);
    }

    console.log("[TopPages] Timeout waiting for table data");
    return false;
  }

  // --------------------------------------------------------------- main run
  // `skipSearch` is Just Scrape: the tab is already parked on a Top Pages report
  // the user opened themselves, so there is no domain to apply and nothing to
  // type — read the table where it stands.
  async function runTopPagesScrape(domain, rowNumber, rowLimit, pageLimit, skipSearch) {
    const limit = rowLimit > 0 ? rowLimit : 0;
    // Two independent caps — rows collected and table pages walked. Whichever
    // is reached first ends the domain. MAX_PAGES still backstops both.
    const pageCap = pageLimit > 0 ? Math.min(pageLimit, MAX_PAGES) : MAX_PAGES;
    console.log(
      `[TopPages] Starting scrape for ${domain} (rows ${limit || "all"}, pages ${pageLimit || "all"})`
    );

    try {
      // The background loads /analytics/toppages/?q=<domain>. Semrush drops a
      // query it does not recognise and shows the empty start page instead, so
      // a short wait decides between "already there" and "type it in".
      let onDomain = skipSearch ? true : await waitForDomainApplied(domain, 6000);
      if (shouldStop) return;

      if (!onDomain) {
        const searched = await searchDomain(domain);
        if (shouldStop) return;
        if (!searched) {
          chrome.runtime.sendMessage({
            type: "TOP_PAGES_ERROR",
            domain,
            rowNumber,
            error: "Could not enter the domain in the Top Pages search box",
          });
          return;
        }
        onDomain = await waitForDomainApplied(domain, 30000);
        if (shouldStop) return;
      }

      if (!onDomain) {
        chrome.runtime.sendMessage({
          type: "TOP_PAGES_ERROR",
          domain,
          rowNumber,
          error: "Report is not showing the requested domain",
        });
        return;
      }

      const loaded = await waitForTableData(60000);
      if (shouldStop) return;

      if (!loaded) {
        chrome.runtime.sendMessage({
          type: "TOP_PAGES_ERROR",
          domain,
          rowNumber,
          error: "Top Pages table did not load",
        });
        return;
      }

      const collected = new Map();
      let reportedCount = 0;

      for (let page = 1; page <= pageCap; page++) {
        if (shouldStop) break;

        // Captured BEFORE the page is read, so the pagination click below has a
        // reference row to detect the table swapping over.
        const firstUrlOnThisPage = firstRowUrl();

        const countBeforePage = collected.size;
        await collectCurrentPage(collected, limit);
        if (shouldStop) break;

        // Stream what is new so the popup counters move during long domains.
        const rows = Array.from(collected.values());
        if (rows.length > reportedCount) {
          chrome.runtime.sendMessage({
            type: "TOP_PAGES_PAGE_RESULT",
            domain,
            rowNumber,
            db: currentDbCode(),
            rows: rows.slice(reportedCount),
          });
          reportedCount = rows.length;
        }

        // A page that adds nothing means the pager handed back a table we have
        // already read — the end of the report, or a "next" click that did not
        // take. Either way there is nothing more to walk.
        if (page > 1 && collected.size === countBeforePage) {
          sendLog(`Stopping at page ${page}: no rows we had not already collected`);
          break;
        }

        if (limit && collected.size >= limit) break;

        // Say when a cap cut the run short, so a partial export is never
        // mistaken for the whole report.
        if (page >= pageCap) {
          if (pageLimit > 0) {
            sendLog(`Stopping ${domain} at the ${pageLimit}-page limit`);
          } else {
            sendLog(`Stopping ${domain} at the ${MAX_PAGES}-page ceiling`);
          }
          break;
        }

        const next = findNextButton();
        if (!next) break;

        next.click();
        resetScroll();
        const changed = await waitForPageChange(firstUrlOnThisPage);
        if (!changed) {
          sendLog(`Pagination stopped after page ${page} (table did not change)`);
          break;
        }
        await sleep(400);
      }

      const all = Array.from(collected.values());
      const rows = limit ? all.slice(0, limit) : all;

      chrome.runtime.sendMessage({
        type: "TOP_PAGES_RESULT",
        domain,
        rowNumber,
        db: currentDbCode(),
        rows,
      });

      console.log(`[TopPages] Completed ${domain} — ${rows.length} pages`);
    } catch (error) {
      console.error("[TopPages] Error during scrape:", error);
      chrome.runtime.sendMessage({
        type: "TOP_PAGES_ERROR",
        domain,
        rowNumber,
        error: error.message,
      });
    }
  }

  // One scrape per document. The background dispatches the job, and a reloaded
  // page can be handed the same job again — without this, both would run in the
  // same document and every row would be reported twice.
  let isScraping = false;

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "RUN_TOP_PAGES") {
      (async () => {
        if (isScraping) {
          console.log("[TopPages] Ignoring RUN_TOP_PAGES (a scrape is already running).");
          return;
        }

        const [runningStatus, stopStatus] = await Promise.all([
          chrome.runtime.sendMessage({ type: "CHECK_RUNNING_STATUS" }).catch(() => null),
          chrome.runtime.sendMessage({ type: "CHECK_STOP_STATUS" }).catch(() => null),
        ]);

        if (!runningStatus?.isTopPagesRunning || stopStatus?.stopRequested) {
          console.log("[TopPages] Ignoring RUN_TOP_PAGES (not running or stop requested).");
          return;
        }
        if (isScraping) return; // a second message can land during the awaits

        shouldStop = false;
        isScraping = true;
        const { domain, rowNumber, rowLimit, pageLimit, skipSearch } = msg;
        try {
          await runTopPagesScrape(
            domain,
            rowNumber,
            parseInt(rowLimit, 10) || 0,
            parseInt(pageLimit, 10) || 0,
            !!skipSearch
          );
        } finally {
          isScraping = false;
        }
      })();
    }
  });

  console.log("[TopPages] Content script loaded and ready");

  // Tell the background this document is live. If a run is in flight — because
  // the in-page search navigated the tab and killed the previous document —
  // it will hand the domain back and the scrape picks up where it left off.
  chrome.runtime.sendMessage({ type: "TOP_PAGES_READY" }).catch(() => {});
})();
