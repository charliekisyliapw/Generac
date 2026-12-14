import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { getDefaultCatalogId } from 'c/pwCatalogNavigation';
 
export default class PwBrowseCatalogAction extends NavigationMixin(LightningElement) {
    @api recordId;
    @api objectApiName;
    navigating = false;
 
    @api async invoke() {
        if (this.navigating) {
            return;
        }
        this.navigating = true;
        try {
            const catalogId = await getDefaultCatalogId();
            this[NavigationMixin.Navigate]({
                type: 'standard__navItemPage',
                attributes: {
                    apiName: 'Product_Catalog'
                },
                state: {
                    c__transactionId: this.recordId,
                    c__objectApiName: this.objectApiName,
                    c__defaultCatalogId: catalogId
                }
            });
        } catch (error) {
            this.dispatchEvent(new ShowToastEvent({
                title: 'Unable to open Product Catalog',
                message: error?.body?.message || error?.message || String(error),
                variant: 'error'
            }));
        } finally {
            this.navigating = false;
        }
    }
}