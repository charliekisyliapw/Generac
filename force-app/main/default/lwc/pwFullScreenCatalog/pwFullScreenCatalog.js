import { LightningElement, wire } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';

export default class PwFullScreenCatalog extends LightningElement {
    flowInputVariables;
    errorMessage;
    flowError;
    quoteId;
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

    @wire(CurrentPageReference)
    setPageReference(pageReference) {
        const quoteId = pageReference?.state?.c__transactionId;
        const objectApiName = pageReference?.state?.c__objectApiName;
        if (objectApiName !== 'Quote' || !quoteId || !/^0Q0[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(quoteId)) {
            this.quoteId = undefined;
            this.flowInputVariables = undefined;
            this.errorMessage = 'Open Product Catalog from a quote using Browse Catalogs 2.';
            return;
        }
        if (quoteId !== this.quoteId) {
            this.quoteId = quoteId;
            this.errorMessage = undefined;
            this.flowError = undefined;
            this.flowInputVariables = [
                { name: 'recordId', type: 'String', value: quoteId },
                { name: 'objectApiName', type: 'String', value: 'Quote' }
            ];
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