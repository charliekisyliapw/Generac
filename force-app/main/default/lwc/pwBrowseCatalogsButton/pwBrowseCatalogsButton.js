import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { productCatalogPageReference } from 'c/pwCatalogNavigation';

export default class PwBrowseCatalogsButton extends NavigationMixin(LightningElement) {
    @api recordId;
    errorMessage;

    get disabled() {
        return !this.recordId;
    }

    openCatalog() {
        this.errorMessage = undefined;
        try {
            this[NavigationMixin.Navigate](productCatalogPageReference(this.recordId));
        } catch (error) {
            this.errorMessage = `Unable to open Product Catalog: ${error?.body?.message || error?.message || String(error)}`;
        }
    }
}
