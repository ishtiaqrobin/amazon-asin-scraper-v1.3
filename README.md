# Amazon ASIN Scraper — Chrome Extension (v1.3)

A Manifest V3 Chrome extension that harvests top-performing ASINs from Amazon
search pages for affiliate research. Give it keywords and quality thresholds,
and it returns a ranked, filtered ASIN list you can copy or download as CSV.

It was built as the research tool for an Amazon affiliate video pipeline:
the ASINs it collects feed the video production workflow directly, in the
`keyword, ASIN, ASIN, ...` format that workflow expects.

- **Version:** 1.3 (popup UI labelled “v1.3 Pro”)
- **Platform:** Google Chrome, Manifest V3
- **Stack:** Vanilla JavaScript — no framework, no build step, no backend
- **Author:** Ishtiaq Robin — [ishtiaqrobin.vercel.app/projects/amazon-asin-scraper](https://ishtiaqrobin.vercel.app/projects/amazon-asin-scraper)
- **Source:** [github.com/ishtiaqrobin/amazon-asin-scraper-v1.3](https://github.com/ishtiaqrobin/amazon-asin-scraper-v1.3)

---

## The problem it solves

A naive Amazon scraper returns junk: accessories for a product instead of the
product itself, the wrong gender variant, sponsored listings, and items with
no sales history. For affiliate research, that junk wastes the entire
downstream pipeline — a video built around the wrong ASIN is a video that
earns nothing.

This extension encodes affiliate-research judgement in code, and it survives
long multi-keyword runs without the user babysitting the popup.

---

## Features

- **Bulk keywords** — paste keywords separated by commas or new lines, with
  a live keyword counter and Copy / Paste / Clear toolbar actions.
- **Per-keyword target count** — default 5 ASINs per keyword, adjustable
  from 1 to 100.
- **Background scraping** — the run lives in a service worker in an
  inactive Amazon tab, so it keeps going after the popup is closed or the
  user switches tabs. The toolbar badge shows `RUN`, `DONE`, or `ERR`.
- **Up to 15 search pages per keyword** — the page limit scales with the
  target count (`min(15, max(3, ceil(count / 3)))`), and a run stops early
  once enough candidates are found.
- **Relevance engine** — strict keyword-token matching with light stemming,
  gender matching, an accessory/part auto-exclusion list, and user-defined
  negative keywords (see below).
- **Sponsored-ad filtering** — sponsored listings are detected and excluded
  by default.
- **Quality filters** — minimum rating, review count, past-month sales,
  and a min/max price range.
- **Ranking** — by past-month sales first, then review count, then rating,
  with ASIN de-duplication across pages.
- **Live results preview** — results appear grouped by keyword, with ASIN,
  sales badge, rating, review count, and price, plus a direct View link to
  each product on Amazon.
- **Per-item and per-keyword delete** — remove a single ASIN or a whole
  keyword group; the CSV is rebuilt from what remains.
- **Export** — Download CSV (UTF-8 with BOM) or Copy ASINs in
  `keyword, ASIN, ASIN, ...` format, ready to paste into video metadata.
- **Stop / cancel, completion notification, and saved settings** — settings
  persist in `chrome.storage.local` between sessions.
- **Dark and light themes** — dark is the default; toggle from the header.
- **Open in tab mode** — open the popup as a permanent browser tab for
  long runs (`popup.html?mode=tab`).

---

## How it works

Three parts, each with one job:

```
Popup (popup.html / popup.js)
  │  keywords, thresholds, progress, results, export
  ▼  chrome.runtime.sendMessage({ action: "START_SCRAPE", config })
Background service worker (background.js)
  │  drives the run, filters, ranks, builds the CSV
  ▼  opens an inactive amazon.com tab, navigates page by page
Content script (content.js)
   │  parses each Amazon search-results page
   ▼  returns ASIN, title, price, rating, reviews, sales, sponsored flag
```

### 1. Popup (`popup.html`, `popup.js`, `style/style.css`)

The user interface. It collects the keywords and settings, sends a
`START_SCRAPE` message to the background worker, then polls the scrape
state once a second and renders live progress and results. It also handles
Copy ASINs, Download CSV, Clear All (two-stage confirm), per-item and
per-keyword delete, theme switching, and tab mode. The stylesheet
(`style/style.css`, ~940 lines) is a hand-written design system with
light/dark tokens, shared with the companion Amazon Tube Pro tool.

### 2. Background service worker (`background.js`)

The engine. On `START_SCRAPE` it:

1. Opens an inactive tab at `amazon.com` and, for each keyword, navigates
   through Amazon search pages (`amazon.com/s?k=<keyword>&page=<n>`),
   waiting up to 12 seconds for the tab to finish loading plus 3.5 seconds
   for dynamic search content to settle.
2. Asks the content script for that page's products (with one retry if the
   first message fails), then applies, in order: sponsored exclusion,
   relevance check, and numeric filters (rating, reviews, sales, price).
3. De-duplicates ASINs, sorts candidates by sales, then reviews, then
   rating, and keeps the top `count` per keyword.
4. Builds the CSV, sets the badge to `DONE`, shows a completion
   notification, and stores the results so the popup can display and
   re-download them. The tab is closed when the run finishes or errors.
   Stopping mid-run sets a cancel flag; the current page finishes, then
   the run ends cleanly.

State (running, current keyword/page, results, last CSV, status text) is
kept in memory and mirrored to `chrome.storage.local`, so a reopened popup
picks up where the run left off. If the browser restarts mid-run, the
saved state is marked “Interrupted. Ready to scan…” instead of resuming
silently.

### 3. Content script (`content.js`)

Runs on `https://*.amazon.com/*` and parses the search-results DOM. For each
`div[data-component-type="s-search-result"]` it extracts:

| Field | Source |
|---|---|
| ASIN | `data-asin` attribute |
| Title | result heading (`h2 a span`, with fallbacks) |
| Price | `.a-price .a-offscreen`, with whole/fraction fallback |
| Rating | star icon `aria-label` / alt text (“4.5 out of 5 stars”) |
| Review count | review-count link, with K/M parsing |
| Past-month sales | “bought / ordered in past month” text, with K/M parsing |
| Sponsored? | `AdHolder` class, `data-ad-id`, sponsored-label selectors, or a “Sponsored” aria-label/text |

It returns the current page's products (capped at 100) to the background
worker. It does not navigate, click, or log in — it only reads the page
the user is already viewing.

---

## The relevance engine

This is the part that makes the output trustworthy. `checkRelevance()` in
`background.js` rejects a candidate if any of these fail:

1. **Custom negative keywords** — any user-supplied word found in the
   title (unless it is also in the keyword itself) rejects the product.
2. **Accessory / part auto-exclusion** — titles matching laces, insoles /
   inserts, socks, shoe horns, crease protectors, shoe trees, cleaners,
   shoe racks/bags/boxes, screen protectors, chargers / cables, carrying
   cases, or “replacement / cover / case / strap only” patterns are
   rejected, unless the keyword itself is asking for that accessory.
3. **Strict gender match** — if the keyword is male (“men”, “mens”,
   “male”, “boy”…) and the title is female-only (or vice versa), the
   product is rejected.
4. **Strict keyword relevance** — every meaningful token of the keyword
   (stop words such as “for”, “the”, “best”, “top” removed) must appear in
   the title, with light stemming (`walking` → `walk`, `runners` → `runner`,
   `shoes` → `shoe`). Activity words get special handling: `walking`,
   `running`, `hiking`, and `trekking` must match their verb family, and
   `shoe(s)` accepts shoe / sneaker / footwear / loafer / boot / clog.

**Note on scope:** the accessory, gender, and activity rules were written
for footwear keywords, where they matter most. For other categories
(kitchen, home, electronics…), those rules are mostly inactive and the
generic token match does the work. Extending the accessory list per
category is the natural next step if a category starts returning junk.

---

## Ranking and filters

**Ranking (per keyword, after filtering):**

1. Past-month sales — highest first
2. Review count — highest first (tie-break)
3. Rating — highest first (final tie-break)

**Filters (all optional, 0 = no limit):**

| Setting | Default | Meaning |
|---|---|---|
| ASINs per keyword | 5 | How many top ASINs to keep per keyword |
| Min Rating (0–5) | 0 | Reject products below this star rating |
| Min Reviews | 0 | Reject products with fewer reviews |
| Min Sales (per month) | 0 | Reject products with fewer past-month sales |
| Min Price ($) | 0 | Reject products cheaper than this |
| Max Price ($, 0 = any) | 0 | Reject products more expensive than this |
| Strict Keyword Relevance | On | Require every keyword token in the title |
| Strict Gender Match | On | Reject opposite-gender products |
| Exclude Accessories | On | Reject accessory/part titles |
| Exclude Sponsored Ads | On | Reject sponsored listings |
| Custom Negative Words | — | Comma-separated words that reject a title |

---

## CSV export

Downloaded as `amazon_products_data.csv` (UTF-8 with BOM, so Excel opens
it correctly). Columns:

```
Keyword + ASINs, Individual ASIN, Product Title, Product Link,
Rating, Customer Review Count, Last Month Order/Sales, Price
```

Each product is one row. Below the product rows, a blank separator row is
followed by one **combo row per keyword** in this format:

```
"air fryer, B0XXXXXXX1, B0XXXXXXX2, B0XXXXXXX3, B0XXXXXXX4, B0XXXXXXX5"
```

The **Copy ASINs** button copies the same combo format to the clipboard,
one keyword per line — ready to paste into video metadata.

---

## Installation (load unpacked)

There is no Chrome Web Store listing; install it as an unpacked extension:

1. Download or clone this repository.
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the repository folder
   (the folder containing `manifest.json`).
5. The extension icon appears in the toolbar. Pin it for easy access.

To update after changing the code, click the reload icon on the extension
card at `chrome://extensions`. To remove it, click **Remove** on the same
card.

---

## Usage

1. Go to `amazon.com` in Chrome (the extension only runs on
   `https://*.amazon.com/*`).
2. Click the extension icon to open the popup — or open it in a tab with
   the header button, for long runs.
3. Paste keywords into **Search Keywords**, one per line or
   comma-separated. The counter shows how many were entered.
4. Set **ASINs to gather per keyword** and the Accuracy / Metrics filters.
   The defaults (5 ASINs, all relevance toggles on, no minimums) are a
   good starting point.
5. Click **Start Collecting**. Progress shows the current keyword, page,
   and candidates found; the badge shows `RUN`. You can close the popup
   or switch tabs — the run continues in the background.
6. When it finishes (`DONE` badge + notification), review the results in
   the popup. Delete any ASIN or keyword group you do not want.
7. Click **Download CSV** or **Copy ASINs**.

**Tips**

- Start with one keyword and the default settings to confirm the output
  looks right before running a long batch.
- If a keyword returns nothing, loosen the filters first (especially
  Min Sales / Min Reviews) — strict relevance plus high minimums can
  legitimately leave zero matches.
- Results are stored locally, so you can close the popup and download the
  CSV later from the same browser profile.

---

## Permissions

Declared in `manifest.json`. Each one is used by a specific feature:

| Permission | Used for |
|---|---|
| `scripting`, `activeTab`, `tabs` | Opening the background Amazon tab and messaging the content script |
| `storage` | Saving settings and scrape state locally |
| `downloads` | Downloading the CSV file |
| `notifications` | Completion notification |
| `clipboardRead`, `clipboardWrite` | Paste Keywords and Copy ASINs / Copy Keywords |
| Host: `https://*.amazon.com/*` | Content script runs only on Amazon search pages |

There is no remote server, no API key, and no account — the extension
talks only to Amazon pages in the user's own browser.

---

## Privacy

- All scraping, filtering, and ranking happen locally in the browser.
- No product data, keywords, or settings are sent to any server.
- Settings and results live in `chrome.storage.local` on the user's
  machine; the CSV is downloaded locally.
- The extension does not log in to Amazon, does not read the cart or
  checkout, and does not access any other website.

---

## Project structure

```
amazon-asin-scraper-v1.3/
├── manifest.json        # MV3 manifest: permissions, content script, popup, service worker
├── popup.html           # Popup UI (keywords, filters, results, actions)
├── popup.js             # Popup controller: settings, polling, rendering, export
├── background.js        # Service worker: scraping loop, relevance engine, ranking, CSV
├── content.js           # Content script: parses Amazon search-result DOM
├── style/
│   └── style.css        # Design system: light/dark tokens, ~940 lines
└── icons/
    ├── icon16.png
    ├── icon32.png
    ├── icon48.png
    ├── icon128.png
    └── icon512.png
```

Total: ~2,000 lines of HTML/JS/JSON plus the stylesheet. No dependencies,
no build step — edit a file, reload the extension, and the change is live.

---

## Limitations and known issues

- **Amazon DOM dependency.** The content script reads Amazon's
  search-results markup (`data-component-type="s-search-result"` and
  related selectors). If Amazon changes its page layout, parsing can
  break or return fewer fields until the selectors are updated.
- **Search pages only.** The extension works from Amazon search result
  pages; it does not scrape product detail pages, bestseller lists, or
  other marketplaces (`.com` only, per host permissions).
- **No anti-bot handling.** It relies on Amazon search pages loading
  normally in the user's browser. If Amazon shows a block or captcha,
  the run will return no results for those pages.
- **Relevance rules are footwear-first.** See the note in
  “The relevance engine” — accessory and gender rules are tuned for
  shoes; other categories rely mainly on token matching.
- **No tests.** There is no automated test suite; changes are verified by
  running the extension manually against live Amazon search pages.
- **No license file.** No license is included in this repository.

---

## Possible improvements

- Per-category accessory lists (kitchen, home, electronics) so the
  relevance engine is as strict outside footwear as it is inside it.
- A selector health check that warns when Amazon's markup has changed.
- Optional detail-page enrichment (e.g. brand, category) for the CSV.
- Export presets (CSV for spreadsheets vs. combo rows for video metadata).

---

## Version history

- **v1.3** — Background service-worker scraping (survives popup close),
  relevance engine with gender/accessory/negative-keyword rules, sponsored
  filtering, sales-based ranking, CSV + combo-row export, dark/light
  themes, tab mode, saved settings.

---

*Built for affiliate research — collect ASINs, verify them before
publishing, and let the content pipeline do the rest.*
