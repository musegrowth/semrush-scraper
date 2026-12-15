// Just Scrape — generic page reader.
//
// Used for any SEMrush page that has no dedicated scraper (Organic Rankings
// 2.0, Compare Domains, Backlinks, the Organic Research sub-tabs, ...) and as
// a fallback when a dedicated scraper cannot read its report. It takes the
// biggest data table on the page, reads every column it has, scrolls the
// virtualised body so off-screen rows get rendered, and follows an explicitly
// labelled "next page" control until the report runs out.
//
// Nothing on the page is changed except scrolling and the pager: no search,
// no country switch, no sorting — the view the user set up is what gets read.
(function () {
  const GUARD = "__semrushScraper_generic_loaded_v1";
  if (window[GUARD]) {
    console.debug("[JustScrape] Duplicate injection detected; skipping.");
    return;
  }
  window[GUARD] = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let shouldStop = false;
  let isScraping = false;

  // Runaway backstops, not budgets.
  const MAX_PAGES = 1000;
  const MAX_ROWS = 200000;

  function normText(el) {
    if (!el) return "";
    return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function sendLog(message) {
    console.log(`[JustScrape] ${message}`);
    chrome.runtime
      .sendMessage({ type: "LOG", message: `[Just Scrape] ${message}` })
      .catch(() => {});
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // ---------------------------------------------------------------- tables
  // A "table" here is { headers: [...], readRows(): string[][] , root }.
  // Two shapes exist on SEMrush: real <table> elements and the div-based
  // DataTable grid (role="row" / role="columnheader", or data-ui-name markers).

  function htmlTables() {
    const out = [];
    for (const table of document.querySelectorAll("table")) {
      if (!isVisible(table)) continue;
      const headRow =
        table.querySelector("thead tr") ||
        Array.from(table.querySelectorAll("tr")).find((tr) => tr.querySelector("th"));
      if (!headRow) continue;
      const headers = Array.from(headRow.children).map((c) => normText(c));
      if (headers.filter(Boolean).length < 2) continue;

      out.push({
        root: table,
        headers,
        readRows() {
          const rows = [];
          for (const tr of table.querySelectorAll("tr")) {
            if (tr === headRow || tr.closest("thead")) continue;
            const cells = Array.from(tr.children).map((c) => normText(c));
            if (cells.some(Boolean)) rows.push(cells);
          }
          return rows;
        },
      });
    }
    return out;
  }

  const HEADER_CELL_SEL =
    '[role="columnheader"], [data-ui-name="Head.Cell"], [data-ui-name="DataTable.Column"]';
  const BODY_ROW_SEL = '[role="row"], [data-ui-name="Body.Row"], [data-at="table-row"]';

  // Div grids: the header row and the body rows often carry a different
  // number of leading cells (checkbox, expand toggle), so each body cell is
  // assigned to the header whose horizontal span contains the cell's midpoint.
  function gridTables() {
    const byRow = new Map();
    for (const cell of document.querySelectorAll(HEADER_CELL_SEL)) {
      if (!isVisible(cell)) continue;
      if (cell.closest("table")) continue; // handled by htmlTables()
      const row = cell.parentElement;
      if (!row) continue;
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row).push(cell);
    }

    const out = [];
    for (const [headerRow, cells] of byRow) {
      if (cells.length < 2) continue;
      const root =
        headerRow.closest('[role="table"], [role="grid"], [data-ui-name="DataTable"]') ||
        headerRow.parentElement?.parentElement ||
        headerRow.parentElement;
      if (!root) continue;

      const measure = () => {
        // Re-read the header cells each time: a sticky header can shift.
        const current = Array.from(headerRow.children).filter((c) =>
          c.matches(HEADER_CELL_SEL)
        );
        const list = current.length >= 2 ? current : cells;
        return list
          .map((c) => {
            const r = c.getBoundingClientRect();
            return { name: normText(c), left: r.left, right: r.right };
          })
          .filter((s) => s.right > s.left);
      };

      const spans = measure();
      const headers = spans.map((s) => s.name);
      if (headers.filter(Boolean).length < 2) continue;

      out.push({
        root,
        headers,
        readRows() {
          const now = measure();
          if (now.length !== headers.length) return [];
          const rows = [];
          for (const row of root.querySelectorAll(BODY_ROW_SEL)) {
            if (row === headerRow || row.querySelector(HEADER_CELL_SEL)) continue;
            const values = new Array(headers.length).fill("");
            let filled = 0;
            for (const cell of Array.from(row.children)) {
              const r = cell.getBoundingClientRect();
              if (r.width <= 0) continue;
              const mid = r.left + r.width / 2;
              const idx = now.findIndex((s) => mid >= s.left && mid <= s.right);
              if (idx < 0 || values[idx]) continue;
              const text = normText(cell);
              if (text) {
                values[idx] = text;
                filled++;
              }
            }
            if (filled > 0) rows.push(values);
          }
          return rows;
        },
      });
    }
    return out;
  }

  // The page's main table: the one with the most body rows right now.
  function findMainTable() {
    let best = null;
    let bestCount = 0;
    for (const t of [...gridTables(), ...htmlTables()]) {
      const count = t.readRows().length;
      if (count > bestCount) {
        best = t;
        bestCount = count;
      }
    }
    return best;
  }

  async function waitForMainTable(timeoutMs = 20000) {
    const start = Date.now();
    let last = -1;
    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return null;
      const t = findMainTable();
      const count = t ? t.readRows().length : 0;
      if (count > 0 && count === last) return t;
      last = count;
      await sleep(500);
    }
    return findMainTable();
  }

  // ---------------------------------------------------------------- scroll
  function findScroller(from) {
    let node = from;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 4) {
        return {
          get top() { return node.scrollTop; },
          set top(v) { node.scrollTop = v; },
          get viewport() { return node.clientHeight; },
          get extent() { return node.scrollHeight; },
        };
      }
      node = node.parentElement;
    }
    const doc = document.scrollingElement || document.documentElement;
    return {
      get top() { return doc.scrollTop; },
      set top(v) { window.scrollTo(0, v); },
      get viewport() { return window.innerHeight; },
      get extent() { return doc.scrollHeight; },
    };
  }

  // Read the current page of the table, scrolling so virtualised rows render.
  // Rows are keyed by their full text, so overlapping scroll windows store a
  // row once.
  async function collectPage(collected) {
    const first = findMainTable();
    if (!first) return;
    const scroller = findScroller(first.root.querySelector(BODY_ROW_SEL) || first.root);
    const startTop = scroller.top;
    let idle = 0;

    for (let sweep = 0; sweep < 300; sweep++) {
      if (shouldStop) return;
      const table = findMainTable();
      if (!table) return;

      const before = collected.size;
      for (const values of table.readRows()) {
        const key = values.join("\u0001");
        if (!collected.has(key)) collected.set(key, values);
        if (collected.size >= MAX_ROWS) return;
      }

      const atBottom = scroller.top + scroller.viewport >= scroller.extent - 4;
      if (collected.size === before) idle++;
      else idle = 0;
      if (atBottom || idle >= 3) break;

      scroller.top = scroller.top + Math.max(200, scroller.viewport * 0.8);
      await sleep(350);
    }

    // Leave the page where the user had it.
    scroller.top = startTop;
  }

  // ------------------------------------------------------------ pagination
  // Only an EXPLICITLY labelled next control is pressed — guessing at "the
  // last button in a nav" risks clicking something that changes the report.
  function findNextButton() {
    if (window.SemrushPager) return window.SemrushPager.findNextButton();
    const candidates = document.querySelectorAll(
      '[data-ui-name="Pagination.NextPage"], button[aria-label*="next" i], a[aria-label*="next" i], button[title*="next" i]'
    );
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      const disabled =
        el.disabled ||
        el.getAttribute("aria-disabled") === "true" ||
        el.getAttribute("data-disabled") === "true";
      if (!disabled) return el;
    }
    return null;
  }

  function firstRowKey() {
    const t = findMainTable();
    const rows = t ? t.readRows() : [];
    return rows.length ? rows[0].join("\u0001") : "";
  }

  async function waitForPageChange(previousKey, timeoutMs = 30000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;
      const key = firstRowKey();
      if (key && key !== previousKey) return true;
      await sleep(300);
    }
    return false;
  }

  // ---------------------------------------------------------------- run
  function pageTitle() {
    const h1 = document.querySelector("h1");
    return normText(h1) || document.title || location.pathname;
  }

  // `pageLimit` 0 = every page (still capped at MAX_PAGES).
  async function runGenericScrape(subject, walkPages, pageLimit = 0) {
    const cap = pageLimit > 0 ? Math.min(pageLimit, MAX_PAGES) : MAX_PAGES;
    const table = await waitForMainTable();
    if (shouldStop) return;

    if (!table) {
      chrome.runtime.sendMessage({
        type: "JUST_SCRAPE_GENERIC_ERROR",
        subject,
        error: "No data table found on this page",
      });
      return;
    }

    const headers = table.headers.map((h, i) => h || `column_${i + 1}`);
    sendLog(`Reading table with columns: ${headers.join(" | ")}`);

    const collected = new Map();
    let pages = 0;

    for (let page = 1; page <= cap; page++) {
      if (shouldStop) break;
      pages = page;
      const firstKey = firstRowKey();
      const before = collected.size;

      await collectPage(collected);
      if (shouldStop) break;
      sendLog(`Page ${page}: ${collected.size} rows so far`);

      if (page > 1 && collected.size === before) break;
      if (!walkPages || page >= cap || collected.size >= MAX_ROWS) break;

      const next = findNextButton();
      if (!next) break;
      next.click();
      if (!(await waitForPageChange(firstKey))) {
        sendLog(`Pagination stopped after page ${page} (table did not change)`);
        break;
      }
      await sleep(400);
    }

    chrome.runtime.sendMessage({
      type: "JUST_SCRAPE_GENERIC_RESULT",
      subject,
      pageTitle: pageTitle(),
      pageUrl: location.href,
      pages,
      headers,
      rows: Array.from(collected.values()),
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "STOP_SCRAPING") {
      shouldStop = true;
      return;
    }
    if (msg.type !== "RUN_JUST_SCRAPE_GENERIC") return;

    // Acknowledge at once: the background treats a failed send as "script
    // missing" and re-injects, which against a live listener would run twice.
    sendResponse({ started: true });
    if (isScraping) return;

    isScraping = true;
    shouldStop = false;
    runGenericScrape(
      msg.subject || location.href,
      msg.walkPages !== false,
      parseInt(msg.pageLimit, 10) || 0
    )
      .catch((e) => {
        chrome.runtime.sendMessage({
          type: "JUST_SCRAPE_GENERIC_ERROR",
          subject: msg.subject,
          error: e?.message || String(e),
        });
      })
      .finally(() => {
        isScraping = false;
      });
  });
})();
