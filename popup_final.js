document.addEventListener('DOMContentLoaded', () => {
    const collectBtn = document.getElementById('collectBtn');
    if (!collectBtn) return;

    collectBtn.onclick = async (event) => {
        event.preventDefault();
        
        const keyword = document.getElementById('keyword').value.trim();
        const count = parseInt(document.getElementById('count').value) || 10;
        
        // Filters
        const minRating = parseFloat(document.getElementById('minRating').value) || 0;
        const minReviews = parseInt(document.getElementById('minReviews').value) || 0;
        const minSales = parseInt(document.getElementById('minSales').value) || 0;
        const minPrice = parseFloat(document.getElementById('minPrice').value) || 0;
        const maxPrice = parseFloat(document.getElementById('maxPrice').value) || 0;

        const statusDiv = document.getElementById('status');
        const resultsDiv = document.getElementById('results');
        
        if (!keyword) {
            statusDiv.innerText = "Please enter a keyword.";
            return;
        }

        collectBtn.disabled = true;
        statusDiv.innerText = "Searching...";
        resultsDiv.innerText = "";

        try {
            let allFilteredData = [];
            let currentPage = 1;
            const seenAsins = new Set();

            const response = await chrome.runtime.sendMessage({
                action: "open_amazon",
                url: `https://www.amazon.com/s?k=${encodeURIComponent(keyword)}`
            });
            
            if (!response || !response.tabId) {
                throw new Error("Could not start background navigation.");
            }
            const targetTabId = response.tabId;

            while (allFilteredData.length < count && currentPage <= 15) {
                const pageUrl = `https://www.amazon.com/s?k=${encodeURIComponent(keyword)}&page=${currentPage}`;
                statusDiv.innerText = `Scanning page ${currentPage}... (Found: ${allFilteredData.length})`;
                
                await chrome.tabs.update(targetTabId, { url: pageUrl });
                
                await new Promise(r => {
                    const check = (id, info) => {
                        if (id === targetTabId && info.status === 'complete') {
                            chrome.tabs.onUpdated.removeListener(check);
                            r();
                        }
                    };
                    chrome.tabs.onUpdated.addListener(check);
                });

                await new Promise(r => setTimeout(r, 4000));

                const pageResults = await chrome.tabs.sendMessage(targetTabId, { action: "collect", count: 50 });

                if (pageResults && pageResults.asins) {
                    pageResults.asins.forEach(item => {
                        if (!seenAsins.has(item.asin) && allFilteredData.length < count) {
                            const pVal = parseFloat(item.price.replace(/[^0-9.]/g, "")) || 0;
                            
                            if (item.rating >= minRating && 
                                item.reviewCount >= minReviews && 
                                item.sales >= minSales && 
                                (minPrice === 0 || pVal >= minPrice) &&
                                (maxPrice === 0 || pVal <= maxPrice)) {
                                
                                seenAsins.add(item.asin);
                                allFilteredData.push(item);
                            }
                        }
                    });
                    if (allFilteredData.length >= count) break;
                    currentPage++;
                } else {
                    break;
                }
            }

            if (allFilteredData.length > 0) {
                const finalData = allFilteredData.slice(0, count);
                finalData.sort((a, b) => b.sales - a.sales || b.reviewCount - a.reviewCount);

                const allAsinsString = finalData.map(d => d.asin).join(", ");
                const keywordAsinCombo = `"${keyword}, ${allAsinsString}"`;

                const headers = ["Keyword + ASINs", "Individual ASIN", "Product Title", "Product Link", "Rating", "Customer Review Count", "Last Month Order/Sales", "Price"];
                const csvRows = [headers.join(",")];

                finalData.forEach(p => {
                    const row = [
                        keywordAsinCombo,
                        p.asin,
                        `"${p.title.replace(/"/g, '""')}"`,
                        p.link,
                        p.rating,
                        p.reviewCount,
                        p.sales,
                        `"${p.price}"`
                    ];
                    csvRows.push(row.join(","));
                });

                const csvContent = "\uFEFF" + csvRows.join("\n");
                const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = 'amazon_products_data.csv';
                link.click();

                resultsDiv.innerText = finalData.map(p => p.asin).join("\n");
                statusDiv.innerText = `Success! Collected ${finalData.length} items.`;
            } else {
                statusDiv.innerText = "No products match your filters.";
            }
        } catch (err) {
            statusDiv.innerText = "Error: " + err.message;
        } finally {
            collectBtn.disabled = false;
        }
    };
});
