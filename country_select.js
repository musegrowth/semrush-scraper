// Shared database/country selector helpers for the Keyword Magic Tool and
// Keyword Overview pages. Loaded before those content scripts, which reach it
// through window.KwsCountry (same isolated world).
(function () {
  if (window.KwsCountry) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function normText(el) {
    if (!el) return "";
    return (el.textContent || "").replace(/\s+/g, " ").trim();
  }

  // ------------------------------------------------------------- database map
  // Semrush's regional databases. Two jobs: translating the 2-letter codes in
  // the Global Volume breakdown into the full names the dropdown shows, and —
  // more importantly — recognising a database name when we see one, which is
  // how the country control is told apart from the Desktop/date controls
  // sitting right beside it.
  const DB_CODE_TO_NAME = {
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
  const CODE_ALIASES = { gb: "uk", en: "uk", su: "ru" };

  const DB_NAME_TO_CODE = {};
  for (const [code, name] of Object.entries(DB_CODE_TO_NAME)) {
    DB_NAME_TO_CODE[name.toLowerCase()] = code;
  }
  // Spellings Semrush, the CSV, or the popup cache may use instead.
  Object.assign(DB_NAME_TO_CODE, {
    usa: "us", america: "us", "united states of america": "us",
    "great britain": "uk", england: "uk", britain: "uk",
    czechia: "cz", "czech rep.": "cz",
    "türkiye": "tr", turkiye: "tr",
    korea: "kr", "republic of korea": "kr", "south korea": "kr",
    "russian federation": "ru", uae: "ae",
    "viet nam": "vn", "hong kong sar": "hk",
    bosnia: "ba", "bosnia & herzegovina": "ba",
    "trinidad & tobago": "tt", "the bahamas": "bs",
    "democratic republic of the congo": "cd", "congo (drc)": "cd",
  });

  // "🇺🇸 United States (US)" / "Database: United States" -> "United States"
  function cleanDbLabel(text) {
    return String(text || "")
      .replace(/^database:?\s*/i, "")
      .replace(/^[^A-Za-z]+/, "")
      .replace(/\s*\([^)]*\)\s*$/, "")
      .trim();
  }

  const DB_NAMES_BY_LENGTH = Object.values(DB_CODE_TO_NAME).sort(
    (a, b) => b.length - a.length
  );

  // The canonical database name a label refers to, or "".
  //
  // Semrush draws the flag as an <svg> with a <title>, and textContent picks
  // that title up — so the control labelled "United States" can read back as
  // "United StatesUnited States" or "USUnited States". An exact lookup misses
  // both, which is why the country control used to be unrecognisable and the
  // header text unreadable. A known name at either end counts, as long as the
  // leftover is just the flag's title (the same name, or its code).
  function resolveDbLabel(text) {
    const cleaned = cleanDbLabel(text);
    if (!cleaned || cleaned.length > 64) return "";

    const lower = cleaned.toLowerCase();
    if (DB_NAME_TO_CODE[lower]) return DB_CODE_TO_NAME[DB_NAME_TO_CODE[lower]];

    for (const name of DB_NAMES_BY_LENGTH) {
      const n = name.toLowerCase();
      let rest = null;
      if (lower.startsWith(n)) rest = lower.slice(n.length).trim();
      else if (lower.endsWith(n)) rest = lower.slice(0, -n.length).trim();
      if (rest === null) continue;

      const restCode = rest
        ? DB_CODE_TO_NAME[rest]
          ? rest
          : CODE_ALIASES[rest] || DB_NAME_TO_CODE[rest] || ""
        : "";
      if (!rest || rest === n || restCode === DB_NAME_TO_CODE[n]) return name;
    }
    return "";
  }

  function isDatabaseName(text) {
    return !!resolveDbLabel(text);
  }

  // Accepts a full name ("Brazil") or a code ("br"/"BR"/"GB") and returns the
  // ?db= code Semrush expects, or "" when it is not a known database.
  function dbCodeFor(nameOrCode) {
    const raw = String(nameOrCode || "").trim().toLowerCase();
    if (!raw) return "";
    if (DB_CODE_TO_NAME[raw]) return raw;
    if (CODE_ALIASES[raw]) return CODE_ALIASES[raw];

    const cleaned = cleanDbLabel(raw).toLowerCase();
    if (DB_NAME_TO_CODE[cleaned]) return DB_NAME_TO_CODE[cleaned];

    const resolved = resolveDbLabel(nameOrCode);
    return resolved ? DB_NAME_TO_CODE[resolved.toLowerCase()] : "";
  }

  // ------------------------------------------------------- current database
  // The URL is authoritative: Semrush carries the selected database in ?db=,
  // and reading it is immune to markup changes in the header.
  function urlDbCode() {
    try {
      const db = new URL(window.location.href).searchParams.get("db");
      if (!db) return "";
      const code = db.trim().toLowerCase();
      return DB_CODE_TO_NAME[code] ? code : CODE_ALIASES[code] || "";
    } catch (e) {
      return "";
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    return (
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      style.opacity !== "0"
    );
  }

  // Semrush's database control is
  //   <button data-ui-name="Select.Trigger" data-testid="database-selector"
  //           aria-haspopup="dialog" aria-expanded="false" value="us"> …
  // so data-testid is the anchor, `value` is the selected database code, and
  // aria-expanded says whether the menu is open. The looser selectors below it
  // are only there for layouts that lack the test id.
  const DATABASE_TRIGGER_SELECTOR =
    '[data-testid="database-selector"], [data-test="database-selector"]';

  const TRIGGER_SELECTORS = [
    'button[data-testid="database-selector"]',
    '[data-testid="database-selector"]',
    'button[data-test="database-selector"]',
    'button[data-ui-name="Select.Trigger"]',
    '[data-ui-name="Select.Trigger"]',
    'button[data-ui-name="LinkTrigger"]',
    '[data-ui-name="LinkTrigger"]',
  ];

  // The database control, by its test id. This is the one element on the page
  // that is unambiguously the country selector.
  function findDatabaseTrigger() {
    for (const el of document.querySelectorAll(DATABASE_TRIGGER_SELECTOR)) {
      if (isVisible(el)) return el;
    }
    return null;
  }

  // The code Semrush itself has on the trigger — no text parsing, no URL
  // guessing. This is the most reliable read of the selected database there is.
  function triggerDbCode() {
    const trigger = findDatabaseTrigger();
    if (!trigger) return "";
    const raw = trigger.getAttribute("value") || trigger.value || "";
    return dbCodeFor(raw);
  }

  // Semrush's widgets listen for pointer/mouse events, and some ignore a bare
  // .click(). Send the whole sequence so both kinds respond.
  function realClick(el) {
    if (!el) return false;
    const opts = { bubbles: true, cancelable: true, view: window };
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", opts));
    } catch (e) {
      /* PointerEvent is not available in every context */
    }
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    try {
      el.dispatchEvent(new PointerEvent("pointerup", opts));
    } catch (e) {
      /* ignore */
    }
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.click();
    return true;
  }

  // A database list has dozens of entries. The header also holds Desktop/Mobile
  // and date pickers, whose menus are tiny — this threshold is one of the two
  // things that tells the database dropdown apart from those.
  const MIN_DATABASE_OPTIONS = 3;

  const OPTION_SELECTORS = [
    'div[data-ui-name="Select.Option"]',
    '[data-ui-name="Select.Option"]',
    '[role="option"]',
    'li[data-value]',
    '[data-testid="database-selector-option"]',
  ];

  // The database menu opens as a dialog (aria-haspopup="dialog"), not the
  // listbox a <select> would use — scoping to [role="listbox"] alone finds
  // nothing on this page.
  const MENU_CONTAINER_SELECTOR =
    '[role="dialog"], [role="listbox"], [data-ui-name="Select.Options"], ' +
    '[data-ui-name="Select.Dropdown"], [data-ui-name="Popup"], ' +
    '[data-ui-name="Popper"], [data-ui-name="Dropdown"]';

  // Every plausible trigger, best first — each is tried until one opens a menu
  // that actually looks like the database list.
  //
  // The country control is found by its LABEL being a database name. The old
  // "first LinkTrigger on the page" rule also matched the Desktop and date
  // controls sitting beside it, so the wrong menu was opened and the wrong text
  // was read back as the current country.
  function findTriggers() {
    const found = [];
    const add = (el) => {
      if (el && isVisible(el) && !found.includes(el)) found.push(el);
    };

    // Strongest signal: a control whose visible label is a database name.
    for (const el of document.querySelectorAll(
      'button, a[role="button"], [role="button"], [role="combobox"], [data-ui-name="LinkTrigger"]'
    )) {
      if (el.querySelectorAll("*").length > 8) continue;
      if (isDatabaseName(normText(el))) add(el);
    }

    for (const selector of TRIGGER_SELECTORS) {
      document.querySelectorAll(selector).forEach(add);
    }

    // Keyword Magic header reads "Database: <flag> United States" — take the
    // control sitting next to that caption.
    for (const node of document.querySelectorAll("span, div, label")) {
      if (node.children.length > 2) continue;
      if (!/^database:?$/i.test(normText(node))) continue;
      const scope = node.parentElement;
      if (scope) add(scope.querySelector('button, a, [role="button"]'));
    }

    return found;
  }

  function findTrigger() {
    return findTriggers()[0] || null;
  }

  // Prefer Semrush's own name node; fall back to the option's text with the
  // flag title stripped back off.
  function optionName(option) {
    const nameEl = option.querySelector(".sm-database-option__db-name");
    const raw = normText(nameEl) || normText(option);
    return resolveDbLabel(raw) || cleanDbLabel(raw);
  }

  // Only options that are actually on screen. Semrush leaves collapsed selects
  // in the DOM, so an unfiltered document-wide query returns options belonging
  // to menus that are shut — which is how "the dropdown is already open" and
  // "here are its countries" both used to come back wrong.
  function visibleOptionNodes() {
    const nodes = [];
    for (const selector of OPTION_SELECTORS) {
      document.querySelectorAll(selector).forEach((node) => {
        if (!nodes.includes(node) && isVisible(node)) nodes.push(node);
      });
    }
    return nodes;
  }

  // Options grouped by the popup they belong to, so two open menus never get
  // mixed into one list.
  function groupByMenu(nodes) {
    const groups = new Map();
    for (const node of nodes) {
      const container =
        node.closest(MENU_CONTAINER_SELECTOR) || node.parentElement || document.body;
      if (!groups.has(container)) groups.set(container, []);
      groups.get(container).push(node);
    }
    return Array.from(groups.values());
  }

  // The open menu that is the database list. `minCount` guards which menu we
  // found: opening requires several recognisable country names, but once the
  // list is filtered a single remaining option is perfectly valid, so readers
  // pass 1.
  function databaseMenuOptions(minCount = 1) {
    const groups = groupByMenu(visibleOptionNodes());
    if (groups.length === 0) return [];

    const scored = groups
      .map((options) => ({
        options,
        countries: options.filter((o) => isDatabaseName(normText(o))).length,
      }))
      .filter((g) => g.options.length >= minCount)
      .sort((a, b) => b.countries - a.countries || b.options.length - a.options.length);

    if (scored.length === 0) return [];

    // Opening the menu demands proof it holds countries; reading a filtered
    // list does not, because one match may be all that is left.
    if (minCount >= MIN_DATABASE_OPTIONS && scored[0].countries < MIN_DATABASE_OPTIONS) {
      return [];
    }
    return scored[0].options;
  }

  function closeAnyDropdown() {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true })
    );
    document.body.click();
  }

  // Last resort: read "Database: United States" straight out of the header text.
  function readCountryFromCaption() {
    for (const node of document.querySelectorAll("span, div, p, label")) {
      if (node.children.length > 2) continue;
      const text = normText(node);
      const match = text.match(/^database:?\s*(.+)$/i);
      if (match && match[1].length <= 40) return cleanDbLabel(match[1]);
    }
    return "";
  }

  // The visible label on the database control, e.g. "🇩🇪 Germany".
  function triggerLabel() {
    const trigger = findTrigger();
    if (!trigger) return "";
    const textEl = trigger.querySelector('[data-ui-name="LinkTrigger.Text"]');
    return normText(textEl) || normText(trigger);
  }

  // The database the page is VISIBLY on, read only from the DOM.
  //
  // Deliberately never consults ?db=. That parameter is what we ASKED for, not
  // what we got: the Digitavision / 1clkaccess mirrors accept it and quietly
  // keep serving the account's default database. Answering "did ?db= apply?" by
  // reading ?db= back is circular — it always said yes, so the corrective
  // dropdown switch never ran and every database in a top-country run was
  // scraped from whichever one happened to load, under the wrong country name.
  function uiDbCode() {
    const fromValue = triggerDbCode();
    if (fromValue) return fromValue;

    const fromLabel = dbCodeFor(triggerLabel());
    if (fromLabel) return fromLabel;

    return dbCodeFor(readCountryFromCaption());
  }

  // A country name, not a keyword. Sources in order of trust: what the page
  // shows, then — only if none of that is readable — what the URL asked for.
  // Returning "Unknown" is deliberate: a wrong-but-plausible value would
  // silently poison the export.
  function getCurrentCountryName() {
    const fromUi = DB_CODE_TO_NAME[uiDbCode()];
    if (fromUi) return fromUi;

    const label = triggerLabel();
    const resolved = resolveDbLabel(label);
    if (resolved) return resolved;

    const fromUrl = DB_CODE_TO_NAME[urlDbCode()];
    if (fromUrl) return fromUrl;

    const cleaned = cleanDbLabel(label);
    if (cleaned && cleaned.length <= 40) return cleaned;

    const fromCaption = readCountryFromCaption();
    return resolveDbLabel(fromCaption) || fromCaption || "Unknown";
  }

  // The selected database as a ?db= code, or "" when it cannot be determined.
  function getCurrentDbCode() {
    return uiDbCode() || urlDbCode() || dbCodeFor(getCurrentCountryName());
  }

  function setNativeValue(input, value) {
    const desc = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    );
    if (desc && desc.set) desc.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // The database list is long and virtualised — countries far down the list are
  // not in the DOM until filtered. Typing into the dropdown's search box brings
  // the wanted one into view.
  //
  // Scoped to the open menu on purpose: a page-wide "search box" lookup can land
  // on Keyword Overview's own keyword search bar, and typing a country name
  // there would fire a search for it.
  function findDropdownSearchInput() {
    const options = databaseMenuOptions();
    const container = options[0]?.closest(MENU_CONTAINER_SELECTOR);

    for (const scope of [container, container?.parentElement]) {
      if (!scope) continue;
      const input = scope.querySelector('input[type="text"], input:not([type])');
      if (input && isVisible(input)) return input;
    }

    for (const input of document.querySelectorAll(
      'input[placeholder*="Search" i], input[placeholder*="Find" i]'
    )) {
      if (!isVisible(input)) continue;
      if (input.closest('[data-test="searchbar"], form, header')) continue;
      if (input.matches('[data-test="searchbar_input"]')) continue;
      return input;
    }
    return null;
  }

  // Poll for the filtered list instead of sleeping a flat 500ms for it: the
  // list re-renders in well under that most of the time, and this runs on every
  // database switch of every keyword.
  async function filterDropdown(text, timeoutMs = 900) {
    const input = findDropdownSearchInput();
    if (!input) return false;

    input.focus();
    setNativeValue(input, text);

    const target = String(text || "").toLowerCase();
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await sleep(80);
      const options = databaseMenuOptions(1);
      if (options.length && options.length <= 12) {
        if (options.some((o) => optionName(o).toLowerCase().startsWith(target))) break;
      }
    }
    return true;
  }

  async function clearDropdownFilter() {
    const input = findDropdownSearchInput();
    if (input && input.value) {
      setNativeValue(input, "");
      await sleep(200);
    }
  }

  // Open the database menu. Each candidate trigger is clicked in turn until one
  // produces a menu that holds recognisable country names; a wrong menu
  // (Desktop / date picker) is dismissed before moving on.
  async function openCountryDropdown(timeoutMs = 4000) {
    if (databaseMenuOptions(MIN_DATABASE_OPTIONS).length >= MIN_DATABASE_OPTIONS) {
      return true;
    }

    // The real control first, then the guesses — so the Desktop and date
    // triggers are never even tried when the database button is identifiable.
    const database = findDatabaseTrigger();
    const triggers = database
      ? [database, ...findTriggers().filter((t) => t !== database)]
      : findTriggers();

    if (triggers.length === 0) {
      console.warn("[Country] No database selector found on this page");
      return false;
    }

    for (const trigger of triggers) {
      realClick(trigger);

      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const options = databaseMenuOptions(MIN_DATABASE_OPTIONS);
        if (options.length >= MIN_DATABASE_OPTIONS) {
          console.log(`[Country] Dropdown open with ${options.length} databases`);
          return true;
        }
        // The menu is a dialog, so it may render its list a tick after the
        // trigger flips aria-expanded. Keep waiting while it says it is open.
        if (trigger.getAttribute("aria-expanded") === "false" && Date.now() - start > 800) {
          break;
        }
        await sleep(100);
      }

      console.log(
        `[Country] Trigger "${normText(trigger).slice(0, 30)}" did not open the database list — trying the next`
      );
      closeAnyDropdown();
      await sleep(200);
    }

    console.warn("[Country] Could not open the database dropdown");
    return false;
  }

  function getCountryOptions() {
    const countries = [];

    databaseMenuOptions(1).forEach((opt) => {
      const value = opt.getAttribute("value") || opt.getAttribute("data-value") || "";
      const name = optionName(opt);
      if (name) countries.push({ value: value || name, name, element: opt });
    });

    return countries;
  }

  function closeDropdown() {
    closeAnyDropdown();
  }

  // Did the header settle on the database we asked for? Compared as ?db= codes
  // when both sides resolve to one — "United States" vs "United Arab Emirates"
  // style near-misses cannot survive an exact code comparison.
  function countryMatches(current, target) {
    const currentCode = dbCodeFor(current);
    const targetCode = dbCodeFor(target);
    if (currentCode && targetCode) return currentCode === targetCode;

    const a = String(current || "").toLowerCase().trim();
    const b = String(target || "").toLowerCase().trim();
    if (!a || !b) return false;
    return a === b;
  }

  async function waitForCountryApplied(target, waitForData) {
    // Let the reload start before the caller waits for fresh data, otherwise
    // the still-visible old numbers can be read as if they were the new ones.
    // Short, because the real guard is the header flipping to the new database
    // below — this only has to outlast the click handler.
    await sleep(400);

    const start = Date.now();
    while (Date.now() - start < 8000) {
      if (countryMatches(getCurrentCountryName(), target)) break;
      await sleep(120);
    }

    if (typeof waitForData === "function") await waitForData();
    return getCurrentCountryName();
  }

  // Select a database by visible name. Returns the name actually selected, or
  // "" when the country could not be found.
  async function selectCountryByName(wanted, waitForData) {
    const target = String(wanted || "").trim();
    if (!target) return "";

    if (countryMatches(getCurrentCountryName(), target)) {
      console.log(`[Country] Already on ${getCurrentCountryName()}`);
      return getCurrentCountryName();
    }

    if (!(await openCountryDropdown())) return "";

    // Narrow the virtualised list so the wanted database is actually rendered.
    await filterDropdown(target);

    const lower = target.toLowerCase();
    const options = getCountryOptions();
    const match =
      options.find((c) => c.name.toLowerCase() === lower) ||
      options.find((c) => countryMatches(c.name, target)) ||
      options.find((c) => c.name.toLowerCase().startsWith(lower)) ||
      options.find((c) => String(c.value).toLowerCase() === lower);

    if (!match) {
      console.warn(
        `[Country] "${wanted}" is not in the database list. Visible: ` +
        options.slice(0, 8).map((c) => c.name).join(", ")
      );
      await clearDropdownFilter();
      closeDropdown();
      return "";
    }

    console.log(`[Country] Selecting database: ${match.name}`);
    realClick(match.element);

    const applied = await waitForCountryApplied(match.name, waitForData);
    if (!countryMatches(applied, target)) {
      console.warn(`[Country] Still on "${applied}" after selecting "${match.name}"`);
      return "";
    }

    console.log(`[Country] Now on ${applied}`);
    return applied;
  }

  // Lets the popup populate its country dropdown from whichever Semrush tab is open.
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== "GET_COUNTRY_LIST") return;

    (async () => {
      try {
        const opened = await openCountryDropdown();
        if (!opened) {
          sendResponse({ success: false, error: "Country selector not found" });
          return;
        }
        const countries = getCountryOptions().map((c) => ({ name: c.name }));
        closeDropdown();
        sendResponse({ success: countries.length > 0, countries });
      } catch (e) {
        sendResponse({ success: false, error: e.message });
      }
    })();

    return true;
  });

  // Select a database by its Semrush code ("us", "in", "de"). Used by the
  // top-country mode, where the source is the Global Volume breakdown, which
  // lists 2-letter codes rather than full names.
  async function selectCountryByCode(code, waitForData) {
    const target = dbCodeFor(code);
    if (!target) {
      console.warn(`[Country] "${code}" is not a known Semrush database`);
      return "";
    }

    // Prefer the full name: dropdown options are labelled by name, and many
    // carry no value attribute to match a code against.
    const name = DB_CODE_TO_NAME[target];
    if (name) {
      const selected = await selectCountryByName(name, waitForData);
      if (selected) return selected;
    }

    if (!(await openCountryDropdown())) return "";

    const match = getCountryOptions().find(
      (c) => dbCodeFor(c.value) === target || dbCodeFor(c.name) === target
    );
    if (!match) {
      console.warn(`[Country] Database "${code}" not found (name: ${name || "unknown"})`);
      closeDropdown();
      return "";
    }

    if (countryMatches(getCurrentCountryName(), match.name)) {
      closeDropdown();
      return getCurrentCountryName();
    }

    console.log(`[Country] Selecting database: ${match.name} (${target})`);
    realClick(match.element);

    const applied = await waitForCountryApplied(match.name, waitForData);
    if (!countryMatches(applied, match.name)) {
      console.warn(`[Country] Still on "${applied}" after selecting "${match.name}"`);
      return "";
    }
    return applied;
  }

  // First entry in the database dropdown — Semrush lists the most relevant
  // database first, which is the "top country" for pages with no volume
  // breakdown to rank by.
  async function selectTopCountry(waitForData) {
    if (!(await openCountryDropdown())) return "";

    const options = getCountryOptions();
    if (options.length === 0) {
      closeDropdown();
      return "";
    }

    const top = options[0];
    if (countryMatches(getCurrentCountryName(), top.name)) {
      closeDropdown();
      return top.name;
    }

    console.log(`[Country] Selecting top database: ${top.name}`);
    realClick(top.element);

    const applied = await waitForCountryApplied(top.name, waitForData);
    if (!countryMatches(applied, top.name)) {
      console.warn(`[Country] Still on "${applied}" after selecting "${top.name}"`);
      return "";
    }
    return applied;
  }

  window.KwsCountry = {
    getCurrentCountryName,
    getCurrentDbCode,
    getUiDbCode: uiDbCode,
    dbCodeFor,
    DB_CODE_TO_NAME,
    openCountryDropdown,
    getCountryOptions,
    selectCountryByName,
    selectCountryByCode,
    selectTopCountry,
  };
})();
