import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';

export async function getDefaultCatalogId() {
    const catalogs = await getCatalogs();
    const matches = catalogs.filter((catalog) => catalog.Name === 'Generac Base');
    if (matches.length !== 1) {
        throw new Error('Exactly one accessible Generac Base catalog is required.');
    }
    return matches[0].Id;
}

export function productCatalogPageReference(quoteId, catalogId) {
    const path = `/lightning/n/Product_Catalog?c__transactionId=${encodeURIComponent(quoteId)}&c__objectApiName=Quote&c__defaultCatalogId=${encodeURIComponent(catalogId)}`;
    return {
        type: 'standard__webPage',
        attributes: {
            url: new URL(path, window.location.origin).href
        }
    };
}