// Amazon ASIN Scraper v1.3 Pro - Popup Controller
// Matching Amz Tube Pro v6.7 & ASIN Keyword Collector Design Tokens

// Safe storage wrapper for Chrome Extension runtime & standalone preview
const scraperStorage = {
    get: (keys, callback) => {
        if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
            chrome.storage.local.get(keys, callback);
        } else {
            const result = {};
            const keyList = Array.isArray(keys) ? keys : [keys];
            keyList.forEach(k => {
                try {
                    const val = localStorage.getItem('scraper_' + k);
                    result[k] = val ? JSON.parse(val) : undefined;
                } catch (e) {
                    result[k] = localStorage.getItem('scraper_' + k);
                }
            });
            callback(result);
        }
    },
    set: (items, callback) => {
        if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
            chrome.storage.local.set(items, callback);
        } else {
            Object.entries(items).forEach(([k, v]) => {
                try {
                    localStorage.setItem('scraper_' + k, JSON.stringify(v));
                } catch (e) {
                    localStorage.setItem('scraper_' + k, v);
                }
            });
            if (callback) callback();
        }
    }
};

let currentScrapeState = null;

document.addEventListener('DOMContentLoaded', () => {
    // Initialize Theme (Dark & Light Mode)
    initTheme();

    const collectBtn = document.getElementById('collectBtn');
    const stopBtn = document.getElementById('stopBtn');
    const resultsActions = document.getElementById('resultsActions');
    const copyAsinsBtn = document.getElementById('copyAsinsBtn');
    const downloadCsvBtn = document.getElementById('downloadCsvBtn');
    const clearAllBtn = document.getElementById('clearAllBtn');
    const statusDiv = document.getElementById('status');
    const resultsDiv = document.getElementById('results');
    const openTabBtn = document.getElementById('openTabBtn');

    // Keywords Toolbar Elements
    const keywordInput = document.getElementById('keyword');
    const kwCountBadge = document.getElementById('kwCountBadge');
    const copyKwBtn = document.getElementById('copyKwBtn');
    const pasteKwBtn = document.getElementById('pasteKwBtn');
    const clearKwBtn = document.getElementById('clearKwBtn');

    if (!collectBtn) return;

    let pollInterval = null;

    // Check if opened as a dedicated browser tab (mode=tab or wide window)
    function checkTabMode() {
        if (window.location.search.includes('mode=tab') || window.innerWidth > 500) {
            document.documentElement.classList.add('has-tab-mode');
            document.body.classList.add('tab-mode');
            if (openTabBtn) openTabBtn.style.display = 'none';
        } else {
            document.documentElement.classList.remove('has-tab-mode');
            document.body.classList.remove('tab-mode');
            if (openTabBtn) openTabBtn.style.display = 'flex';
        }
    }
    checkTabMode();
    window.addEventListener('resize', checkTabMode);

    if (openTabBtn) {
        openTabBtn.onclick = () => {
            if (typeof chrome !== 'undefined' && chrome?.tabs?.create) {
                chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?mode=tab') });
            } else {
                window.open('popup.html?mode=tab', '_blank');
            }
        };
    }

    // Clean up interval when popup closes
    window.addEventListener('beforeunload', () => {
        if (pollInterval) {
            clearInterval(pollInterval);
            pollInterval = null;
        }
    });

    // Load saved settings
    const settingsKeys = [
        'keyword', 'count', 'minRating', 'minReviews', 'minSales', 'minPrice', 'maxPrice',
        'strictRelevance', 'strictGender', 'excludeAccessories', 'excludeSponsored', 'negativeKeywords'
    ];

    scraperStorage.get(settingsKeys, (saved) => {
        if (!saved) return;
        applySavedSettings(saved);
    });

    function applySavedSettings(saved) {
        if (saved.keyword !== undefined) document.getElementById('keyword').value = saved.keyword;
        if (saved.count !== undefined) document.getElementById('count').value = saved.count;
        if (saved.minRating !== undefined) document.getElementById('minRating').value = saved.minRating;
        if (saved.minReviews !== undefined) document.getElementById('minReviews').value = saved.minReviews;
        if (saved.minSales !== undefined) document.getElementById('minSales').value = saved.minSales;
        if (saved.minPrice !== undefined) document.getElementById('minPrice').value = saved.minPrice;
        if (saved.maxPrice !== undefined) document.getElementById('maxPrice').value = saved.maxPrice;
        if (saved.strictRelevance !== undefined) document.getElementById('strictRelevance').checked = saved.strictRelevance;
        if (saved.strictGender !== undefined) document.getElementById('strictGender').checked = saved.strictGender;
        if (saved.excludeAccessories !== undefined) document.getElementById('excludeAccessories').checked = saved.excludeAccessories;
        if (saved.excludeSponsored !== undefined) document.getElementById('excludeSponsored').checked = saved.excludeSponsored;
        if (saved.negativeKeywords !== undefined) document.getElementById('negativeKeywords').value = saved.negativeKeywords;
        updateKeywordCount();
    }

    function saveCurrentSettings() {
        const toSave = {
            keyword: document.getElementById('keyword').value,
            count: parseInt(document.getElementById('count').value) || 5,
            minRating: parseFloat(document.getElementById('minRating').value) || 0,
            minReviews: parseInt(document.getElementById('minReviews').value) || 0,
            minSales: parseInt(document.getElementById('minSales').value) || 0,
            minPrice: parseFloat(document.getElementById('minPrice').value) || 0,
            maxPrice: parseFloat(document.getElementById('maxPrice').value) || 0,
            strictRelevance: document.getElementById('strictRelevance').checked,
            strictGender: document.getElementById('strictGender').checked,
            excludeAccessories: document.getElementById('excludeAccessories').checked,
            excludeSponsored: document.getElementById('excludeSponsored').checked,
            negativeKeywords: document.getElementById('negativeKeywords').value.trim()
        };
        scraperStorage.set(toSave);
    }

    // Check background state on load, handling lastError safely
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ action: "GET_SCRAPE_STATE" }, (response) => {
            if (chrome.runtime.lastError) {
                // Fallback to storage
                scraperStorage.get(['scrapeState'], (res) => {
                    if (res && res.scrapeState) handleStateUpdate(res.scrapeState);
                });
                return;
            }
            if (response && response.state) {
                handleStateUpdate(response.state);
            }
        });

        // Listen for live state updates from background
        chrome.runtime.onMessage.addListener((msg) => {
            if (msg.action === "STATE_UPDATED" && msg.state) {
                handleStateUpdate(msg.state);
            }
        });
    }

    function handleStateUpdate(state) {
        currentScrapeState = state;
        if (!state) return;

        if (state.isRunning) {
            collectBtn.disabled = true;
            stopBtn.style.display = "inline-flex";
            if (resultsActions) resultsActions.style.display = "none";
            statusDiv.innerHTML = `<span class="pulse-dot"></span><span>${escapeHtml(state.status)}</span>`;

            if (!pollInterval) {
                pollInterval = setInterval(fetchState, 1000);
            }
        } else {
            collectBtn.disabled = false;
            stopBtn.style.display = "none";
            if (pollInterval) {
                clearInterval(pollInterval);
                pollInterval = null;
            }

            statusDiv.innerHTML = `<span class="pulse-dot"></span><span>${escapeHtml(state.status || "Ready to scan...")}</span>`;

            // Show results actions (Copy & Download) if results or CSV exist
            const hasResults = (Array.isArray(state.results) && state.results.length > 0) || state.lastCsvContent;
            if (resultsActions) {
                resultsActions.style.display = hasResults ? "flex" : "none";
            }
        }

        // Render results preview if available
        if (Array.isArray(state.results) && state.results.length > 0) {
            resultsDiv.style.display = "block";
            resultsDiv.innerHTML = state.results.map((group, gIdx) => `
                <div style="margin-bottom: 10px;">
                    <div class="result-keyword-header">
                        <span class="result-keyword-title">${escapeHtml(group.keyword)}</span>
                        <div style="display: flex; align-items: center; gap: 5px;">
                            <span style="font-size: 10px; color: var(--muted-foreground);">${group.items.length} ASINs</span>
                            <button type="button" class="copy-keyword-btn" data-group-index="${gIdx}" title="Copy '${escapeHtml(group.keyword)}' ASINs">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                                </svg>
                            </button>
                            <button type="button" class="remove-keyword-btn" data-keyword="${escapeHtml(group.keyword)}" title="Remove keyword '${escapeHtml(group.keyword)}' and its ASINs">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <polyline points="3 6 5 6 21 6"></polyline>
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                    ${group.items.map(it => {
                        const productUrl = (it.link && it.link.startsWith('http')) 
                            ? it.link 
                            : (it.link && it.link.startsWith('/') 
                                ? ('https://www.amazon.com' + it.link) 
                                : ('https://www.amazon.com/dp/' + (it.asin || '')));
                        return `
                        <div class="result-item">
                            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 3px;">
                                <div style="display: flex; align-items: center; gap: 6px; overflow: hidden;">
                                    <a href="${productUrl}" class="result-product-link asin-badge-link" target="_blank" title="Open ASIN ${escapeHtml(it.asin)} on Amazon">
                                        <span class="asin-badge">${escapeHtml(it.asin)}</span>
                                    </a>
                                    <span class="sales-badge">🔥 ${escapeHtml(it.salesString || (it.sales > 0 ? it.sales.toLocaleString() + '+ bought' : '0 sales'))}</span>
                                </div>
                                <div style="display: flex; align-items: center; gap: 4px; flex-shrink: 0;">
                                    <a href="${productUrl}" class="result-product-link product-view-btn" target="_blank" title="View product on Amazon">
                                        <span>View</span>
                                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                                            <polyline points="15 3 21 3 21 9"></polyline>
                                            <line x1="10" y1="14" x2="21" y2="3"></line>
                                        </svg>
                                    </a>
                                    <button type="button" class="remove-asin-btn" data-asin="${escapeHtml(it.asin)}" data-keyword="${escapeHtml(group.keyword)}" title="Remove ASIN ${escapeHtml(it.asin)}">
                                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                            <line x1="18" y1="6" x2="6" y2="18"></line>
                                            <line x1="6" y1="6" x2="18" y2="18"></line>
                                        </svg>
                                    </button>
                                </div>
                            </div>
                            <div style="margin-bottom: 3px; line-height: 1.35;">
                                <a href="${productUrl}" class="result-product-link result-title-link" target="_blank" title="${escapeHtml(it.title || '')}">
                                    ${escapeHtml(it.title && it.title.length > 70 ? it.title.substring(0, 70) + '...' : (it.title || 'View Amazon Product'))}
                                </a>
                            </div>
                            <div style="font-size: 10.5px; color: var(--muted-foreground);">
                                ⭐ ${it.rating} &nbsp;|&nbsp; 💬 ${it.reviewCount.toLocaleString()} &nbsp;|&nbsp; 💲${it.price}
                            </div>
                        </div>
                    `;
                    }).join('')}
                </div>
            `).join('');

            // Attach copy listeners for individual keyword groups
            resultsDiv.querySelectorAll('.copy-keyword-btn').forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    const idx = parseInt(btn.getAttribute('data-group-index'));
                    const grp = state.results[idx];
                    if (grp) {
                        const asins = grp.items.map(it => it.asin).join(', ');
                        const text = asins ? `${grp.keyword}, ${asins}` : `${grp.keyword}`;
                        copyTextToClipboard(text, `Copied "${grp.keyword}" ASINs!`);
                    }
                };
            });
        } else {
            resultsDiv.style.display = "none";
            resultsDiv.innerHTML = "";
        }
    }

    function fetchState() {
        if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ action: "GET_SCRAPE_STATE" }, (response) => {
                if (chrome.runtime.lastError) return;
                if (response && response.state) {
                    handleStateUpdate(response.state);
                }
            });
        }
    }

    // Start Collecting Button Click
    collectBtn.onclick = (e) => {
        e.preventDefault();

        const keywordText = document.getElementById('keyword').value.trim();
        const keywords = keywordText.split(/[\n,]+/).map(k => k.trim()).filter(k => k);
        const count = parseInt(document.getElementById('count').value) || 5;

        if (keywords.length === 0) {
            statusDiv.innerHTML = `<span style="color: var(--destructive);">Please enter at least one keyword.</span>`;
            return;
        }

        saveCurrentSettings();

        const config = {
            keywords: keywords,
            count: count,
            minRating: parseFloat(document.getElementById('minRating').value) || 0,
            minReviews: parseInt(document.getElementById('minReviews').value) || 0,
            minSales: parseInt(document.getElementById('minSales').value) || 0,
            minPrice: parseFloat(document.getElementById('minPrice').value) || 0,
            maxPrice: parseFloat(document.getElementById('maxPrice').value) || 0,
            strictRelevance: document.getElementById('strictRelevance').checked,
            strictGender: document.getElementById('strictGender').checked,
            excludeAccessories: document.getElementById('excludeAccessories').checked,
            excludeSponsored: document.getElementById('excludeSponsored').checked,
            negativeKeywords: (document.getElementById('negativeKeywords').value.trim()).split(/[\n,]+/).map(w => w.trim()).filter(w => w)
        };

        collectBtn.disabled = true;
        stopBtn.style.display = "inline-flex";
        if (resultsActions) resultsActions.style.display = "none";
        statusDiv.innerHTML = `<span class="pulse-dot"></span><span>Starting background scrape...</span>`;
        resultsDiv.style.display = "none";
        resultsDiv.innerHTML = "";

        if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ action: "START_SCRAPE", config: config }, (res) => {
                if (chrome.runtime.lastError) {
                    statusDiv.innerHTML = `<span style="color: var(--destructive);">Error: ${escapeHtml(chrome.runtime.lastError.message)}</span>`;
                    collectBtn.disabled = false;
                    stopBtn.style.display = "none";
                    return;
                }
                if (res && res.error) {
                    statusDiv.innerHTML = `<span style="color: var(--destructive);">Error: ${escapeHtml(res.error)}</span>`;
                    collectBtn.disabled = false;
                    stopBtn.style.display = "none";
                    return;
                }
                if (!pollInterval) {
                    pollInterval = setInterval(fetchState, 1000);
                }
            });
        }
    };

    // Stop Button Click
    stopBtn.onclick = () => {
        if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ action: "STOP_SCRAPE" }, () => {
                if (chrome.runtime.lastError) return;
                statusDiv.innerHTML = `<span class="pulse-dot"></span><span>Stopping scraper...</span>`;
            });
        }
    };

    // Copy All Keywords & ASINs Button Click
    if (copyAsinsBtn) {
        copyAsinsBtn.onclick = () => {
            if (!currentScrapeState || !Array.isArray(currentScrapeState.results) || currentScrapeState.results.length === 0) {
                showToast("No ASINs to copy!");
                return;
            }

            // Comma separated format:
            // doorbell, B0FHJ7TKZM, B0FN7GC1TJ, B0FJJ66YZ1
            const lines = currentScrapeState.results.map(group => {
                const asins = group.items.map(it => it.asin).join(', ');
                return asins ? `${group.keyword}, ${asins}` : `${group.keyword}`;
            }).filter(Boolean);

            const textToCopy = lines.join('\n');
            copyTextToClipboard(textToCopy, "Keywords & ASINs copied to clipboard!");
        };
    }

    // Download CSV Button Click
    if (downloadCsvBtn) {
        downloadCsvBtn.onclick = () => {
            if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
                chrome.runtime.sendMessage({ action: "DOWNLOAD_LAST_CSV" }, () => {
                    if (chrome.runtime.lastError) return;
                });
            }
        };
    }

    // Clear All Button Click (2-stage inline confirm to avoid popup dismissal)
    if (clearAllBtn) {
        let confirmClearTimer = null;
        clearAllBtn.onclick = () => {
            if (!currentScrapeState || !Array.isArray(currentScrapeState.results) || currentScrapeState.results.length === 0) {
                showToast("No ASINs to clear!");
                return;
            }
            if (clearAllBtn.dataset.confirming === "true") {
                clearAllBtn.dataset.confirming = "false";
                clearAllBtn.innerHTML = `
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                    <span>Clear All</span>`;
                if (confirmClearTimer) clearTimeout(confirmClearTimer);

                if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
                    chrome.runtime.sendMessage({ action: "CLEAR_ALL_RESULTS" });
                }
                currentScrapeState.results = [];
                currentScrapeState.totalCollected = 0;
                currentScrapeState.lastCsvContent = null;
                currentScrapeState.status = "All results cleared.";
                handleStateUpdate(currentScrapeState);
                showToast("All collected ASINs removed!");
            } else {
                clearAllBtn.dataset.confirming = "true";
                clearAllBtn.innerHTML = `
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                    <span>Sure?</span>`;
                if (confirmClearTimer) clearTimeout(confirmClearTimer);
                confirmClearTimer = setTimeout(() => {
                    clearAllBtn.dataset.confirming = "false";
                    clearAllBtn.innerHTML = `
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                        <span>Clear All</span>`;
                }, 3000);
            }
        };
    }

    // Intercept clicks on product links, remove ASIN buttons, and remove keyword buttons inside results
    if (resultsDiv) {
        resultsDiv.addEventListener('click', (e) => {
            // 1. Remove individual ASIN
            const removeAsinBtn = e.target.closest('.remove-asin-btn');
            if (removeAsinBtn) {
                e.preventDefault();
                e.stopPropagation();
                const asin = removeAsinBtn.getAttribute('data-asin');
                const keyword = removeAsinBtn.getAttribute('data-keyword');
                if (asin) {
                    deleteAsin(asin, keyword);
                }
                return;
            }

            // 2. Remove keyword group
            const removeKeywordBtn = e.target.closest('.remove-keyword-btn');
            if (removeKeywordBtn) {
                e.preventDefault();
                e.stopPropagation();
                const keyword = removeKeywordBtn.getAttribute('data-keyword');
                if (keyword) {
                    deleteKeywordGroup(keyword);
                }
                return;
            }

            // 3. Product link clicked -> open directly in a new tab
            const link = e.target.closest('.result-product-link');
            if (link) {
                e.preventDefault();
                e.stopPropagation();
                const url = link.getAttribute('href');
                if (url && url !== '#' && !url.startsWith('javascript:')) {
                    if (typeof chrome !== 'undefined' && chrome?.tabs?.create) {
                        chrome.tabs.create({ url: url });
                    } else {
                        window.open(url, '_blank');
                    }
                }
            }
        });
    }

    function deleteAsin(asin, keyword) {
        if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ action: "DELETE_ASIN", asin, keyword }, () => {
                if (chrome.runtime.lastError) return;
            });
        }

        if (currentScrapeState && Array.isArray(currentScrapeState.results)) {
            currentScrapeState.results.forEach(grp => {
                if (!keyword || grp.keyword === keyword) {
                    grp.items = grp.items.filter(it => it.asin !== asin);
                }
            });
            currentScrapeState.results = currentScrapeState.results.filter(grp => grp.items && grp.items.length > 0);
            let total = 0;
            currentScrapeState.results.forEach(grp => { total += grp.items.length; });
            currentScrapeState.totalCollected = total;
            if (total === 0) {
                currentScrapeState.lastCsvContent = null;
                currentScrapeState.status = "All ASINs removed.";
            } else {
                currentScrapeState.status = `Removed ${asin} (${total} remaining).`;
            }
            handleStateUpdate(currentScrapeState);
            showToast(`Removed ASIN: ${asin}`);
        }
    }

    function deleteKeywordGroup(keyword) {
        if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ action: "DELETE_KEYWORD_GROUP", keyword }, () => {
                if (chrome.runtime.lastError) return;
            });
        }

        if (currentScrapeState && Array.isArray(currentScrapeState.results)) {
            currentScrapeState.results = currentScrapeState.results.filter(grp => grp.keyword !== keyword);
            let total = 0;
            currentScrapeState.results.forEach(grp => { total += grp.items.length; });
            currentScrapeState.totalCollected = total;
            if (total === 0) {
                currentScrapeState.lastCsvContent = null;
                currentScrapeState.status = "All ASINs removed.";
            } else {
                currentScrapeState.status = `Removed keyword "${keyword}" (${total} remaining).`;
            }
            handleStateUpdate(currentScrapeState);
            showToast(`Removed keyword "${keyword}"`);
        }
    }

    // Keyword Input Real-time Counter and Change Listener
    if (keywordInput) {
        keywordInput.addEventListener('input', () => {
            updateKeywordCount();
            saveCurrentSettings();
        });
        keywordInput.addEventListener('change', () => {
            updateKeywordCount();
            saveCurrentSettings();
        });
    }

    // Copy Keywords Button
    if (copyKwBtn) {
        copyKwBtn.onclick = () => {
            const text = keywordInput ? keywordInput.value.trim() : '';
            if (!text) {
                showToast("No keywords to copy!");
                return;
            }
            const count = getParsedKeywords(text).length;
            copyTextToClipboard(text, `Copied ${count} ${count === 1 ? 'keyword' : 'keywords'}!`);
        };
    }

    // Paste Keywords Button
    if (pasteKwBtn) {
        pasteKwBtn.onclick = async () => {
            try {
                if (navigator.clipboard && navigator.clipboard.readText) {
                    const clipText = await navigator.clipboard.readText();
                    if (clipText && clipText.trim()) {
                        applyPastedKeywords(clipText);
                        return;
                    } else if (clipText !== undefined && clipText.trim() === '') {
                        showToast("Clipboard is empty!");
                        return;
                    }
                }
            } catch (e) {
                console.warn("Clipboard read error:", e);
            }

            // Fallback for paste if clipboard.readText was blocked
            if (keywordInput) {
                keywordInput.focus();
                try {
                    if (document.execCommand('paste')) {
                        updateKeywordCount();
                        saveCurrentSettings();
                        showToast("Keywords pasted!");
                        return;
                    }
                } catch (err) {}
                showToast("Please press Ctrl+V to paste");
            }
        };
    }

    function applyPastedKeywords(clipText) {
        if (!keywordInput) return;
        const cleanText = clipText.trim();
        if (!cleanText) {
            showToast("Clipboard is empty!");
            return;
        }
        if (keywordInput.value.trim()) {
            keywordInput.value = keywordInput.value.trim() + '\n' + cleanText;
        } else {
            keywordInput.value = cleanText;
        }
        updateKeywordCount();
        saveCurrentSettings();
        const count = getParsedKeywords(keywordInput.value).length;
        showToast(`Pasted! Total: ${count} ${count === 1 ? 'keyword' : 'keywords'}`);
    }

    // Clear Keywords Button
    if (clearKwBtn) {
        clearKwBtn.onclick = () => {
            if (!keywordInput || !keywordInput.value.trim()) {
                showToast("Keywords field is already empty!");
                return;
            }
            keywordInput.value = '';
            updateKeywordCount();
            saveCurrentSettings();
            showToast("Keywords cleared!");
            keywordInput.focus();
        };
    }

    function getParsedKeywords(text) {
        if (!text) return [];
        return text.split(/[\n,]+/).map(k => k.trim()).filter(Boolean);
    }

    function updateKeywordCount() {
        if (!keywordInput || !kwCountBadge) return;
        const list = getParsedKeywords(keywordInput.value);
        const count = list.length;
        kwCountBadge.textContent = `${count} ${count === 1 ? 'Keyword' : 'Keywords'}`;
        if (count > 0) {
            kwCountBadge.classList.add('has-keywords');
        } else {
            kwCountBadge.classList.remove('has-keywords');
        }
    }

    // Initialize count on load
    updateKeywordCount();
});

function copyTextToClipboard(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showToast(successMsg);
        }).catch(() => {
            fallbackCopy(text, successMsg);
        });
    } else {
        fallbackCopy(text, successMsg);
    }
}

function fallbackCopy(text, successMsg) {
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(successMsg);
    } catch (e) {
        showToast("Copy failed");
    }
}

function showToast(message) {
    const toast = document.getElementById('toast');
    const toastText = document.getElementById('toast-text');
    if (toastText) {
        toastText.innerText = message;
    } else if (toast) {
        toast.innerText = message;
    }
    if (!toast) return;

    toast.classList.add('show');
    if (window._toastTimer) clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, 2200);
}

//? ==================== THEME MANAGEMENT ====================
function initTheme() {
    const toggleBtn = document.getElementById('theme-toggle-btn');
    const sunIcon = document.getElementById('theme-sun-icon');
    const moonIcon = document.getElementById('theme-moon-icon');

    function applyTheme(theme) {
        const isLight = theme === 'light';
        if (isLight) {
            document.documentElement.classList.remove('dark');
            document.documentElement.classList.add('light');
            document.body.classList.remove('dark');
            document.body.classList.add('light');
            if (sunIcon) sunIcon.classList.add('hidden');
            if (moonIcon) moonIcon.classList.remove('hidden');
        } else {
            document.documentElement.classList.remove('light');
            document.documentElement.classList.add('dark');
            document.body.classList.remove('light');
            document.body.classList.add('dark');
            if (sunIcon) sunIcon.classList.remove('hidden');
            if (moonIcon) moonIcon.classList.add('hidden');
        }
    }

    // Load saved theme or default to dark (software's signature theme)
    scraperStorage.get(['theme'], (result) => {
        const savedTheme = result?.theme || 'dark';
        applyTheme(savedTheme);
    });

    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            const isCurrentlyDark = document.body.classList.contains('dark') || !document.body.classList.contains('light');
            const newTheme = isCurrentlyDark ? 'light' : 'dark';
            applyTheme(newTheme);
            scraperStorage.set({ theme: newTheme });
        });
    }
}

function escapeHtml(str) {
    if (!str) return "";
    return String(str).replace(/&/g, '&amp;')
                      .replace(/</g, '&lt;')
                      .replace(/>/g, '&gt;')
                      .replace(/"/g, '&quot;');
}
