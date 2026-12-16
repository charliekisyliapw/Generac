import { LightningElement, api } from 'lwc';

export default class Select extends LightningElement {
    @api label;
    @api fieldLevelHelp;
    @api options;
    @api value;
}
