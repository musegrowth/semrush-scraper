// Runs on SEMrush Keyword Overview page (/analytics/keywordoverview/)
//
// Scrapes, per keyword:
//   1. Volume                (e.g. 135.0K)
//   2. Keyword Difficulty    (e.g. 88%)
//   3. Global Volume         (e.g. 380.3K) + its per-country breakdown
//   4. Keyword Variations    (top rows: keyword / volume / KD %)
//   5. Questions             (top rows: keyword / volume / KD %)
// plus the keyword itself and the selected country database.
(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // How many rows to take from the Global Volume list. Semrush shows six plus
  // an "Other" bucket without clicking "View all"; the extra headroom just
  // means a larger "Countries" setting is not silently clipped by this constant
  // before the background gets to see the ranking.
  const MAX_GLOBAL_COUNTRIES = 12;

  // Rows taken from the Keyword Variations and Questions tables — this mode
  // reads the overview panels as rendered, so it is not user-configurable.
  const maxIdeaRows = 5;

  // A metric value looks like 135.0K / 88% / 1,234 / 0.08 / $3.07
  const VALUE_RE = /^\$?[\d][\d.,]*\s*[KMB]?%?$/i;

  // Same value, but found *inside* a short string. Needed because Semrush glues
  // a country flag onto the number ("1.3K🇺🇸") and a caption onto the difficulty
  // ("32%Possible") — a strict full-string test misses both.
  const VALUE_IN_TEXT = /(\$?\d[\d.,]*\s*[KMB]?%?)/i;

  function extractValue(text) {
    if (!text || text.length > 20) return "";
    const match = text.match(VALUE_IN_TEXT);
    return match ? match[1].replace(/\s+/g, "") : "";
  }

  let shouldStop = false;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "STOP_SCRAPING") {
      shouldStop = true;
      console.log("[KWOverview] Stop signal received from background");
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

  // EVERY element whose entire text is exactly `label`, nearest-to-leaf first.
  //
  // A single "best guess" is not enough: the ideas tables carry a "Volume"
  // column header that looks identical to the Volume metric caption, and the
  // header has no value beside it. Callers walk this list until one candidate
  // actually yields data, so a decoy costs nothing.
  // Elements that can hold a caption — used only by the fallback scan.
  const LABEL_TAGS = "span,div,p,label,h1,h2,h3,h4,h5,h6,strong,b,td,th,a,li";

  const textIs = (raw, wanted) =>
    !!raw && raw.replace(/\s+/g, " ").trim().toLowerCase() === wanted;

  // Length gate: rejects nearly every node without running the regex.
  const couldBeLabel = (raw, wanted) =>
    !!raw && raw.length >= wanted.length && raw.length <= wanted.length + 24;

  // Walk text nodes rather than elements. Reading textContent on every element
  // concatenates each one's whole subtree, and this page has ~9k elements —
  // measured at ~10x the cost of this walk, paid several times a second inside
  // every wait loop.
  function scanLabelTextNodes(wanted) {
    const matches = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

    let text;
    while ((text = walker.nextNode())) {
      const raw = text.nodeValue;
      if (!couldBeLabel(raw, wanted) || !textIs(raw, wanted)) continue;

      // Climb while the ancestor still says nothing but the label, so callers
      // that want the wrapper rather than the leaf still find it.
      let node = text.parentElement;
      for (let up = 0; node && up < 4; up++) {
        if (!textIs(node.textContent, wanted)) break;
        if (!matches.includes(node)) matches.push(node);
        node = node.parentElement;
      }
    }
    return matches;
  }

  // Exhaustive version, for a caption split across elements
  // (<span>Global</span> <span>Volume</span>) — the text walk cannot see those
  // because neither half equals the label on its own.
  function scanLabelElements(wanted, matches) {
    for (const node of document.querySelectorAll(LABEL_TAGS)) {
      if (node.childElementCount > 3) continue;
      const raw = node.textContent;
      if (!couldBeLabel(raw, wanted) || !textIs(raw, wanted)) continue;
      if (!matches.includes(node)) matches.push(node);
    }
    return matches;
  }

  function findLabelNodes(label) {
    const wanted = label.toLowerCase();

    const matches = scanLabelTextNodes(wanted);
    if (matches.length === 0) scanLabelElements(wanted, matches);

    matches.sort(
      (a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length
    );
    return matches;
  }

  function findLabelNode(label) {
    return findLabelNodes(label)[0] || null;
  }

  // Text of each cell in a row. Semrush renders cells with no whitespace
  // between them, so the row's combined textContent runs values together
  // ("ui/ux design368.0K66") — cells must be read individually.
  function cellTexts(row) {
    let cells = row.querySelectorAll('td, [role="cell"]');
    if (!cells.length) cells = row.children;
    return Array.from(cells)
      .map(normText)
      .filter(Boolean);
  }

  // The element that holds a keyword link plus its numeric cells.
  function findRowFor(link) {
    const tr = link.closest("tr");
    if (tr) return tr;

    let node = link;
    for (let level = 0; level < 5; level++) {
      node = node.parentElement;
      if (!node) return null;
      const cells = cellTexts(node);
      if (cells.length >= 2 && cells.some((c) => VALUE_RE.test(c))) return node;
    }
    return null;
  }

  // Value sitting beside one specific label node.
  //
  // Values that FOLLOW the caption win: Semrush stacks several metrics in one
  // card (Volume above Keyword Difficulty), so scanning the card in plain
  // document order would hand Volume's number to Keyword Difficulty. A value
  // above the label is only used if nothing below it matched.
  function readValueNear(labelNode, maxLevels = 4) {
    let node = labelNode;
    let fallback = "";

    for (let level = 0; level < maxLevels; level++) {
      node = node.parentElement;
      if (!node) break;

      for (const candidate of node.querySelectorAll("span, div, a, p, strong, b")) {
        if (candidate.contains(labelNode)) continue; // wrapper, not a value
        if (candidate.children.length > 2) continue;

        const text = normText(candidate);
        if (!text) continue;

        const value = VALUE_RE.test(text) ? text : extractValue(text);
        if (!value) continue;

        const follows =
          labelNode.compareDocumentPosition(candidate) &
          Node.DOCUMENT_POSITION_FOLLOWING;
        if (follows) return value;
        if (!fallback) fallback = value;
      }
    }
    return fallback;
  }

  // Walk up from each candidate label until one has a value beside it.
  function readMetricByLabel(label, maxLevels = 4) {
    for (const labelNode of findLabelNodes(label)) {
      const value = readValueNear(labelNode, maxLevels);
      if (value) return value;
    }
    return "";
  }

  // The card/panel that holds a labelled widget, e.g. the whole Global Volume
  // box including its country rows. Climbs until the container is meaningfully
  // bigger than the label itself. `isUsable` lets the caller reject a card that
  // turned out to be the wrong one so the next candidate label is tried.
  function findCardByLabel(label, minDescendants = 6, isUsable = null, maxLevels = 6) {
    for (const labelNode of findLabelNodes(label)) {
      let node = labelNode;

      for (let level = 0; level < maxLevels; level++) {
        node = node.parentElement;
        if (!node) break;
        if (node.querySelectorAll("*").length < minDescendants) continue;
        if (!isUsable || isUsable(node)) return node;
        break; // right size, wrong content — try the next label candidate
      }
    }
    return null;
  }

  // Database/country handling lives in country_select.js (shared with Keyword Magic).
  function getCurrentCountryName() {
    return window.KwsCountry?.getCurrentCountryName() || "Unknown";
  }

  function getCurrentDbCode() {
    return window.KwsCountry?.getCurrentDbCode() || "";
  }

  // ------------------------------------------------- Global Volume breakdown
  // Matching a row by its combined text does not work: the flag is an <svg>
  // with a <title>, so the row reads "United StatesUS1.3K". Instead anchor on
  // the element holding just the country code and find the volume beside it.
  const COUNTRY_CODE_RE = /^[A-Z]{2}$/;
  const VOLUME_LEAF_RE = /^\d[\d.,]*\s*[KMB]?$/i;

  // The flag is sometimes an emoji glued onto the code, so strip any leading
  // non-letters before testing.
  function asCountryCode(text) {
    const cleaned = String(text || "").replace(/^[^A-Za-z]+/, "").trim();
    return COUNTRY_CODE_RE.test(cleaned) ? cleaned : "";
  }

  // Text of every leaf element inside a node, in visual order.
  function leafTexts(node) {
    const out = [];
    for (const child of node.querySelectorAll("*")) {
      if (child.children.length > 0) continue;
      const text = normText(child);
      if (text) out.push(text);
    }
    return out;
  }

  function collectGlobalRows(scope, rows, seen) {
    // Leaf elements whose whole text is a country code. "Other" is not two
    // uppercase letters, so that row is skipped exactly as before.
    const codeNodes = [];
    for (const node of scope.querySelectorAll("span, a, div, td, li")) {
      if (node.children.length > 0) continue;
      if (asCountryCode(normText(node))) codeNodes.push(node);
    }

    for (const codeNode of codeNodes) {
      if (rows.length >= MAX_GLOBAL_COUNTRIES) return;

      const country = asCountryCode(normText(codeNode));
      if (seen.has(country)) continue;

      // Climb until the container also holds the volume for this code.
      let node = codeNode;
      for (let level = 0; level < 4; level++) {
        node = node.parentElement;
        if (!node) break;

        const leaves = leafTexts(node);
        const codeIndex = leaves.findIndex((t) => asCountryCode(t) === country);
        const after = codeIndex >= 0 ? leaves.slice(codeIndex + 1) : leaves;
        const volume = after.find((t) => VOLUME_LEAF_RE.test(t));

        if (volume) {
          seen.add(country);
          rows.push({ country, volume: volume.replace(/\s+/g, "") });
          break;
        }
      }
    }
  }

  function scrapeGlobalBreakdown() {
    const rows = [];
    const seen = new Set();

    // The card is the right one if it holds at least one country code.
    const card = findCardByLabel("Global Volume", 8, (node) =>
      Array.from(node.querySelectorAll("span, a, div")).some(
        (n) => n.children.length === 0 && asCountryCode(normText(n))
      )
    );
    if (card) collectGlobalRows(card, rows, seen);

    // Fallback: the code+volume pairing is distinctive enough to find page-wide
    // if the card lookup landed on the wrong container.
    if (rows.length === 0) {
      collectGlobalRows(document.body, rows, seen);
      if (rows.length > 0) {
        console.log("[KWOverview] Global breakdown found via document-wide fallback");
      }
    }

    return rows;
  }

  // ------------------------------------------- Keyword Variations / Questions
  // Each row is "<keyword> <volume> <kd>". Only the keyword and volume are
  // kept — KD is intentionally not collected for these two tables.
  function scrapeIdeaTable(label, limit) {
    const card = findCardByLabel(label, 10, (node) => !!node.querySelector("a"));
    if (!card) return [];

    const links = card.querySelectorAll('a, [data-ui-name="Link.Text"]');
    const seen = new Set();
    const rows = [];

    for (const link of links) {
      if (rows.length >= limit) break;

      const keyword = normText(link);
      if (!keyword || seen.has(keyword)) continue;
      if (/^view all/i.test(keyword)) continue;

      const row = findRowFor(link);
      if (!row) continue;

      // The first numeric cell after the keyword is the volume (KD follows it,
      // but is not collected).
      const cells = cellTexts(row);
      const kwIndex = cells.findIndex((c) => c === keyword || c.startsWith(keyword));
      const numbers = cells
        .slice(kwIndex + 1)
        .filter((c) => VALUE_RE.test(c));

      if (numbers.length === 0) continue;

      seen.add(keyword);
      rows.push({ keyword, volume: numbers[0] });
    }

    return rows;
  }

  // ------------------------------------------------------------ SERP Analysis
  // The panel listing the URLs ranking for this keyword, with their authority
  // metrics. Only the first tab (1-10) is read: that is the one Semrush opens
  // on, and the 11-100 tabs each need a click plus a fetch.
  const MAX_SERP_ROWS = 10;

  // Column order as Semrush renders it, used when the header row cannot be read.
  const SERP_COLUMNS = ["as", "ref_domains", "backlinks", "traffic", "url_keywords"];

  const SERP_HEADER_MAP = [
    [/^url\s*keyword/i, "url_keywords"],
    [/page\s*as|authority\s*score/i, "as"],
    [/ref.*domain/i, "ref_domains"],
    [/backlink/i, "backlinks"],
    [/search\s*traffic|^traffic$/i, "traffic"],
  ];

  // Hosts that are the tool itself rather than a ranking result.
  const TOOL_HOST_RE = /semrush\.com|digitavision\.com|1clkaccess\.store/i;

  function findSerpPanel() {
    return (
      document.getElementById("serp-analysis") ||
      document.querySelector('[data-testid="serp-analysis"], [id*="serp-analysis" i]') ||
      findCardByLabel("SERP Analysis", 20, (node) => !!node.querySelector('a[href^="http"]'))
    );
  }

  // Which metric each cell after the URL holds, read off the header row.
  // Following the header by name means a column Semrush adds or reorders does
  // not silently shift every value one place to the left.
  function readSerpColumnOrder(panel) {
    for (const node of panel.querySelectorAll("div, tr")) {
      if (node.children.length < 4) continue;
      if (node.querySelector('a[href^="http"]')) continue; // that is a result row

      const cells = Array.from(node.children).map(normText);
      const urlIndex = cells.findIndex((c) => /^url$/i.test(c));
      if (urlIndex < 0) continue;

      const order = cells.slice(urlIndex + 1).map((cell) => {
        const hit = SERP_HEADER_MAP.find(([re]) => re.test(cell));
        return hit ? hit[1] : "";
      });
      if (order.filter(Boolean).length >= 3) return order;
    }
    return null;
  }

  // The ranking URLs plus their metrics, in SERP position order.
  //
  // Anchored on each result's link rather than on a fixed cell path: the panel
  // interleaves SERP-feature rows ("Knowledge panel", "Video") that carry no URL
  // and no metrics, so counting rows positionally would pair a result's URL with
  // the next one's numbers.
  function scrapeSerpAnalysis() {
    const panel = findSerpPanel();
    if (!panel) return [];

    const order = readSerpColumnOrder(panel) || SERP_COLUMNS;
    const rows = [];
    const seen = new Set();

    for (const link of panel.querySelectorAll('a[href^="http"]')) {
      if (rows.length >= MAX_SERP_ROWS) break;

      // The displayed text is truncated ("…/comments/1do5h…"), so the href is
      // the only place the full URL exists.
      const url = link.href;
      if (!url || seen.has(url)) continue;

      try {
        if (TOOL_HOST_RE.test(new URL(url).host)) continue;
      } catch (e) {
        continue;
      }

      const row = findRowFor(link);
      if (!row) continue;

      const kids = Array.from(row.children);
      const urlIndex = kids.findIndex((k) => k.contains(link));
      if (urlIndex < 0) continue;

      const values = kids.slice(urlIndex + 1).map((cell) => {
        const text = normText(cell);
        return VALUE_RE.test(text) ? text : extractValue(text);
      });

      // "View SERP" and other panel chrome reach this far but carry no metrics.
      if (values.filter(Boolean).length < 3) continue;

      const entry = { url };
      order.forEach((key, i) => {
        if (key) entry[key] = values[i] || "";
      });

      seen.add(url);
      rows.push(entry);
    }

    return rows;
  }

  // --------------------------------------------------------------- page flow
  async function enterKeyword(keyword) {
    const searchbarSelectors = [
      'input[data-test="searchbar_input"]',
      'input[placeholder*="Enter keyword"]',
      'input[placeholder*="keyword"]',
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
      console.log("[KWOverview] Searchbar input not found");
      return false;
    }

    input.focus();

    const clearBtn = document.querySelector(
      'button[data-test="searchbar_clear_input"], button[aria-label="Clear"]'
    );
    if (clearBtn) {
      clearBtn.click();
      await sleep(250);
    }

    input.focus();
    setNativeValue(input, "");
    await sleep(100);

    setNativeValue(input, keyword);
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    closeSuggestions(input);
    await sleep(250);

    console.log(`[KWOverview] Entered keyword: ${keyword}`);
    return true;
  }

  async function clickSearchButton() {
    const searchBtn = document.querySelector(
      'button[data-test="searchbar_search_submit"], button[aria-label="Search"], button[data-testid="search-button"], button[type="submit"]'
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

    console.log("[KWOverview] Search button not found");
    return false;
  }

  // Semrush shows grey skeleton bars while a widget is fetching; treat those as
  // "still loading" so half-rendered placeholders are never read as values.
  function isPageLoading() {
    return !!document.querySelector(
      '[data-ui-name="Spin"], [class*="skeleton"], [class*="Skeleton"], [data-ui-name*="Skeleton"]'
    );
  }

  // Ready once loading has finished and Volume (or KD) has resolved.
  //
  // A keyword Semrush has nothing for still finishes loading — it just renders
  // no metrics. Waiting out the full timeout for those is what made a run crawl,
  // so once the skeletons are gone the page gets a short grace period and is
  // then declared empty. `false` means "no data, move on", not "try harder".
  async function waitForOverviewData(timeoutMs = 30000, emptyGraceMs = 3000) {
    const start = Date.now();
    let settledAt = 0;

    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;

      if (isPageLoading()) {
        settledAt = 0;
      } else {
        if (readMetricByLabel("Volume") || readMetricByLabel("Keyword Difficulty")) {
          return true;
        }
        if (!settledAt) settledAt = Date.now();
        else if (Date.now() - settledAt > emptyGraceMs) {
          console.log("[KWOverview] Page finished loading with no metrics — treating as no data");
          return false;
        }
      }

      // Each probe scans the DOM for caption nodes, so poll gently.
      await sleep(400);
    }

    console.log("[KWOverview] Timeout waiting for overview data");
    return false;
  }

  // The "Keyword ideas" block renders after the top metrics — give it a moment,
  // but never block the whole scrape on it.
  // Both blocks means the section is fully rendered. Only one means the other
  // has nothing to show for this keyword — common, and waiting out the timeout
  // for a block that will never arrive is pure dead time, so one block plus a
  // short grace is treated as done.
  async function waitForKeywordIdeas(timeoutMs = 10000, partialGraceMs = 2000) {
    const start = Date.now();
    let partialAt = 0;

    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;

      const variations = !!findLabelNode("Keyword Variations");
      const questions = !!findLabelNode("Questions");
      if (variations && questions) return true;

      if (variations || questions) {
        if (!partialAt) partialAt = Date.now();
        else if (Date.now() - partialAt > partialGraceMs) return true;
      }

      await sleep(400);
    }
    return false;
  }

  // Rows captured while the panel was on screen. The table only holds its rows
  // while it is in view, so what was seen is kept rather than re-read later
  // from a page that has since scrolled away.
  let serpRowsCache = null;

  function scrollPageBy(amount) {
    const before = window.scrollY;
    window.scrollBy(0, amount);
    // Some layouts scroll an inner element rather than the window.
    if (window.scrollY === before) {
      const scroller = document.scrollingElement || document.documentElement;
      if (scroller) scroller.scrollTop += amount;
    }
    return window.scrollY !== before;
  }

  // SERP Analysis sits well below the fold and Semrush does not mount it until
  // it comes near the viewport — so the page has to actually be scrolled down
  // before there is anything to read. Waiting in place finds nothing, forever.
  //
  // Like the ideas block this never blocks the whole scrape: a keyword with no
  // SERP data still exports its metrics.
  async function waitForSerpAnalysis(timeoutMs = 20000, emptyGraceMs = 4000) {
    serpRowsCache = null;

    const start = Date.now();
    const step = Math.max(400, Math.floor(window.innerHeight * 0.75));

    // When the page stopped loading and still shows no rows. Semrush renders
    // the section wrapper even for a keyword with no SERP data, so "the panel
    // exists" is not evidence that rows are coming — this is what decides we
    // have waited long enough, whether or not the wrapper is there.
    let idleSince = 0;

    const giveUp = () => {
      if (!idleSince) {
        idleSince = Date.now();
        return false;
      }
      return Date.now() - idleSince > emptyGraceMs;
    };

    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return false;

      const panel = findSerpPanel();

      if (panel) {
        // Hold it in view while it fetches — it loads on intersection.
        panel.scrollIntoView({ block: "center" });
        await sleep(400);

        if (isPageLoading()) {
          idleSince = 0;
        } else {
          const rows = scrapeSerpAnalysis();
          if (rows.length > 0) {
            serpRowsCache = rows;
            console.log(`[KWOverview] SERP Analysis: captured ${rows.length} row(s)`);
            return true;
          }
          if (giveUp()) {
            console.log("[KWOverview] SERP Analysis panel rendered no rows");
            return false;
          }
        }
        await sleep(300);
        continue;
      }

      // Panel not mounted yet — walk down the page a screen at a time so its
      // section comes into view.
      if (scrollPageBy(step)) {
        idleSince = 0;
        await sleep(350);
        continue;
      }

      // Bottom of the page and still no panel.
      if (giveUp()) {
        console.log("[KWOverview] No SERP Analysis panel on this page");
        return false;
      }
      await sleep(400);
    }

    console.log("[KWOverview] Timeout waiting for SERP Analysis");
    return false;
  }

  function buildRow(keyword) {
    const row = {
      keyword,
      country: getCurrentCountryName(),
      volume: readMetricByLabel("Volume") || "N/A",
      kd: readMetricByLabel("Keyword Difficulty") || "N/A",
      global_volume: readMetricByLabel("Global Volume") || "N/A",
    };

    // The per-country breakdown is deliberately NOT exported — it is still
    // scraped, because top-country mode ranks the databases by it.

    // Only the slots that exist are emitted; the CSV header is the union across
    // all rows, so keywords with fewer ideas still line up.
    const variations = scrapeIdeaTable("Keyword Variations", maxIdeaRows);
    variations.forEach((v, i) => {
      row[`var_${i + 1}_keyword`] = v.keyword;
      row[`var_${i + 1}_volume`] = v.volume;
    });

    const questions = scrapeIdeaTable("Questions", maxIdeaRows);
    questions.forEach((q, i) => {
      row[`q_${i + 1}_keyword`] = q.keyword;
      row[`q_${i + 1}_volume`] = q.volume;
    });

    // SERP Analysis, positions 1-10 for the database this page is showing.
    // Prefer what was captured while the panel was in view — by now the page
    // may have scrolled on and the table dropped its rows.
    const serp = serpRowsCache?.length ? serpRowsCache : scrapeSerpAnalysis();
    serp.forEach((s, i) => {
      const n = i + 1;
      row[`serp_${n}_url`] = s.url || "";
      row[`serp_${n}_as`] = s.as || "";
      row[`serp_${n}_ref_domains`] = s.ref_domains || "";
      row[`serp_${n}_backlinks`] = s.backlinks || "";
      row[`serp_${n}_traffic`] = s.traffic || "";
      row[`serp_${n}_url_keywords`] = s.url_keywords || "";
    });

    console.log(
      `[KWOverview] ${keyword}: volume=${row.volume}, kd=${row.kd}, global=${row.global_volume}, ` +
      `variations=${variations.length}, questions=${questions.length}, serp=${serp.length}`
    );

    if (serp.length === 0) {
      console.warn(
        `[KWOverview] No SERP Analysis rows for "${keyword}" — panel ${findSerpPanel() ? "found but empty" : "not found"}`
      );
    }

    // Diagnostic for when Semrush changes its markup: says whether the caption
    // was found at all, which separates "label missing" from "value missing".
    if (row.volume === "N/A" || row.kd === "N/A" || row.global_volume === "N/A") {
      console.warn("[KWOverview] Some metrics missing. Caption nodes found:", {
        Volume: findLabelNodes("Volume").length,
        "Keyword Difficulty": findLabelNodes("Keyword Difficulty").length,
        "Global Volume": findLabelNodes("Global Volume").length,
      });
    }

    return row;
  }

  function logWarning(message) {
    console.warn(`[KWOverview] ${message}`);
    chrome.runtime
      .sendMessage({ type: "LOG", message: `[KWOverview] ${message}` })
      .catch(() => {});
  }

  // One page load = one database. The background asks for a database through
  // the page URL (?db=xx), but that is only a request: the Digitavision /
  // 1clkaccess mirrors do not always honour it, so what the page actually
  // loaded is checked here and the dropdown is driven when it disagrees.
  //
  // `discoverCountries` asks for the Global Volume ranking to be reported back;
  // top-country mode uses it to decide which databases to visit next.
  async function runKwOverviewScrape(
    keyword,
    rowNumber,
    skipSearch,
    wantedCountry,
    discoverCountries,
    countryCount,
    wantedDb
  ) {
    console.log(`[KWOverview] Starting scrape for keyword: ${keyword}`);
    serpRowsCache = null;

    // Each pass starts at the top: the previous one left the page scrolled down
    // at the SERP panel, and the search bar and database selector live up here.
    window.scrollTo(0, 0);

    try {
      if (!skipSearch) {
        const entered = await enterKeyword(keyword);
        if (!entered) {
          chrome.runtime.sendMessage({
            type: "KW_OVERVIEW_ERROR",
            keyword,
            rowNumber,
            code: "NO_SEARCHBAR",
            error: "Could not enter keyword in search box",
          });
          return;
        }

        if (shouldStop) return;
        await sleep(150);

        const searched = await clickSearchButton();
        if (!searched) {
          chrome.runtime.sendMessage({
            type: "KW_OVERVIEW_ERROR",
            keyword,
            rowNumber,
            code: "NO_SEARCHBAR",
            error: "Could not click Search button",
          });
          return;
        }
      }

      if (shouldStop) return;

      // Confirm the page switched to THIS keyword before reading any metric.
      if (!skipSearch) {
        const applied = await waitForSearchApplied(keyword);
        if (shouldStop) return;
        if (!applied) {
          chrome.runtime.sendMessage({
            type: "KW_OVERVIEW_ERROR",
            keyword,
            rowNumber,
            error: "Search did not apply (page still shows the previous keyword)",
          });
          return;
        }
      }

      let loaded = await waitForOverviewData();
      if (shouldStop) return;

      // Never trust ?db= to have been applied — read back what the page is
      // actually showing and correct it through the dropdown if it is wrong.
      const wantedCode = window.KwsCountry?.dbCodeFor(wantedDb || wantedCountry) || "";
      const wantedName =
        (wantedCode && window.KwsCountry?.DB_CODE_TO_NAME[wantedCode]) || wantedCountry || "";

      if (wantedName) {
        const loadedDb = getCurrentDbCode();

        if (wantedCode && loadedDb && loadedDb === wantedCode) {
          console.log(`[KWOverview] Loaded on ${getCurrentCountryName()} as requested`);
        } else {
          logWarning(
            `Page loaded on ${getCurrentCountryName()} but "${wantedName}" was requested — switching with the database selector`
          );

          // Switching reloads the metrics, so `loaded` has to be re-taken from
          // the new database — the old one having data says nothing about this
          // one.
          let reloaded = null;
          const selected = await window.KwsCountry?.selectCountryByName(
            wantedName,
            async () => {
              reloaded = await waitForOverviewData();
            }
          );
          if (reloaded !== null) loaded = reloaded;
          if (!selected) {
            logWarning(
              `Could not switch to "${wantedName}" — reporting the database that is loaded (${getCurrentCountryName()})`
            );
          }
        }
        if (shouldStop) return;
      }

      const currentDb = getCurrentDbCode();
      const message = {
        type: "KW_OVERVIEW_RESULT",
        keyword,
        rowNumber,
        rows: [],
        currentDb,
      };

      // Top-country mode reads the ranking off the Global Volume list. When the
      // database that happened to load is not one of the wanted ones this row
      // gets thrown away, so find that out BEFORE paying for the ideas tables
      // and the SERP panel.
      let wanted = true;
      if (discoverCountries) {
        const breakdown = loaded ? scrapeGlobalBreakdown() : [];
        const targets = breakdown.slice(0, Math.max(1, countryCount || 1));
        message.topCountries = targets.map((c) => c.country);

        wanted =
          targets.length === 0 ||
          (!!currentDb &&
            targets.some((c) => window.KwsCountry?.dbCodeFor(c.country) === currentDb));

        if (!loaded) {
          /* already reported as "no data" below */
        } else if (targets.length === 0) {
          logWarning(
            `No Global Volume breakdown for "${keyword}" — only the loaded database (${getCurrentCountryName()}) will be exported`
          );
        } else if (breakdown.length < (countryCount || 1)) {
          logWarning(
            `"${keyword}" is only listed in ${breakdown.length} database(s); ${countryCount} were requested`
          );
        }
      }

      if (!loaded) {
        // Nothing to wait for — Semrush has no data for this keyword here.
        logWarning(`No data for "${keyword}" in ${getCurrentCountryName()} — moving on`);
        message.rows = [buildRow(keyword)];
      } else if (!wanted) {
        console.log(
          `[KWOverview] ${getCurrentCountryName()} is not in the top ${countryCount} — reporting the ranking only`
        );
      } else {
        // Independent panels that load in parallel, so wait for them in parallel.
        await Promise.all([waitForKeywordIdeas(), waitForSerpAnalysis()]);
        if (shouldStop) return;
        message.rows = [buildRow(keyword)];
      }

      if (shouldStop) return;
      chrome.runtime.sendMessage(message);
    } catch (error) {
      console.error("[KWOverview] Error during scrape:", error);
      chrome.runtime.sendMessage({
        type: "KW_OVERVIEW_ERROR",
        keyword,
        rowNumber,
        error: error.message,
      });
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "RUN_KW_OVERVIEW") {
      (async () => {
        const [runningStatus, stopStatus] = await Promise.all([
          chrome.runtime.sendMessage({ type: "CHECK_RUNNING_STATUS" }).catch(() => null),
          chrome.runtime.sendMessage({ type: "CHECK_STOP_STATUS" }).catch(() => null),
        ]);

        if (!runningStatus?.isKwOverviewRunning || stopStatus?.stopRequested) {
          console.log("[KWOverview] Ignoring RUN_KW_OVERVIEW (not running or stop requested).");
          return;
        }

        shouldStop = false;
        const {
          keyword,
          rowNumber,
          skipSearch,
          country,
          discoverCountries,
          countryCount,
          db,
        } = msg;
        runKwOverviewScrape(
          keyword,
          rowNumber,
          !!skipSearch,
          country,
          !!discoverCountries,
          countryCount,
          db
        );
      })();
    }
  });

  console.log("[KWOverview] Content script loaded and ready");
})();
