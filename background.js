// Amazon ASIN Scraper - Background Service Worker
// Handles scraping independently from popup lifecycle so it never closes on blur or tab switch.

let scrapeState = {
    isRunning: false,
    isCancelled: false,
    status: "Ready to scan...",
    currentKeyword: "",
    page: 1,
    collectedCount: 0,
    targetCount: 0,
    totalCollected: 0,
    results: [],
    lastCsvContent: null,
    lastCsvFilename: null,
    error: null
};

// Initialize state in storage
chrome.storage.local.get(['scrapeState'], (saved) => {
    if (saved && saved.scrapeState) {
        scrapeState = saved.scrapeState;
        if (scrapeState.isRunning) {
            scrapeState.isRunning = false;
            scrapeState.status = "Interrupted. Ready to scan...";
            chrome.storage.local.set({ scrapeState });
        }
    } else {
        chrome.storage.local.set({ scrapeState });
    }
});

function updateState(updates) {
    Object.assign(scrapeState, updates);
    chrome.storage.local.set({ scrapeState });
    // Broadcast update to popup if open, handling lastError safely so Chrome never logs unchecked errors
    chrome.runtime.sendMessage({ action: "STATE_UPDATED", state: scrapeState }, () => {
        if (chrome.runtime.lastError) {
            // Popup is closed, safely ignore
        }
    });
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "START_SCRAPE") {
        if (scrapeState.isRunning) {
            sendResponse({ error: "Scraping is already running." });
        } else {
            sendResponse({ success: true });
            startScraping(request.config);
        }
        return false; // Response sent synchronously
    }

    if (request.action === "STOP_SCRAPE") {
        scrapeState.isCancelled = true;
        updateState({ status: "Stopping scraper...", isCancelled: true });
        sendResponse({ success: true });
        return false; // Response sent synchronously
    }

    if (request.action === "GET_SCRAPE_STATE") {
        sendResponse({ state: scrapeState });
        return false; // Response sent synchronously
    }

    if (request.action === "DOWNLOAD_LAST_CSV") {
        if (scrapeState.lastCsvContent) {
            downloadCsv(scrapeState.lastCsvContent, scrapeState.lastCsvFilename || "amazon_products_data.csv");
            sendResponse({ success: true });
        } else {
            sendResponse({ error: "No CSV available to download." });
        }
        return false; // Response sent synchronously
    }

    if (request.action === "DELETE_ASIN") {
        const { asin, keyword } = request;
        if (Array.isArray(scrapeState.results)) {
            scrapeState.results.forEach(grp => {
                if (!keyword || grp.keyword === keyword) {
                    grp.items = grp.items.filter(it => it.asin !== asin);
                }
            });
            scrapeState.results = scrapeState.results.filter(grp => grp.items && grp.items.length > 0);

            let total = 0;
            scrapeState.results.forEach(grp => { total += grp.items.length; });
            scrapeState.totalCollected = total;
            scrapeState.lastCsvContent = buildCsvFromResults(scrapeState.results);

            if (total === 0) {
                chrome.action.setBadgeText({ text: "" });
                updateState({
                    results: [],
                    totalCollected: 0,
                    lastCsvContent: null,
                    status: "All ASINs removed."
                });
            } else {
                updateState({
                    results: scrapeState.results,
                    totalCollected: total,
                    lastCsvContent: scrapeState.lastCsvContent,
                    status: `Removed ${asin} (${total} remaining).`
                });
            }
            sendResponse({ success: true, total: total });
        } else {
            sendResponse({ error: "No results to remove from." });
        }
        return false;
    }

    if (request.action === "DELETE_KEYWORD_GROUP") {
        const { keyword } = request;
        if (Array.isArray(scrapeState.results)) {
            scrapeState.results = scrapeState.results.filter(grp => grp.keyword !== keyword);
            let total = 0;
            scrapeState.results.forEach(grp => { total += grp.items.length; });
            scrapeState.totalCollected = total;
            scrapeState.lastCsvContent = buildCsvFromResults(scrapeState.results);

            if (total === 0) {
                chrome.action.setBadgeText({ text: "" });
                updateState({
                    results: [],
                    totalCollected: 0,
                    lastCsvContent: null,
                    status: "All ASINs removed."
                });
            } else {
                updateState({
                    results: scrapeState.results,
                    totalCollected: total,
                    lastCsvContent: scrapeState.lastCsvContent,
                    status: `Removed keyword "${keyword}" (${total} remaining).`
                });
            }
            sendResponse({ success: true, total: total });
        } else {
            sendResponse({ error: "No results to remove from." });
        }
        return false;
    }

    if (request.action === "CLEAR_ALL_RESULTS") {
        scrapeState.results = [];
        scrapeState.totalCollected = 0;
        scrapeState.lastCsvContent = null;
        chrome.action.setBadgeText({ text: "" });
        updateState({
            results: [],
            totalCollected: 0,
            lastCsvContent: null,
            status: "All collected ASINs cleared."
        });
        sendResponse({ success: true });
        return false;
    }

    return false;
});

async function startScraping(config) {
    const {
        keywords = [],
        count = 5,
        minRating = 0,
        minReviews = 0,
        minSales = 0,
        minPrice = 0,
        maxPrice = 0,
        strictRelevance = true,
        strictGender = true,
        excludeAccessories = true,
        excludeSponsored = true,
        negativeKeywords = []
    } = config;

    scrapeState.isRunning = true;
    scrapeState.isCancelled = false;
    scrapeState.results = [];
    scrapeState.error = null;
    scrapeState.totalCollected = 0;

    chrome.action.setBadgeText({ text: "RUN" });
    chrome.action.setBadgeBackgroundColor({ color: "#FF9900" });

    updateState({
        isRunning: true,
        isCancelled: false,
        status: "Starting background search...",
        results: [],
        totalCollected: 0
    });

    let targetTabId = null;

    try {
        // Open background tab to Amazon
        const tab = await chrome.tabs.create({
            url: "https://www.amazon.com/",
            active: false
        });
        targetTabId = tab.id;

        const globalRows = [];
        const comboRows = [];
        const allKeywordsResults = [];

        for (let kIndex = 0; kIndex < keywords.length; kIndex++) {
            if (scrapeState.isCancelled) break;

            const keyword = keywords[kIndex];
            const seenAsins = new Set();
            const keywordCandidates = [];
            let currentPage = 1;
            let skippedCount = 0;

            updateState({
                currentKeyword: keyword,
                page: currentPage,
                status: `[${kIndex + 1}/${keywords.length}] Searching: "${keyword}" (Page ${currentPage})...`
            });

            const maxPages = Math.min(15, Math.max(3, Math.ceil(count / 3)));

            while (currentPage <= maxPages && !scrapeState.isCancelled) {
                const pageUrl = `https://www.amazon.com/s?k=${encodeURIComponent(keyword)}&page=${currentPage}`;
                
                updateState({
                    page: currentPage,
                    status: `[${kIndex + 1}/${keywords.length}] "${keyword}" - Page ${currentPage} (Candidates: ${keywordCandidates.length}/${count})...`
                });

                await chrome.tabs.update(targetTabId, { url: pageUrl });

                // Wait for tab navigation to complete with timeout protection
                await waitForTabComplete(targetTabId, 12000);

                // Wait for dynamic search content to settle
                await sleep(3500);

                if (scrapeState.isCancelled) break;

                // Send collect message to content script
                let pageData = null;
                try {
                    pageData = await chrome.tabs.sendMessage(targetTabId, { action: "collect", count: 100 });
                } catch (err) {
                    console.warn("Retry content message...", err);
                    await sleep(2000);
                    pageData = await chrome.tabs.sendMessage(targetTabId, { action: "collect", count: 100 }).catch(() => null);
                }

                if (pageData && Array.isArray(pageData.asins) && pageData.asins.length > 0) {
                    for (const item of pageData.asins) {
                        if (seenAsins.has(item.asin)) continue;

                        // 1. Sponsored Ad Exclusion
                        if (excludeSponsored && item.isSponsored) {
                            skippedCount++;
                            continue;
                        }

                        // 2. Accuracy & Relevance Verification
                        const relevance = checkRelevance(keyword, item.title, {
                            strictRelevance,
                            strictGender,
                            excludeAccessories,
                            negativeKeywords
                        });

                        if (!relevance.valid) {
                            skippedCount++;
                            continue;
                        }

                        // 3. Numerical Metrics Filtering
                        const pVal = parseFloat(item.price.replace(/[^0-9.]/g, "")) || 0;
                        if (item.rating < minRating) continue;
                        if (item.reviewCount < minReviews) continue;
                        if (item.sales < minSales) continue;
                        if (minPrice > 0 && pVal < minPrice) continue;
                        if (maxPrice > 0 && pVal > maxPrice) continue;

                        // Candidate accepted!
                        seenAsins.add(item.asin);
                        keywordCandidates.push(item);
                    }

                    if (keywordCandidates.length >= Math.max(count * 3, 25)) {
                        break;
                    }

                    currentPage++;
                } else {
                    break;
                }
            }

            if (keywordCandidates.length > 0) {
                // PRIORITIZATION:
                // 1. Highest number of "bought in past month" (highest sales first)
                // 2. If sales are equal (or both 0), highest review count
                // 3. Highest rating
                keywordCandidates.sort((a, b) => {
                    if (b.sales !== a.sales) return b.sales - a.sales;
                    if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
                    return b.rating - a.rating;
                });

                const topSelected = keywordCandidates.slice(0, count);
                const allAsinsString = topSelected.map(d => d.asin).join(", ");
                const keywordAsinCombo = `"${keyword}, ${allAsinsString}"`;

                topSelected.forEach(p => {
                    const row = [
                        `"${keyword}"`,
                        p.asin,
                        `"${p.title.replace(/"/g, '""')}"`,
                        p.link,
                        p.rating,
                        p.reviewCount,
                        `"${p.salesString || (p.sales > 0 ? p.sales.toLocaleString() + '+ bought in past month' : 'N/A')}"`,
                        `"${p.price}"`
                    ];
                    globalRows.push(row.join(","));
                });

                comboRows.push(keywordAsinCombo);
                scrapeState.totalCollected += topSelected.length;

                allKeywordsResults.push({
                    keyword: keyword,
                    items: topSelected,
                    skippedCount: skippedCount
                });

                updateState({
                    results: allKeywordsResults,
                    totalCollected: scrapeState.totalCollected
                });
            }
        }

        const csvContent = buildCsvFromResults(allKeywordsResults);
        if (csvContent) {
            const filename = "amazon_products_data.csv";

            chrome.action.setBadgeText({ text: "DONE" });
            chrome.action.setBadgeBackgroundColor({ color: "#059669" });

            if (chrome.notifications) {
                chrome.notifications.create({
                    type: "basic",
                    iconUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
                    title: "Amazon ASIN Scraper Complete",
                    message: `Successfully collected ${scrapeState.totalCollected} accurate ASINs! You can now copy or download CSV.`
                });
            }

            updateState({
                isRunning: false,
                lastCsvContent: csvContent,
                lastCsvFilename: filename,
                status: `Success! Collected ${scrapeState.totalCollected} accurate ASINs.`
            });
        } else {
            chrome.action.setBadgeText({ text: "" });
            updateState({
                isRunning: false,
                status: scrapeState.isCancelled ? "Scraping cancelled by user." : "No products matched your accuracy and filter settings."
            });
        }

    } catch (err) {
        console.error("Background Scraper Error:", err);
        chrome.action.setBadgeText({ text: "ERR" });
        chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
        updateState({
            isRunning: false,
            error: err.message,
            status: "Error: " + err.message
        });
    } finally {
        if (targetTabId) {
            try { await chrome.tabs.remove(targetTabId); } catch(e){}
        }
    }
}

function buildCsvFromResults(results) {
    if (!results || !Array.isArray(results) || results.length === 0) return null;
    const globalRows = [];
    const comboRows = [];

    results.forEach(group => {
        if (!group.items || group.items.length === 0) return;
        const allAsinsString = group.items.map(d => d.asin).join(", ");
        const keywordAsinCombo = `"${group.keyword}, ${allAsinsString}"`;

        group.items.forEach(p => {
            const row = [
                `"${group.keyword}"`,
                p.asin,
                `"${(p.title || '').replace(/"/g, '""')}"`,
                p.link,
                p.rating,
                p.reviewCount,
                `"${p.salesString || (p.sales > 0 ? p.sales.toLocaleString() + '+ bought in past month' : 'N/A')}"`,
                `"${p.price}"`
            ];
            globalRows.push(row.join(","));
        });

        comboRows.push(keywordAsinCombo);
    });

    if (globalRows.length === 0) return null;

    globalRows.push(",,,,,,,");
    comboRows.forEach(combo => {
        globalRows.push(combo + ",,,,,,,");
    });

    const headers = ["Keyword + ASINs", "Individual ASIN", "Product Title", "Product Link", "Rating", "Customer Review Count", "Last Month Order/Sales", "Price"];
    return "\uFEFF" + headers.join(",") + "\n" + globalRows.join("\n");
}

let pendingFilename = "amazon_products_data.csv";

// Listen for download filename determination so Chrome never defaults to "download.csv"
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    if (item.byExtensionId === chrome.runtime.id) {
        suggest({
            filename: pendingFilename || "amazon_products_data.csv",
            conflictAction: "uniquify"
        });
    }
});

function downloadCsv(content, filename) {
    try {
        pendingFilename = filename || "amazon_products_data.csv";
        const bytes = new TextEncoder().encode(content);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        const base64 = btoa(binary);
        const dataUrl = 'data:text/csv;charset=utf-8;base64,' + base64;

        chrome.downloads.download({
            url: dataUrl,
            filename: pendingFilename,
            saveAs: false
        }, (downloadId) => {
            if (chrome.runtime.lastError) {
                console.error("Failed to trigger background download:", chrome.runtime.lastError.message);
            }
        });
    } catch (e) {
        console.error("Failed to trigger background download:", e);
    }
}

function waitForTabComplete(tabId, timeoutMs = 12000) {
    return new Promise(resolve => {
        let timeoutId = setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
        }, timeoutMs);

        const listener = (id, info) => {
            if (id === tabId && info.status === 'complete') {
                clearTimeout(timeoutId);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        };
        chrome.tabs.onUpdated.addListener(listener);
    });
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function checkRelevance(keyword, title, options = {}) {
    const {
        strictRelevance = true,
        strictGender = true,
        excludeAccessories = true,
        negativeKeywords = []
    } = options;

    if (!title || title === "N/A") return { valid: false, reason: "No title available" };

    const lowerTitle = title.toLowerCase();
    const lowerKw = keyword.toLowerCase().trim();

    // 1. Custom User Negative Keywords
    for (const neg of negativeKeywords) {
        const trimmed = neg.trim().toLowerCase();
        if (trimmed && lowerTitle.includes(trimmed) && !lowerKw.includes(trimmed)) {
            return { valid: false, reason: `Matches negative keyword: "${trimmed}"` };
        }
    }

    // 2. Accessory & Parts Auto-Filter
    if (excludeAccessories) {
        const accessoryPatterns = [
            { regex: /\b(shoe\s*laces?|boot\s*laces?|replacement\s*laces?|elastic\s*laces?|no[- ]tie\s*laces?|shoelaces?)\b/i, name: "lace" },
            { regex: /\b(shoe\s*insoles?|shoe\s*inserts?|orthotic\s*insoles?|orthotic\s*inserts?|arch\s*support\s*inserts?|footbeds?)\b/i, name: "insole" },
            { regex: /\binsoles?\b/i, name: "insole", condition: (t) => !/\b(with|removable|cushioned|memory[- ]foam)\s+\w*\s*insole/i.test(t) || /\b(for\s+shoes|in\s+shoes|replacement|pairs?\s+of)\b/i.test(t) },
            { regex: /\binserts?\b/i, name: "insert", condition: (t) => /\b(shoe\s*inserts?|arch\s*support|heel\s*inserts?|orthotic)\b/i.test(t) },
            { regex: /\b(socks?|athletic\s*socks?|compression\s*socks?|ankle\s*socks?)\b/i, name: "sock" },
            { regex: /\b(shoe\s*horn|crease\s*protector(s)?|crease\s*guard(s)?|shoe\s*trees?|shoe\s*stretcher|heel\s*cups?|heel\s*pads?)\b/i, name: "shoe accessories" },
            { regex: /\b(shoe\s*cleaner|shoe\s*polish|cleaning\s*kit|brush\s*kit|deodorizer)\b/i, name: "cleaner" },
            { regex: /\b(shoe\s*rack|shoe\s*bag|shoe\s*box|shoe\s*organizer|shoe\s*storage|shoe\s*dryer)\b/i, name: "shoe storage" },
            { regex: /\b(screen\s*protector(s)?|tempered\s*glass|camera\s*lens\s*protector(s)?)\b/i, name: "screen protector" },
            { regex: /\b(charging\s*cable|charger|power\s*adapter|usb[- ]c\s*cable|lightning\s*cable)\b/i, name: "charger" },
            { regex: /\b(carrying\s*strap|carrying\s*case|protective\s*sleeve)\b/i, name: "strap" },
            { regex: /\b(replacement\s*part(s)?|replacement\s*only|cover\s*only|case\s*only|bag\s*only|strap\s*only)\b/i, name: "general accessory" }
        ];

        for (const item of accessoryPatterns) {
            if (!lowerKw.includes(item.name) && item.regex.test(lowerTitle)) {
                if (!item.condition || item.condition(lowerTitle)) {
                    return { valid: false, reason: `Accessory/Part detected: ${item.name}` };
                }
            }
        }
    }

    // 3. Strict Gender Match
    if (strictGender) {
        const maleKwTokens = ["men", "mens", "men's", "man", "male", "boy", "boys", "gentlemen"];
        const femaleKwTokens = ["women", "womens", "women's", "woman", "female", "lady", "ladies", "girl", "girls"];

        const kwIsMale = maleKwTokens.some(t => new RegExp(`\\b${t}\\b`, "i").test(lowerKw));
        const kwIsFemale = femaleKwTokens.some(t => new RegExp(`\\b${t}\\b`, "i").test(lowerKw));

        const titleHasFemale = femaleKwTokens.some(t => new RegExp(`\\b${t}\\b`, "i").test(lowerTitle));
        const titleHasMale = maleKwTokens.some(t => new RegExp(`\\b${t}\\b`, "i").test(lowerTitle));

        const femalePrimary = /\bwomen(?:'s|s)?\s+(?:walking|running|tennis|hiking|casual|athletic)?\s*(?:shoes?|sneakers?|boots?|loafers?)\b/i.test(lowerTitle);
        const malePrimary = /\bmen(?:'s|s)?\s+(?:walking|running|tennis|hiking|casual|athletic)?\s*(?:shoes?|sneakers?|boots?|loafers?)\b/i.test(lowerTitle);

        if (kwIsMale && !kwIsFemale) {
            if (femalePrimary && !malePrimary) return { valid: false, reason: "Gender mismatch: Targeted at Women" };
            if (titleHasFemale && !titleHasMale) return { valid: false, reason: "Gender mismatch: Female only product" };
        } else if (kwIsFemale && !kwIsMale) {
            if (malePrimary && !femalePrimary) return { valid: false, reason: "Gender mismatch: Targeted at Men" };
            if (titleHasMale && !titleHasFemale) return { valid: false, reason: "Gender mismatch: Male only product" };
        }
    }

    // 4. Strict Keyword Relevance (Activity & Main Product Type)
    if (strictRelevance) {
        const STOP_WORDS = new Set(["for", "the", "in", "and", "with", "of", "to", "a", "an", "by", "on", "at", "from", "best", "top", "new", "all", "pair"]);
        const GENDER_WORDS = new Set(["men", "mens", "man", "male", "women", "womens", "woman", "female", "boy", "boys", "girl", "girls", "gentlemen"]);
        const ACCESSORY_WORDS = ["insole", "insoles", "insert", "inserts", "lace", "laces", "shoelace", "shoelaces", "horn", "cleaner", "polish", "sock", "socks", "tree", "rack", "bag", "box", "crease", "shield"];
        const hasAccessoryInKw = ACCESSORY_WORDS.some(w => lowerKw.includes(w));

        const rawTokens = lowerKw.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(t => t.length > 1 && !STOP_WORDS.has(t) && !GENDER_WORDS.has(t));

        for (const token of rawTokens) {
            let stem = token;
            if (token.endsWith("ing")) stem = token.slice(0, -3);
            else if (token.endsWith("ers")) stem = token.slice(0, -3);
            else if (token.endsWith("es")) stem = token.slice(0, -2);
            else if (token.endsWith("s")) stem = token.slice(0, -1);

            if (token === "shoes" || token === "shoe") {
                if (hasAccessoryInKw) continue;
                const shoeMatch = /\b(shoe|shoes|sneaker|sneakers|footwear|loafer|loafers|boot|boots|clog|clogs)\b/i.test(lowerTitle);
                if (!shoeMatch) return { valid: false, reason: "Missing product type: shoe/sneaker" };
                continue;
            }

            if (token === "walking") {
                const walkMatch = /\bwalk(ing|er|ers|s)?\b/i.test(lowerTitle);
                if (!walkMatch) return { valid: false, reason: "Missing required activity: walking" };
                continue;
            }

            if (token === "running") {
                const runMatch = /\brun(ning|ner|ners|s)?\b/i.test(lowerTitle);
                if (!runMatch) return { valid: false, reason: "Missing required activity: running" };
                continue;
            }

            if (token === "hiking") {
                const hikeMatch = /\bhik(ing|e|er|ers|es)?\b/i.test(lowerTitle);
                if (!hikeMatch) return { valid: false, reason: "Missing required activity: hiking" };
                continue;
            }

            if (token === "trekking") {
                const trekMatch = /\btrek(king|s)?\b/i.test(lowerTitle);
                if (!trekMatch) return { valid: false, reason: "Missing required activity: trekking" };
                continue;
            }

            const tokenRegex = new RegExp(`\\b${stem}`, "i");
            if (!tokenRegex.test(lowerTitle)) {
                return { valid: false, reason: `Keyword token missing: "${token}"` };
            }
        }
    }

    return { valid: true };
}