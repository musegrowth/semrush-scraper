// Runs on SEMrush Keyword Magic Tool page
//
// Scrapes the FIRST PAGE of the results table only — no pagination, no country
// loop. Columns taken per row: Keyword, Intent, Volume, KD.
// The selected database (e.g. "United States") is recorded alongside them.
(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Semrush's default view is whatever tab the account last used (Broad Match
  // in most cases). Set this to true to force the "All Keywords" tab first.
  const FORCE_ALL_KEYWORDS_TAB = false;

  let shouldStop = false;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "STOP_SCRAPING") {
      shouldStop = true;
      console.log("[KeywordMagic] Stop signal received from background");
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

  // React keeps its own copy of an input's value. Assigning `input.value`
  // updates what you SEE but not what React submits, so Search would run with
  // the previous keyword. Going through the native setter fires React's
  // tracker and keeps the two in sync.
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

  // Dismiss the search-history suggestions, which otherwise sit over the
  // Search button and swallow the click.
  function closeSuggestions(input) {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true })
    );
  }

  // Confirm the page is actually showing the keyword we asked for before any
  // data is read — otherwise a failed submit silently yields the previous
  // keyword's numbers.
  async function waitForSearchApplied(keyword, timeoutMs = 25000) {
    const target = keyword.trim().toLowerCase();
    if (!target) return true;

    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;

      try {
        const q = new URL(window.location.href).searchParams.get("q") || "";
        if (q.trim().toLowerCase() === target) return true;
      } catch (e) {
        /* ignore malformed URLs */
      }

      for (const heading of document.querySelectorAll('h1, h2, [data-ui-name="Title"]')) {
        const text = normText(heading).toLowerCase();
        if (text.includes(target)) return true;
      }

      await sleep(200);
    }
    return false;
  }

  function sendWarning(message) {
    console.warn(`[KeywordMagic] ${message}`);
    chrome.runtime.sendMessage({ type: "LOG", message: `[KeywordMagic] ${message}` }).catch(() => {});
  }

  // Database/country handling lives in country_select.js (shared with KW Overview).
  function getCurrentCountryName() {
    return window.KwsCountry?.getCurrentCountryName() || "Unknown";
  }

  // ------------------------------------------------------------ table lookup
  function rowCells(row) {
    let cells = row.querySelectorAll('td, [role="cell"], [role="columnheader"], th');
    if (!cells.length) cells = row.children;
    return Array.from(cells);
  }

  // The results table is the one whose header carries both Keyword and Volume.
  function findResultsTable() {
    const tables = document.querySelectorAll('table, [role="table"], [data-ui-name="Table"]');
    for (const table of tables) {
      const headerText = normText(
        table.querySelector('thead, [role="rowgroup"]') || table
      ).toLowerCase();
      if (headerText.includes("keyword") && headerText.includes("volume")) return table;
    }
    return tables[0] || null;
  }

  // Map the columns we want to their positions, so a changed column order (or
  // the leading checkbox column) can't shift the values.
  function columnIndexes(table) {
    const headerRow =
      table.querySelector('thead tr') ||
      table.querySelector('[role="row"]') ||
      null;
    if (!headerRow) return null;

    const indexes = {};
    rowCells(headerRow).forEach((cell, index) => {
      const text = normText(cell).toLowerCase();
      if (!text) return;
      if (indexes.keyword === undefined && text === "keyword") indexes.keyword = index;
      else if (indexes.volume === undefined && text === "volume") indexes.volume = index;
      // "KD %" (sometimes "KD" or "Keyword Difficulty"). Optional: a table
      // without it still yields keyword + volume.
      else if (indexes.kd === undefined && /^(kd\b|keyword difficulty)/.test(text)) indexes.kd = index;
    });

    return indexes.keyword !== undefined && indexes.volume !== undefined ? indexes : null;
  }

  function dataRows(table) {
    const body = table.querySelector("tbody");
    const rows = body
      ? body.querySelectorAll('tr, [role="row"]')
      : table.querySelectorAll('[role="row"], tr');

    // Drop header rows. Semrush marks them either as <th> cells or, in the
    // div-based layout, as role="columnheader" — both must be excluded.
    return Array.from(rows).filter(
      (row) => !row.querySelector('th, [role="columnheader"]')
    );
  }

  // ---------------------------------------------------- virtualised grid path
  // Semrush also renders this table as plain <div>s inside a scroll container
  // (igc-ui-kit-*-scroll-container) with no table/role markup at all. Nothing
  // semantic to key off there, so rows are found from the keyword links.

  // KD cell text -> "0".."100", or "" when the cell is empty / "n/a". The cell
  // pairs the number with a coloured dot, so only the number is kept.
  function cleanKd(text) {
    const m = String(text || "").match(/^\s*(\d{1,3})\s*%?\s*$/);
    return m && parseInt(m[1], 10) <= 100 ? m[1] : "";
  }

  // Leaf texts of a row, in visual order: keyword, intent, volume, KD, updated.
  function leafTexts(row) {
    const out = [];
    for (const node of row.querySelectorAll("*")) {
      if (node.children.length > 0) continue;
      const text = normText(node);
      if (text) out.push(text);
    }
    return out;
  }

  // The grid: the container whose header carries both "Keyword" and "Volume".
  // Scoping here is what keeps the left-hand topic sidebar ("agency 34",
  // "b2b 22" — also link + number) out of the results.
  function findGridScope() {
    for (const node of document.querySelectorAll("div, span, th, p")) {
      if (node.children.length > 0) continue;
      if (normText(node) !== "Keyword") continue;

      let ancestor = node;
      for (let level = 0; level < 6; level++) {
        ancestor = ancestor.parentElement;
        if (!ancestor) break;

        const hasVolume = Array.from(ancestor.querySelectorAll("*")).some(
          (n) => n.children.length === 0 && normText(n) === "Volume"
        );
        if (hasVolume) return ancestor.parentElement || ancestor;
      }
    }
    return null;
  }

  // The row containing this keyword link. The keyword must be one of the first
  // texts in the container, which stops the climb at the row: one level up the
  // first text belongs to a different row. Link count is deliberately NOT used
  // — real rows carry a second link in the "Updated / Refresh" cell.
  function findGridRow(link, keyword, scope) {
    let node = link;

    for (let level = 0; level < 6; level++) {
      node = node.parentElement;
      if (!node) return null;
      if (scope && !scope.contains(node)) return null;
      if (node.closest("aside, nav")) return null;

      const leaves = leafTexts(node);
      const kwIndex = leaves.findIndex((t) => t === keyword || t.startsWith(keyword));
      if (kwIndex === -1 || kwIndex > 1) continue;

      const after = leaves.slice(kwIndex + 1);
      if (leaves.length >= 3 && after.some((t) => /^\d[\d,.]*$/.test(t))) {
        return { row: node, after };
      }
    }
    return null;
  }

  function collectGridRows(scope, limit) {
    const root = scope || document;
    const links = root.querySelectorAll('a, [data-ui-name="Link.Text"]');
    const seen = new Set();
    const results = [];

    for (const link of links) {
      if (limit && results.length >= limit) break;

      const keyword = normText(link);
      if (!keyword || seen.has(keyword)) continue;
      if (keyword.toLowerCase() === "keyword") continue;

      const found = findGridRow(link, keyword, scope);
      if (!found) continue;

      // Volume is the first bare number after the keyword: Intent ("n/a", "I")
      // is not numeric, KD comes later, and "1 month" is not a bare number.
      const volumeIndex = found.after.findIndex((t) => /^\d[\d,.]*$/.test(t));
      if (volumeIndex === -1) continue;
      const volume = found.after[volumeIndex];

      // KD is the next whole number 0-100 after Volume: Trend is a chart with
      // no text, and CPC (the column after KD) always carries a decimal point.
      const kdText = found.after
        .slice(volumeIndex + 1)
        .find((t) => /^\d{1,3}%?$/.test(t) || /^n\/a$/i.test(t));

      seen.add(keyword);
      results.push({ keyword, volume: volume.replace(/,/g, ""), kd: cleanKd(kdText) });
    }

    return results;
  }

  function scrapeGridRows(limit) {
    const scoped = collectGridRows(findGridScope(), limit);
    if (scoped.length > 0) return scoped;
    // Header not found (or it lives outside the row container) — sweep the page.
    return collectGridRows(null, limit);
  }

  // Read the visible first page, at most `limit` rows. Tries the semantic table
  // first and falls back to the virtualised grid.
  function scrapeFirstPage(limit, quiet) {
    const table = findResultsTable();
    const results = [];

    if (table) {
      const indexes = columnIndexes(table);

      for (const row of dataRows(table)) {
        if (limit && results.length >= limit) break;
        const cells = rowCells(row);
        if (cells.length === 0) continue;

        let keyword = "";
        let volume = "";
        let kd = "";

        if (indexes) {
          keyword = normText(cells[indexes.keyword]);
          volume = normText(cells[indexes.volume]);
          if (indexes.kd !== undefined) kd = cleanKd(normText(cells[indexes.kd]));
        } else {
          const link = row.querySelector('[data-ui-name="Link.Text"], a');
          keyword = normText(link);
          volume = normText(row.querySelector('[data-testid="table-cell-volume"]'));
        }

        // The keyword cell also holds icons/buttons; keep the link text when present.
        const link = row.querySelector('[data-ui-name="Link.Text"], a');
        const linkText = normText(link);
        if (linkText) keyword = linkText;

        if (!keyword) continue;
        if (keyword.toLowerCase() === "keyword") continue; // unmarked header row

        results.push({ keyword, volume: volume.replace(/,/g, ""), kd });
      }
    }

    if (results.length === 0) {
      const grid = scrapeGridRows(limit);
      if (grid.length > 0) {
        if (!quiet) console.log(`[KeywordMagic] Read ${grid.length} rows from the div grid`);
        return grid;
      }
    }

    if (!quiet) console.log(`[KeywordMagic] Scraped ${results.length} rows from the first page`);
    return results;
  }

  // --------------------------------------------------------------- page flow
  async function enterKeyword(keyword) {
    const searchbarSelectors = [
      'input[data-test="searchbar_input"]',
      'input[placeholder*="Enter keyword"]',
      'input[placeholder*="keyword"]',
      'input[data-test="kmt-input"]',
      'input[type="text"][class*="search"]',
    ];

    let input = null;
    const startTime = Date.now();
    while (Date.now() - startTime < 5000) {
      for (const selector of searchbarSelectors) {
        input = document.querySelector(selector);
        if (input) break;
      }
      if (input) break;
      await sleep(100);
    }

    if (!input) {
      console.log("[KeywordMagic] Searchbar input not found");
      return false;
    }

    input.focus();

    const clearBtn = document.querySelector(
      'button[data-test="searchbar_clear_input"], button[aria-label="Clear"]'
    );
    if (clearBtn) {
      clearBtn.click();
      await sleep(300);
    }

    input.focus();
    setNativeValue(input, "");
    await sleep(100);

    setNativeValue(input, keyword);
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    closeSuggestions(input);
    await sleep(300);

    console.log(`[KeywordMagic] Entered keyword: ${keyword}`);
    return true;
  }

  async function clickSearchButton() {
    const searchBtn = document.querySelector(
      'button[data-test="searchbar_search_submit"], button[aria-label="Search"], button[data-testid="search-button"], button[type="submit"], button[data-test="kmt-search-button"]'
    );
    if (searchBtn) {
      searchBtn.click();
      return true;
    }

    for (const btn of document.querySelectorAll("button")) {
      if ((btn.textContent || "").trim().toLowerCase() === "search") {
        btn.click();
        return true;
      }
    }

    const searchInput = document.querySelector(
      'input[data-test="searchbar_input"], input[placeholder*="keyword"]'
    );
    if (searchInput) {
      ["keydown", "keypress", "keyup"].forEach((type) => {
        searchInput.dispatchEvent(
          new KeyboardEvent(type, { key: "Enter", keyCode: 13, bubbles: true })
        );
      });
      return true;
    }

    console.log("[KeywordMagic] Search button not found");
    return false;
  }

  function countRealRows() {
    return scrapeFirstPage(0, true).length;
  }

  // Ready once rows carrying a keyword have appeared AND the count has stopped
  // changing — rows stream in, so the first non-zero count is not the last.
  // Deliberately no "is a spinner/skeleton showing?" check: those class names
  // are guesswork, and one stray match would stall every keyword. Skeleton rows
  // carry no keyword text, so they simply never count.
  async function waitForTableData(timeoutMs = 60000) {
    const start = Date.now();
    let lastCount = -1;
    let stableChecks = 0;

    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;

      const count = countRealRows();
      if (count > 0) {
        if (count === lastCount) {
          if (++stableChecks >= 2) {
            console.log(`[KeywordMagic] Table ready with ${count} rows`);
            return true;
          }
        } else {
          lastCount = count;
          stableChecks = 0;
        }
      }

      await sleep(300);
    }

    console.log("[KeywordMagic] Timeout waiting for table data");
    return false;
  }

  async function ensureAllKeywordsSelected() {
    const tabs = document.querySelectorAll(
      'button[data-ui-name="Pills.Item"], button[role="tab"], [role="tab"]'
    );

    for (const tab of tabs) {
      const text = (tab.textContent || "").trim().toLowerCase();
      if (!text.includes("all keywords")) continue;
      if (tab.getAttribute("aria-selected") === "true") return;

      tab.click();
      await sleep(300);
      await waitForTableData(15000);
      return;
    }
  }

  // --------------------------------------------------------------- main run
  // Just Scrape: read the table page by page. `pageLimit` 0 = every page.
  // Each page is streamed as its own KEYWORD_MAGIC_PAGE_RESULT so the popup
  // counter moves while a long report is walked.
  async function scrapeAllPages(keyword, rowNumber, country, pageLimit) {
    const pager = window.SemrushPager;
    const cap = pager ? pager.pageCap(pageLimit) : 1;
    const seen = new Set();
    const all = [];
    const firstKeyword = () => scrapeFirstPage(1, true)[0]?.keyword || "";

    for (let page = 1; page <= cap; page++) {
      if (shouldStop) break;

      const fresh = scrapeFirstPage(0, true).filter((r) => {
        if (seen.has(r.keyword)) return false;
        seen.add(r.keyword);
        return true;
      });
      if (page > 1 && fresh.length === 0) break; // pager handed back a page we had

      if (fresh.length > 0) {
        all.push(...fresh.map((r) => ({ ...r, country })));
        chrome.runtime.sendMessage({
          type: "KEYWORD_MAGIC_PAGE_RESULT",
          keyword,
          rowNumber,
          country,
          rows: fresh,
        });
      }

      const info = pager ? pager.pageInfo() : {};
      chrome.runtime
        .sendMessage({
          type: "LOG",
          message: `[Just Scrape] Keyword Magic page ${page}${info.total ? `/${info.total}` : ""}: +${fresh.length} (total ${all.length})`,
        })
        .catch(() => {});

      if (page >= cap || !pager) break;
      const moved = await pager.goNext(firstKeyword, { shouldStop: () => shouldStop });
      if (!moved) break;
    }
    return all;
  }

  async function runKeywordMagicScrape(keyword, rowNumber, wantedCountry, topCountry, countryCount, kwPerCountry, skipSearch, walkPages = false, pageLimit = 0) {
    console.log(`[KeywordMagic] Starting scrape for keyword: ${keyword}`);

    try {
      // skipSearch: background already loaded ?q=<keyword>&db=<country>, so the
      // page is on the right keyword and database — go straight to the table.
      if (!skipSearch) {
        const entered = await enterKeyword(keyword);
        if (!entered) {
          chrome.runtime.sendMessage({
            type: "KEYWORD_MAGIC_ERROR",
            keyword,
            rowNumber,
            error: "Could not enter keyword in search box",
          });
          return;
        }

        if (shouldStop) return;
        await sleep(150);

        const searched = await clickSearchButton();
        if (!searched) {
          chrome.runtime.sendMessage({
            type: "KEYWORD_MAGIC_ERROR",
            keyword,
            rowNumber,
            error: "Could not click Search button",
          });
          return;
        }

        if (shouldStop) return;

        // Make sure the page switched to THIS keyword before reading anything —
        // a submit that silently failed would otherwise yield the previous
        // keyword's table.
        const applied = await waitForSearchApplied(keyword);
        if (shouldStop) return;
        if (!applied) {
          chrome.runtime.sendMessage({
            type: "KEYWORD_MAGIC_ERROR",
            keyword,
            rowNumber,
            error: "Search did not apply (page still shows the previous keyword)",
          });
          return;
        }
      }

      const loaded = await waitForTableData(60000);
      if (shouldStop) return;

      if (!loaded) {
        chrome.runtime.sendMessage({
          type: "KEYWORD_MAGIC_ERROR",
          keyword,
          rowNumber,
          error: "Results table did not load",
        });
        return;
      }

      // Pick the databases to visit. Top-country mode walks the first N in the
      // dropdown (Semrush lists them by relevance); otherwise it is a single
      // database — the one the user picked, or whatever the page is on.
      let targets = [];
      if (topCountry) {
        if (await window.KwsCountry?.openCountryDropdown()) {
          targets = (window.KwsCountry?.getCountryOptions() || [])
            .slice(0, Math.max(1, countryCount || 1))
            .map((c) => c.name);
        }
        if (targets.length === 0) {
          sendWarning("Could not read the database list — using the current country");
        }
      } else if (wantedCountry) {
        targets = [wantedCountry];
      }

      const allRows = [];
      const countriesUsed = [];

      // No target list: scrape whatever database the page is already on.
      if (targets.length === 0) targets = [null];

      for (const target of targets) {
        if (shouldStop) return;

        if (target) {
          const selected = await window.KwsCountry?.selectCountryByName(
            target,
            () => waitForTableData(20000)
          );
          if (!selected) {
            sendWarning(`Could not select country "${target}" — skipping it`);
            continue;
          }
        }

        if (shouldStop) return;

        const country = getCurrentCountryName();

        if (walkPages) {
          countriesUsed.push(country);
          allRows.push(...(await scrapeAllPages(keyword, rowNumber, country, pageLimit)));
          continue;
        }

        const rows = scrapeFirstPage(kwPerCountry);
        countriesUsed.push(country);

        // Store per country so the popup counters move as the run progresses.
        if (rows.length > 0) {
          allRows.push(...rows.map((r) => ({ ...r, country })));
          chrome.runtime.sendMessage({
            type: "KEYWORD_MAGIC_PAGE_RESULT",
            keyword,
            rowNumber,
            country,
            rows,
          });
        }
      }

      chrome.runtime.sendMessage({
        type: "KEYWORD_MAGIC_RESULT",
        keyword,
        rowNumber,
        country: countriesUsed.join(" | ") || getCurrentCountryName(),
        rows: allRows,
      });

      console.log(
        `[KeywordMagic] Completed ${keyword} — ${allRows.length} rows from ${countriesUsed.length} database(s)`
      );
    } catch (error) {
      console.error("[KeywordMagic] Error during scrape:", error);
      chrome.runtime.sendMessage({
        type: "KEYWORD_MAGIC_ERROR",
        keyword,
        rowNumber,
        error: error.message,
      });
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "RUN_KEYWORD_MAGIC") {
      (async () => {
        const [runningStatus, stopStatus] = await Promise.all([
          chrome.runtime.sendMessage({ type: "CHECK_RUNNING_STATUS" }).catch(() => null),
          chrome.runtime.sendMessage({ type: "CHECK_STOP_STATUS" }).catch(() => null),
        ]);

        if (!runningStatus?.isKeywordMagicRunning || stopStatus?.stopRequested) {
          console.log("[KeywordMagic] Ignoring RUN_KEYWORD_MAGIC (not running or stop requested).");
          return;
        }

        shouldStop = false;
        const {
          keyword,
          rowNumber,
          country,
          topCountry,
          countryCount,
          kwPerCountry,
          skipSearch,
          walkPages,
          pageLimit,
        } = msg;
        runKeywordMagicScrape(
          keyword,
          rowNumber,
          country,
          !!topCountry,
          countryCount,
          kwPerCountry,
          !!skipSearch,
          !!walkPages,
          parseInt(pageLimit, 10) || 0
        );
      })();
    }
  });

  console.log("[KeywordMagic] Content script loaded and ready");
})();
