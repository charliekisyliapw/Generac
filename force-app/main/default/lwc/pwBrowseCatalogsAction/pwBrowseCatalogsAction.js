import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
 
export default class PwBrowseCatalogAction extends NavigationMixin(LightningElement) {
    @api recordId;
    @api objectApiName;
 
    @api invoke() {
        this[NavigationMixin.Navigate]({
            type: 'standard__navItemPage',
            attributes: {
                apiName: 'Product_Catalog'
            },
            state: {
                c__transactionId: this.recordId,
                c__objectApiName: this.objectApiName
            }
        });
    }
}