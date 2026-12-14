import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { getDefaultCatalogId, productCatalogPageReference } from 'c/pwCatalogNavigation';

export default class PwBrowseCatalogsButton extends NavigationMixin(LightningElement) {
    @api recordId;
    errorMessage;
    navigating = false;

    get disabled() {
        return !this.recordId || this.navigating;
    }

    async openCatalog() {
        if (this.disabled) {
            return;
        }
        this.errorMessage = undefined;
        this.navigating = true;
        try {
            const catalogId = await getDefaultCatalogId();
            this[NavigationMixin.Navigate](productCatalogPageReference(this.recordId, catalogId));
        } catch (error) {
            this.errorMessage = `Unable to open Product Catalog: ${error?.body?.message || error?.message || String(error)}`;
        } finally {
            this.navigating = false;
        }
    }
}