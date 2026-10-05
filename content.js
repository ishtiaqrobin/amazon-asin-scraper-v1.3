chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "collect") {
        collectAsins(request.count || 100).then(asins => {
            sendResponse({ asins: asins });
        }).catch(err => {
            console.error("Scraping error:", err);
            sendResponse({ error: err.message });
        });
        return true; // Keep channel open for async response
    }
});

async function collectAsins(maxCount) {
    const products = [];
    
    // Select all search result items on Amazon search page
    const results = document.querySelectorAll('div[data-component-type="s-search-result"]');

    results.forEach(el => {
        const asin = el.getAttribute('data-asin');
        if (!asin || asin.trim() === '') return;

        // Check if item is a Sponsored Ad
        const isSponsored = Boolean(
            el.classList.contains('AdHolder') ||
            el.hasAttribute('data-ad-id') ||
            el.querySelector('.puis-label-popover-default, .s-sponsored-label-info-icon, .puis-sponsored-label-text, [data-component-type="sp-sponsored-result"]') ||
            el.querySelector('span[aria-label="Sponsored"]') ||
            Array.from(el.querySelectorAll('.puis-sponsored-label-text, .s-label-popover, .s-label-popover-hover, span.a-color-secondary, span.a-size-mini')).some(s => /^\s*sponsored\b/i.test(s.innerText.trim()))
        );

        // Product Title
        let title = "N/A";
        const titleEl = el.querySelector('h2 a span, [data-cy="title-recipe"] h2 span, [data-cy="title-recipe"] a span, h2 span, .a-size-medium.a-color-base.a-text-normal, .a-size-base-plus.a-color-base.a-text-normal');
        if (titleEl) {
            title = titleEl.innerText.trim();
        } else {
            const h2 = el.querySelector('h2');
            if (h2) title = h2.innerText.trim();
        }

        // Price
        let price = "N/A";
        const priceEl = el.querySelector('.a-price .a-offscreen');
        if (priceEl) {
            price = priceEl.innerText.trim();
        } else {
            const priceWhole = el.querySelector('.a-price-whole');
            const priceFraction = el.querySelector('.a-price-fraction');
            if (priceWhole) {
                const wholeText = priceWhole.innerText.trim().replace(/\n/g, "");
                price = `$${wholeText}.${priceFraction ? priceFraction.innerText.trim() : '00'}`;
            }
        }

        // Ratings (e.g. "4.5 out of 5 stars")
        const ratingEl = el.querySelector('i[class*="a-icon-star"] span.a-icon-alt, span[aria-label*="out of 5 stars"]');
        const ratingText = ratingEl ? (ratingEl.innerText || ratingEl.getAttribute('aria-label')) : "0";
        const rating = parseFloat(ratingText.split(" ")[0]) || 0;

        // Total reviews count
        let reviewCount = 0;
        const reviewEl = el.querySelector('a.a-link-normal .s-underline-text, .a-size-base.s-underline-text, [aria-label*="ratings"]');
        if (reviewEl) {
            let text = (reviewEl.getAttribute('aria-label') || reviewEl.innerText || "").toUpperCase().trim();
            if (text.includes('K')) {
                reviewCount = Math.round(parseFloat(text.replace(/[^0-9.]/g, "")) * 1000);
            } else if (text.includes('M')) {
                reviewCount = Math.round(parseFloat(text.replace(/[^0-9.]/g, "")) * 1000000);
            } else {
                reviewCount = parseInt(text.replace(/,/g, "").replace(/[^0-9]/g, "")) || 0;
            }
        }

        // Extract "{n}+ bought in past month" information
        const salesInfo = extractPastMonthSales(el);

        products.push({
            asin: asin,
            title: title,
            price: price,
            rating: rating,
            reviewCount: reviewCount,
            sales: salesInfo.pastMonthSales,
            salesString: salesInfo.salesString || (salesInfo.pastMonthSales > 0 ? `${salesInfo.pastMonthSales.toLocaleString()}+ bought in past month` : "N/A"),
            isSponsored: isSponsored,
            link: `https://www.amazon.com/dp/${asin}`
        });
    });

    return products.slice(0, maxCount);
}

/**
 * Robust extractor for "{n}+ bought in past month"
 * Handles "10K+ bought in past month", "50+ bought in past month", "100+ ordered in past month", etc.
 */
function extractPastMonthSales(el) {
    let pastMonthSales = 0;
    let salesString = "";

    const salesPattern = /(?:over\s*)?(\d+(?:[.,]\d+)?)\s*([kKmM])?\s*\+?\s*(?:bought|ordered)\s*(?:in\s*(?:the\s*)?past\s*month)?/i;

    // 1. Look through candidate spans/elements
    const candidateElements = el.querySelectorAll('span.a-size-base, span.a-color-secondary, div.a-row span');
    for (const elem of candidateElements) {
        if (elem.children.length > 2) continue;
        const text = (elem.innerText || "").trim();
        if (/(?:bought|ordered)\s*(?:in\s*(?:the\s*)?past\s*month)?/i.test(text)) {
            const m = text.match(salesPattern);
            if (m) {
                salesString = m[0].trim();
                let num = parseFloat(m[1].replace(/,/g, ""));
                let unit = (m[2] || "").toUpperCase();
                if (unit === 'K') pastMonthSales = Math.round(num * 1000);
                else if (unit === 'M') pastMonthSales = Math.round(num * 1000000);
                else pastMonthSales = Math.round(num);
                break;
            }
        }
    }

    // 2. Fallback to whole card innerText if not matched above
    if (!salesString) {
        const fullText = el.innerText || "";
        const m = fullText.match(salesPattern);
        if (m) {
            salesString = m[0].trim();
            let num = parseFloat(m[1].replace(/,/g, ""));
            let unit = (m[2] || "").toUpperCase();
            if (unit === 'K') pastMonthSales = Math.round(num * 1000);
            else if (unit === 'M') pastMonthSales = Math.round(num * 1000000);
            else pastMonthSales = Math.round(num);
        }
    }

    return { pastMonthSales, salesString };
}
