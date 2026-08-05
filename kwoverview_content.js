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
  // an "Other" bucket without clicking "View all"; the headroom is there so a
  // larger "Countries" setting is not silently clipped by this constant before
  // the background gets to see the ranking.
  const MAX_GLOBAL_COUNTRIES = 30;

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
  // the element naming the country and find the volume beside it.
  const COUNTRY_CODE_RE = /^[A-Z]{2}$/;
  const VOLUME_LEAF_RE = /^\d[\d.,]*\s*[KMB]?$/i;

  // The flag is sometimes an emoji glued onto the code, so strip any leading
  // non-letters before testing.
  function asCountryCode(text) {
    const cleaned = String(text || "").replace(/^[^A-Za-z]+/, "").trim();
    return COUNTRY_CODE_RE.test(cleaned) ? cleaned : "";
  }

  // The database code a Global Volume row names, whether it does so with a
  // two-letter code ("US") or the full country name ("United States").
  //
  // Which of the two is a leaf on its own depends on the layout, and reading
  // only the code is what let a markup change collapse a top-N-countries run
  // down to the one database that happened to load: no codes found meant no
  // ranking, and no ranking meant a single row.
  function asDbCode(text) {
    const cleaned = String(text || "").replace(/^[^A-Za-z]+/, "").trim();
    if (!cleaned || cleaned.length > 40) return "";
    if (!/[A-Za-z]/.test(cleaned)) return "";

    const code = window.KwsCountry?.dbCodeFor(cleaned);
    if (code) return code;

    // Without the shared database map a bare two-letter code is still usable —
    // the background resolves it again on its own side.
    return asCountryCode(cleaned) ? cleaned.toLowerCase() : "";
  }

  // "135.0K" -> 135000. Only used for ordering, so precision does not matter —
  // but the ordering itself does: "top country" has to mean highest volume,
  // not whichever row Semrush happened to render first.
  const VOLUME_SUFFIX = { k: 1e3, m: 1e6, b: 1e9 };

  function volumeToNumber(text) {
    const match = String(text || "")
      .replace(/,/g, "")
      .match(/^(\d+(?:\.\d+)?)\s*([KMB])?$/i);
    if (!match) return 0;
    return parseFloat(match[1]) * (VOLUME_SUFFIX[(match[2] || "").toLowerCase()] || 1);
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

  // `codeOnly` restricts matching to two-letter codes. The document-wide
  // fallback uses it: full country names appear all over this page (the SERP
  // table, the ads widget), and only inside the Global Volume card is a name
  // beside a number reliably a breakdown row.
  function collectGlobalRows(scope, rows, seen, codeOnly = false) {
    const identify = codeOnly
      ? (text) => (asCountryCode(text) ? asDbCode(text) : "")
      : asDbCode;

    // Leaf elements that name a country. "Other" resolves to no database, so
    // that row is skipped exactly as before.
    const countryNodes = [];
    for (const node of scope.querySelectorAll("span, a, div, td, li")) {
      if (node.children.length > 0) continue;
      if (identify(normText(node))) countryNodes.push(node);
    }

    for (const countryNode of countryNodes) {
      if (rows.length >= MAX_GLOBAL_COUNTRIES) return;

      const code = identify(normText(countryNode));
      if (seen.has(code)) continue;

      // Climb until the container also holds the volume for this country.
      let node = countryNode;
      for (let level = 0; level < 4; level++) {
        node = node.parentElement;
        if (!node) break;

        const leaves = leafTexts(node);
        const nameIndex = leaves.findIndex((t) => identify(t) === code);
        const after = nameIndex >= 0 ? leaves.slice(nameIndex + 1) : leaves;
        const volume = after.find((t) => VOLUME_LEAF_RE.test(t));

        if (volume) {
          seen.add(code);
          rows.push({
            country: code.toUpperCase(),
            volume: volume.replace(/\s+/g, ""),
            volumeNumber: volumeToNumber(volume),
          });
          break;
        }
      }
    }
  }

  function scrapeGlobalBreakdown() {
    const rows = [];
    const seen = new Set();

    // The card is the right one if it holds at least one country.
    const card = findCardByLabel("Global Volume", 8, (node) =>
      Array.from(node.querySelectorAll("span, a, div")).some(
        (n) => n.children.length === 0 && asDbCode(normText(n))
      )
    );
    if (card) collectGlobalRows(card, rows, seen);

    // Fallback: the code+volume pairing is distinctive enough to find page-wide
    // if the card lookup landed on the wrong container.
    if (rows.length === 0) {
      collectGlobalRows(document.body, rows, seen, true);
      if (rows.length > 0) {
        console.log("[KWOverview] Global breakdown found via document-wide fallback");
      }
    }

    // Highest volume first. DOM order is usually already this, but "top
    // country" must not depend on that — a card that renders its rows in any
    // other order would otherwise silently hand back the wrong databases.
    rows.sort((a, b) => b.volumeNumber - a.volumeNumber);
    return rows;
  }

  // The Global Volume country list renders after the headline metrics, so at
  // the moment waitForOverviewData() returns it is often still a skeleton.
  // Reading it that early yields an empty ranking, which silently collapsed a
  // top-N-countries run down to the single database that happened to load.
  //
  // `wanted` is how many databases the run asked for: the list streams its rows
  // in, so stopping at the first non-empty read can hand back one country when
  // three were requested. Keep going until enough have arrived or the list
  // stops growing.
  async function waitForGlobalBreakdown(wanted = 1, timeoutMs = 20000, emptyGraceMs = 4000) {
    const start = Date.now();
    let settledAt = 0;
    let best = [];
    let stableSince = 0;

    while (Date.now() - start < timeoutMs) {
      if (shouldStop) return best;

      const rows = scrapeGlobalBreakdown();

      if (rows.length > best.length) {
        best = rows;
        stableSince = 0;
      } else if (best.length > 0 && !stableSince) {
        stableSince = Date.now();
      }

      // Enough countries for what was asked for, or the list has stopped
      // growing — either way there is nothing more to wait for.
      if (best.length >= wanted) return best;
      if (stableSince && Date.now() - stableSince > 900) return best;

      // The card can legitimately be empty (keyword with no global data) —
      // once loading has finished, give it a short grace and accept that.
      if (isPageLoading() || isGlobalVolumeLoading()) {
        settledAt = 0;
      } else if (!settledAt) {
        settledAt = Date.now();
      } else if (Date.now() - settledAt > emptyGraceMs) {
        return best;
      }

      await sleep(250);
    }
    return best;
  }

  // Skeletons inside the Global Volume card only. A spinner elsewhere on the
  // page must not be read as "the ranking is still coming", and vice versa.
  //
  // A missing card is NOT reported as loading: waitForOverviewData() has
  // already gated on the metrics block this card sits in, so by now an absent
  // card means the keyword has no global data. Saying "still loading" here
  // would spend the whole timeout on every such keyword.
  function isGlobalVolumeLoading() {
    const card = findCardByLabel("Global Volume", 8);
    if (!card) return false;
    return !!card.querySelector(
      '[data-ui-name="Spin"], [class*="skeleton"], [class*="Skeleton"], [data-ui-name*="Skeleton"]'
    );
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

  // Semrush renders the section wrapper — and its #serp-analysis anchor — long
  // before it fetches the table, so "a panel exists" and "the results are here"
  // are two different questions. Whichever candidate actually holds result
  // links wins; the bare stub is only returned when there is nothing better,
  // and then only so there is something to scroll to.
  function findSerpPanel() {
    const byId =
      document.getElementById("serp-analysis") ||
      document.querySelector('[data-testid="serp-analysis"], [id*="serp-analysis" i]');
    const byLabel = findCardByLabel(
      "SERP Analysis",
      20,
      (node) => !!node.querySelector('a[href^="http"]')
    );

    if (byLabel?.querySelector('a[href^="http"]')) return byLabel;
    if (byId?.querySelector('a[href^="http"]')) return byId;
    return byId || byLabel || findCardByLabel("SERP Analysis", 10);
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

      // "View SERP" and other panel chrome reach this far but carry no metrics
      // at all — two numbers beside a URL is already a result row, and
      // demanding three dropped rows whose later columns Semrush left blank.
      if (values.filter(Boolean).length < 2) continue;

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

      // Each probe scans the DOM for caption nodes, so poll gently — but not so
      // gently that a page which is already rendered (the second and third
      // database of a top-country keyword) waits half a second to notice.
      await sleep(250);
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
  async function waitForKeywordIdeas(timeoutMs = 7000, partialGraceMs = 1200) {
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

      await sleep(250);
    }
    return false;
  }

  // Rows captured while their panel was on screen. These tables only hold their
  // rows while they are in view, so what was seen is kept rather than re-read
  // later from a page that has since scrolled away.
  let serpRowsCache = null;
  let ideaRowsCache = null;

  // Semrush's app shell usually scrolls an inner container, not the window.
  // window.scrollBy() then moves nothing, which used to read as "bottom of the
  // page reached" — so the walk down to the SERP panel silently never happened
  // and only a manual wheel-scroll (which does hit the inner container) made
  // the section mount. Find the element that actually owns the page scroll.
  let mainScroller = null;

  function findMainScroller() {
    if (
      mainScroller &&
      document.contains(mainScroller) &&
      mainScroller.scrollHeight - mainScroller.clientHeight > 100
    ) {
      return mainScroller;
    }
    mainScroller = null;

    let bestArea = 0;
    for (const el of document.querySelectorAll("div, main, section")) {
      if (el.scrollHeight - el.clientHeight < 200) continue;
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY !== "auto" && overflowY !== "scroll" && overflowY !== "overlay") {
        continue;
      }
      // The page scroller is the biggest scrollable box on screen.
      const area = el.clientWidth * el.clientHeight;
      if (area > bestArea) {
        bestArea = area;
        mainScroller = el;
      }
    }
    return mainScroller;
  }

  function scrollPageBy(amount) {
    const winBefore = window.scrollY;
    window.scrollBy(0, amount);
    if (window.scrollY !== winBefore) return true;

    const scroller = findMainScroller();
    if (scroller) {
      const before = scroller.scrollTop;
      scroller.scrollTop += amount;
      if (scroller.scrollTop !== before) return true;
    }
    return false;
  }

  function scrollPageToTop() {
    window.scrollTo(0, 0);
    const scroller = findMainScroller();
    if (scroller) scroller.scrollTop = 0;
  }

  // scrollIntoView centres the element, which for a panel taller than the
  // viewport puts its middle on screen and can leave the table itself off it.
  // Aim at the top of anything that tall.
  function scrollIntoViewSafely(el) {
    if (!el) return;
    try {
      const tall = el.getBoundingClientRect().height > window.innerHeight * 0.9;
      el.scrollIntoView({ block: tall ? "start" : "center" });
    } catch (e) {
      el.scrollIntoView();
    }
  }

  // Skeletons inside the panel itself — a spinner elsewhere on the page (the
  // ads widget, the AI banner) must not hold the SERP read hostage.
  function isSerpPanelLoading(panel) {
    return !!panel.querySelector(
      '[data-ui-name="Spin"], [class*="skeleton"], [class*="Skeleton"], [data-ui-name*="Skeleton"]'
    );
  }

  // SERP Analysis sits well below the fold and Semrush does not fetch it until
  // it intersects the viewport, so the page has to actually be scrolled down
  // before there is anything to read. Waiting in place finds nothing, forever.
  //
  // Walk down a screen at a time until the section is populated or visibly
  // fetching. Returns that panel, or null if the page ran out first.
  //
  // A panel that is neither is NOT accepted, and that is the whole fix: the
  // bare #serp-analysis anchor exists from the first paint, so treating "a
  // panel was found" as "we have arrived" stopped the walk on the spot and the
  // fetch was never triggered. Scrolling back to that stub every round would be
  // worse still — it would undo the walk and loop.
  //
  // Like the ideas block this never blocks the whole scrape: a keyword with no
  // SERP data still exports its metrics.
  async function scrollToSerpSection(deadline) {
    const step = Math.max(400, Math.floor(window.innerHeight * 0.75));
    let atBottom = 0;

    while (Date.now() < deadline) {
      if (shouldStop) return null;

      const panel = findSerpPanel();
      if (panel && (panel.querySelector('a[href^="http"]') || isSerpPanelLoading(panel))) {
        scrollIntoViewSafely(panel);
        await sleep(200);
        return panel;
      }

      if (scrollPageBy(step)) {
        atBottom = 0;
        await sleep(220);
        continue;
      }

      // Bottom of the page. Rock back and forth once per round: an
      // IntersectionObserver does not re-fire on a scroll that moves nothing,
      // so a section that mounted mid-walk can sit there un-fetched.
      if (++atBottom > 3) return findSerpPanel();
      scrollPageBy(-step);
      await sleep(200);
      scrollPageBy(step);
      await sleep(400);
    }

    return findSerpPanel();
  }

  async function waitForSerpAnalysis(timeoutMs = 40000, emptyGraceMs = 6000) {
    serpRowsCache = null;
    const deadline = Date.now() + timeoutMs;

    const found = await scrollToSerpSection(deadline);
    if (shouldStop) return false;
    if (!found) {
      console.log("[KWOverview] No SERP Analysis section on this page");
      return false;
    }

    // When the panel stopped loading and still shows no rows. Semrush renders
    // the section even for a keyword with no SERP data, so "the panel exists"
    // is not evidence that rows are coming.
    let idleSince = 0;

    while (Date.now() < deadline) {
      if (shouldStop) return false;

      // Re-resolved each round: the stub can be replaced by the real card once
      // the fetch lands, and the panel must stay in view for it to happen.
      const panel = findSerpPanel() || found;

      // Only re-scroll when it has actually drifted off screen. Calling
      // scrollIntoView every round forces a layout on a page this size, and it
      // runs several times a second for every keyword.
      const box = panel.getBoundingClientRect();
      if (box.bottom < 0 || box.top > window.innerHeight) {
        scrollIntoViewSafely(panel);
      }
      await sleep(200);

      if (isSerpPanelLoading(panel)) {
        idleSince = 0;
      } else {
        const rows = scrapeSerpAnalysis();
        if (rows.length > 0) {
          // One more beat before trusting the count — rows can still be
          // streaming into the table while the first ones are readable. A full
          // table is already everything there is, so skip the recheck.
          if (rows.length >= MAX_SERP_ROWS) {
            serpRowsCache = rows;
          } else {
            await sleep(400);
            const again = scrapeSerpAnalysis();
            serpRowsCache = again.length > rows.length ? again : rows;
          }
          console.log(
            `[KWOverview] SERP Analysis: captured ${serpRowsCache.length} row(s)`
          );
          return true;
        }
        if (!idleSince) {
          idleSince = Date.now();
        } else if (Date.now() - idleSince > emptyGraceMs) {
          console.log("[KWOverview] SERP Analysis panel rendered no rows");
          return false;
        }
      }

      await sleep(200);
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
    //
    // Read from the cache taken while these tables were on screen: by the time
    // this runs the page is parked at the SERP panel, far below them.
    const variations =
      ideaRowsCache?.variations || scrapeIdeaTable("Keyword Variations", maxIdeaRows);
    variations.forEach((v, i) => {
      row[`var_${i + 1}_keyword`] = v.keyword;
      row[`var_${i + 1}_volume`] = v.volume;
    });

    const questions = ideaRowsCache?.questions || scrapeIdeaTable("Questions", maxIdeaRows);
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
    ideaRowsCache = null;

    // Each pass starts at the top: the previous one left the page scrolled down
    // at the SERP panel, and the search bar and database selector live up here.
    scrollPageToTop();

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
        // What the page is VISIBLY on — never what ?db= asked for. The mirrors
        // accept the parameter and go on serving the account's default, so a
        // URL-based check can never notice, and a run that asked for three
        // databases silently read the same one three times.
        //
        // An unreadable selector counts as a mismatch on purpose: the switch
        // below is a no-op when the page is already right, so trying costs
        // nothing while assuming costs the whole row.
        const loadedDb = window.KwsCountry?.getUiDbCode() || "";

        if (wantedCode && loadedDb && loadedDb === wantedCode) {
          console.log(`[KWOverview] Loaded on ${getCurrentCountryName()} as requested`);
        } else {
          logWarning(
            `Page is on ${getCurrentCountryName()}${loadedDb ? "" : " (selector unreadable)"} ` +
            `but "${wantedName}" was requested — switching with the database selector`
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
        const want = Math.max(1, countryCount || 1);
        const breakdown = loaded ? await waitForGlobalBreakdown(want) : [];
        if (shouldStop) return;

        // Countries that are not Semrush databases can never be visited —
        // drop them BEFORE taking the top N, so one unknown entry does not
        // silently shrink the requested count.
        const ranked = window.KwsCountry
          ? breakdown.filter((c) => window.KwsCountry.dbCodeFor(c.country))
          : breakdown;
        const targets = ranked.slice(0, want);
        message.topCountries = targets.map((c) => c.country);

        wanted =
          targets.length === 0 ||
          (!!currentDb &&
            targets.some((c) => window.KwsCountry?.dbCodeFor(c.country) === currentDb));

        if (!loaded) {
          logWarning(
            `Top-country ranking skipped for "${keyword}" — the overview metrics ` +
            `never loaded in ${getCurrentCountryName()}`
          );
        } else if (targets.length === 0) {
          // The single most common cause of a top-country run producing one
          // row, so say what was actually on the page rather than just that
          // nothing was found.
          logWarning(
            `No Global Volume breakdown for "${keyword}" — only the loaded database ` +
            `(${getCurrentCountryName()}) will be exported. ` +
            `Global Volume card ${findCardByLabel("Global Volume", 8) ? "found but empty" : "not found"}.`
          );
        } else {
          logWarning(
            `"${keyword}" top ${targets.length}/${want}: ` +
            targets.map((c) => `${c.country} ${c.volume}`).join(", ")
          );
          if (ranked.length < want) {
            logWarning(
              `"${keyword}" is only listed in ${ranked.length} database(s); ${want} were requested`
            );
          }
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
        // Ideas first, and read straight away: the SERP wait scrolls to the
        // bottom of the page, and these tables sit well above it. Doing the two
        // in parallel meant the ideas rows could be gone by the time they were
        // read.
        await waitForKeywordIdeas();
        if (shouldStop) return;
        ideaRowsCache = {
          variations: scrapeIdeaTable("Keyword Variations", maxIdeaRows),
          questions: scrapeIdeaTable("Questions", maxIdeaRows),
        };

        await waitForSerpAnalysis();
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
