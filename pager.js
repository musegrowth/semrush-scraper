// Shared pagination helper for Just Scrape.
//
// SEMrush report tables end in the same pager: « | Prev | Next | Page: [n] of N.
// Each content script reads its own table; this file only finds the "Next"
// control, presses it, and waits until the table actually shows a different
// page. Loaded alongside the report scripts (manifest + on-demand injection),
// and exposed as window.SemrushPager in the extension's isolated world.
(function () {
  if (window.SemrushPager) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isDisabled(el) {
    const dataDisabled = el.getAttribute("data-disabled");
    return (
      !!el.disabled ||
      el.getAttribute("aria-disabled") === "true" ||
      (dataDisabled !== null && dataDisabled !== "false") ||
      (typeof el.className === "string" && /\bdisabled\b/i.test(el.className))
    );
  }

  // Labelled controls first; then a button whose whole caption is "Next".
  // Never "»" — on these pagers that is "last page", and jumping there would
  // skip everything in between.
  function findNextButton() {
    const labelled = document.querySelectorAll(
      '[data-ui-name="Pagination.NextPage"], button[aria-label*="next" i], a[aria-label*="next" i], button[title*="next" i]'
    );
    for (const el of labelled) {
      if (isVisible(el)) return isDisabled(el) ? null : el;
    }

    for (const el of document.querySelectorAll('button, a[role="button"], [role="button"]')) {
      const text = (el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (text !== "next" && text !== "next page" && text !== "›") continue;
      if (!isVisible(el)) continue;
      return isDisabled(el) ? null : el;
    }
    return null;
  }

  // "Page: [3] of 388" -> { current: 3, total: 388 } when the pager shows it.
  function pageInfo() {
    const input =
      document.querySelector('[data-ui-name="Pagination.PageInput"] input') ||
      document.querySelector('input[data-ui-name="Pagination.PageInput.Value"]') ||
      document.querySelector('[data-ui-name="Pagination.PageInput"]');
    const current = parseInt(input && "value" in input ? input.value : "", 10);

    let total = NaN;
    const totalEl = document.querySelector('[data-ui-name="Pagination.TotalPages"]');
    if (totalEl) total = parseInt((totalEl.textContent || "").replace(/[^\d]/g, ""), 10);

    return {
      current: Number.isFinite(current) ? current : null,
      total: Number.isFinite(total) ? total : null,
    };
  }

  // Press Next and wait until signature() returns something new (and
  // non-empty). Returns false when there is no next page, the click did not
  // take, or the run was stopped.
  async function goNext(signature, { timeoutMs = 30000, shouldStop = () => false } = {}) {
    const button = findNextButton();
    if (!button) return false;

    const before = signature();
    button.scrollIntoView({ block: "center" });
    button.click();

    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (shouldStop()) return false;
      await sleep(300);
      const now = signature();
      if (now && now !== before) {
        await sleep(400); // let the rest of the rows render
        return true;
      }
    }
    return false;
  }

  // The page limit as the content scripts use it: 0 = all pages, which still
  // stops at a generous ceiling so a mis-read pager cannot loop forever.
  const MAX_PAGES = 1000;
  function pageCap(limit) {
    const n = parseInt(limit, 10);
    return n > 0 ? Math.min(n, MAX_PAGES) : MAX_PAGES;
  }

  window.SemrushPager = { findNextButton, goNext, pageInfo, pageCap, MAX_PAGES };
})();
