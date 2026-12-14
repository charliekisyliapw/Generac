import { LightningElement, wire } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';

export default class PwFullScreenCatalog extends LightningElement {
    flowInputVariables;
    errorMessage;
    flowError;
    quoteId;
    defaultCatalogId;
    selectedView = 'standard';
    customInitialized = false;

    viewOptions = [
        { label: 'Standard', value: 'standard' },
        { label: 'Custom', value: 'custom' }
    ];

    get isCustom() {
        return this.selectedView === 'custom';
    }

    get isStandard() {
        return !this.isCustom;
    }

    get flowInstances() {
        return this.flowInputVariables
            ? [{ key: `${this.quoteId}:${this.defaultCatalogId || ''}`, inputs: this.flowInputVariables }]
            : [];
    }

    @wire(CurrentPageReference)
    setPageReference(pageReference) {
        const quoteId = pageReference?.state?.c__transactionId;
        const objectApiName = pageReference?.state?.c__objectApiName;
        const catalogId = pageReference?.state?.c__defaultCatalogId;
        if (objectApiName !== 'Quote' || !quoteId || !/^0Q0[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(quoteId)) {
            this.quoteId = undefined;
            this.defaultCatalogId = undefined;
            this.flowInputVariables = undefined;
            this.errorMessage = 'Open Product Catalog from a quote using Browse Catalogs 2.';
            return;
        }
        if (catalogId && !/^0ZS[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(catalogId)) {
            this.quoteId = undefined;
            this.defaultCatalogId = undefined;
            this.flowInputVariables = undefined;
            this.errorMessage = 'The default catalog ID is invalid.';
            return;
        }
        if (quoteId !== this.quoteId || catalogId !== this.defaultCatalogId) {
            this.quoteId = quoteId;
            this.defaultCatalogId = catalogId;
            this.errorMessage = undefined;
            this.flowError = undefined;
            this.flowInputVariables = [
                { name: 'recordId', type: 'String', value: quoteId },
                { name: 'objectApiName', type: 'String', value: 'Quote' }
            ];
            if (catalogId) {
                this.flowInputVariables = [
                    ...this.flowInputVariables,
                    { name: 'defaultCatalog', type: 'String', value: catalogId }
                ];
            }
        }
    }

    handleViewChange(event) {
        this.selectedView = event.detail.value;
        if (this.isCustom) {
            this.customInitialized = true;
        }
    }

    handleStatusChange(event) {
        if (event.detail.status === 'ERROR') {
            this.flowError = 'The Discover Products flow could not be started or completed. Contact your Salesforce administrator.';
        }
    }
}