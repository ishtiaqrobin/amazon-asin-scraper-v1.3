chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "collect") {
        collectAsins(request.count || 50).then(asins => {
            sendResponse({ asins: asins });
        }).catch(err => {
            console.error(err);
            sendResponse({ error: err.message });
        });
        return true; 
    }
});

async function collectAsins(maxCount) {
    const products = [];
    const results = document.querySelectorAll('div[data-component-type="s-search-result"]');

    results.forEach(el => {
        const asin = el.getAttribute('data-asin');
        if (!asin) return;

        // Title
        const titleEl = el.querySelector('h2 a span, .a-size-medium, .a-size-base-plus');
        const title = titleEl ? titleEl.innerText.trim() : "N/A";

        // Price
        let price = "N/A";
        const priceOffscreen = el.querySelector('.a-price .a-offscreen');
        if (priceOffscreen) {
            price = priceOffscreen.innerText.trim();
        } else {
            const whole = el.querySelector('.a-price-whole')?.innerText || "";
            const fraction = el.querySelector('.a-price-fraction')?.innerText || "";
            if (whole) price = `${whole.trim()}.${fraction.trim() || '00'}`;
        }

        // Rating
        const ratingEl = el.querySelector('i[class*="a-icon-star"] span.a-icon-alt, span[aria-label*="out of 5 stars"]');
        const ratingText = ratingEl ? (ratingEl.innerText || ratingEl.getAttribute('aria-label')) : "0";
        const rating = parseFloat(ratingText.split(" ")[0]) || 0;

        // Reviews
        const reviewEl = el.querySelector('span[aria-label*="ratings"], .s-underline-text');
        const reviewText = reviewEl ? (reviewEl.getAttribute('aria-label') || reviewEl.innerText) : "0";
        let reviewCount = 0;
        let text = reviewText.toUpperCase().trim();
        if (text.includes('K')) reviewCount = parseFloat(text.replace(/[^0-9.]/g, "")) * 1000;
        else if (text.includes('M')) reviewCount = parseFloat(text.replace(/[^0-9.]/g, "")) * 1000000;
        else reviewCount = parseInt(text.replace(/,/g, "").replace(/[^0-9]/g, "")) || 0;

        // Sales
        const salesText = el.innerText.match(/(\d+[,.]?\d*[KkM]?)(\+)? (bought|ordered) in past month/i);
        let sales = 0;
        if (salesText) {
            let val = salesText[1].toUpperCase().replace(/,/g, "");
            if (val.includes('K')) sales = parseFloat(val.replace('K', '')) * 1000;
            else if (val.includes('M')) sales = parseFloat(val.replace('M', '')) * 1000000;
            else sales = parseInt(val) || 0;
        }

        products.push({
            asin: asin,
            title: title,
            price: price,
            rating: rating,
            reviewCount: reviewCount,
            sales: sales,
            link: `https://www.amazon.com/dp/${asin}`
        });
    });

    return products.slice(0, maxCount);
}
