# SEMrush Scraper

A Chrome extension that collects data from SEMrush reports and exports it as CSV. It drives the SEMrush pages in your own logged-in browser session: either running through a list of URLs or keywords from a CSV, or reading whatever report you already have open (**Just Scrape**).

> Scraping only runs after you press **Start** in the popup. While the popup shows **Stopped** or **Ready**, the extension does nothing on its own: it does not redirect away from the SEMrush home page and does not start any report by itself.

---

## Installation

1. Open Chrome and go to `chrome://extensions/`.
2. Turn on **Developer mode** (top-right corner).
3. Click **Load unpacked** and select this project folder.
4. Pin the extension to the toolbar and log in to SEMrush in the same browser.

After updating the code, click the reload icon on the extension's card in `chrome://extensions/`, then **refresh any open SEMrush tabs** so they pick up the new scripts.

---

## Scrape modes

Choose a mode from the **Scrape Mode** dropdown in the popup, then press **Start**.

| Mode | Input | What it collects |
|---|---|---|
| **Organic Rankings** | `Urls` column of the Input CSV | Keywords each URL ranks for: keyword, search volume, country, position, traffic, URL. Options for a specific country or the top countries, and keywords per country. |
| **URL Overview** | `Urls` column | Cited pages, organic traffic, organic keywords, and the Top Organic Keywords table (keyword, position, volume, traffic). |
| **Domain Overview** | `Urls` column | AI visibility, cited pages, authority score, organic traffic and keywords, with their trends. |
| **Top Pages** | `Urls` column (one run per domain) | Each domain's top pages: URL, traffic, referring domains, top keyword. Walks the report's pages; **Pages / Domain** and **Pagination Pages** limit how much is taken (0 = everything). |
| **Keyword Gap** | `Keyword Gap.csv` in the extension folder | Keywords your site is missing against competitors: keyword, volume, KD, your URL. |
| **Keyword Magic Tool** | `kws` column of the Input CSV | Keyword ideas for each seed keyword: keyword, volume, KD, country. Optional specific country or top countries. |
| **KW Overview** | `kws` column | Keyword Overview metrics for each keyword, including the SERP results. |
| **Just Scrape** | None: the page open in the current tab | See below. |

### Just Scrape

Open any SEMrush page, set it up the way you want (domain, country, filters, sorting), choose **Just Scrape**, and press **Start**. The extension reads that page as it is: it does not search, switch country, or change your filters.

- **Known reports** (Top Pages, Organic Positions, Domain/URL Overview, Keyword Magic Tool, Keyword Overview, Keyword Gap) use their own scrapers and export in the same format as their modes above.
- **Any other page with a data table** (Organic Rankings 2.0, Compare Domains, Backlinks, the other Organic Research tabs, and so on) is read by a generic table reader that takes every column of the page's main table.
- **Pages:** choose **All pages**, or **First N pages** and enter a number. The scraper clicks **Next** until it reaches that page or the report ends. It never clicks "»" (jump to last page).

Each Just Scrape run downloads a CSV of that page when it finishes.

---

## Input files

### Input CSV (Organic, URL/Domain Overview, Top Pages, Keyword Magic, KW Overview)

One CSV with two columns. Fill whichever one the mode uses:

```csv
kws,urls
ui ux design agency,
,superside.com
,https://www.example.com/blog/post
```

- `urls`: domains or page URLs. Top Pages reduces each URL to its domain and runs each domain once.
- `kws`: keywords, for Keyword Magic Tool and KW Overview.

The bundled `input.csv` is loaded by default. Use the popup's upload button to load a different file. **Start** and **End** pick a range of CSV rows: row 1 is the header, so the first data row is row 2.

### Keyword Gap.csv

Place `Keyword Gap.csv` in the extension folder with these columns:

```csv
our_url,competitors_url
oursite.com,competitor-one.com
,competitor-two.com
```

Use the popup's reload button after editing it.

---

## Output

- A CSV is downloaded automatically when a run finishes. Organic Rankings also downloads one CSV per URL and country as it goes.
- **Download** in the popup re-exports everything stored for the selected mode.
- Results **accumulate across runs** until you press **Clear Data**, which also clears the loaded input list.
- The popup shows input, done, stored and error counts, plus a status row for each URL or keyword.

---

## Project files

```
manifest.json            Extension manifest (permissions, content scripts)
background.js            Service worker: queues, tab navigation, result storage, CSV export
popup.html / popup.js    Popup UI and settings
popup.css                Popup styles
hud.js                   On-page status overlay
content.js               Organic Positions and Domain/URL Overview pages
toppages_content.js      Top Pages report
keywordgap_content.js    Keyword Gap report
keywordmagic_content.js  Keyword Magic Tool
kwoverview_content.js    Keyword Overview
country_select.js        Database (country) dropdown helper
pager.js                 Shared "Next page" helper used by Just Scrape
generic_content.js       Generic table reader for Just Scrape
input.csv                Default input list
```

Login details (`credentials.json`, `login info.xls`) and CSV files are git-ignored and stay on your machine. The extension does not read them: it uses whatever SEMrush session the browser is logged in to.
