export function productCatalogPageReference(quoteId) {
    const path = `/lightning/n/Product_Catalog?c__transactionId=${encodeURIComponent(quoteId)}&c__objectApiName=Quote`;
    return {
        type: 'standard__webPage',
        attributes: {
            url: new URL(path, window.location.origin).href
        }
    };
}
