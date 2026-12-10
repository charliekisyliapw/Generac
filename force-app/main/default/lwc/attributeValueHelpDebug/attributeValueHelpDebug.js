import { LightningElement, api, wire } from 'lwc';
import { getFieldValue, getRecords } from 'lightning/uiRecordApi';
import PICKLIST_VALUE_FIELD from '@salesforce/schema/AttributePicklistValue.Value';
import HELP_TEXT_FIELD from '@salesforce/schema/AttributePicklistValue.Help_Text__c';

const PICKLIST_VALUE_FIELDS = [PICKLIST_VALUE_FIELD, HELP_TEXT_FIELD];
const SALESFORCE_ID_PATTERN = /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/;

function getProperty(object, name) {
    if (!object || typeof object !== 'object') {
        return undefined;
    }

    const key = Object.keys(object).find(
        (candidate) => candidate.toLowerCase() === name.toLowerCase(),
    );
    return key ? object[key] : undefined;
}

function getId(value) {
    if (typeof value === 'string') {
        return value;
    }

    return getProperty(value, 'id') ?? getProperty(value, 'value');
}

function collectSelectedAttributes(value, attributes, visited, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 12 || visited.has(value)) {
        return;
    }

    visited.add(value);

    if (Array.isArray(value)) {
        value.forEach((item) => collectSelectedAttributes(item, attributes, visited, depth + 1));
        return;
    }

    const picklistValueId = getId(getProperty(value, 'AttributePicklistValue'));
    if (picklistValueId && SALESFORCE_ID_PATTERN.test(picklistValueId)) {
        const attributeKey = getProperty(value, 'AttributeKey');
        const attributeName =
            getProperty(value, 'AttributeName') ??
            getProperty(value, 'AttributeDefinitionCode') ??
            attributeKey ??
            'Attribute';
        const attributeValue = getProperty(value, 'AttributeValue') ?? '';
        const key = `${attributeKey ?? attributeName}:${picklistValueId}`;

        if (!attributes.has(key)) {
            attributes.set(key, {
                key,
                attribute: String(attributeName),
                value: String(attributeValue),
                picklistValueId,
            });
        }
    }

    Object.values(value).forEach((item) =>
        collectSelectedAttributes(item, attributes, visited, depth + 1),
    );
}

export default class AttributeValueHelpDebug extends LightningElement {
    _salesTransactionItems;
    selectedAttributes = [];
    recordRequests;
    helpTextById = {};
    loadError;
    hasReceivedData = false;
    updateCount = 0;

    @api
    get salesTransactionItems() {
        return this._salesTransactionItems;
    }

    set salesTransactionItems(value) {
        this._salesTransactionItems = value;
        this.hasReceivedData = value !== undefined && value !== null;
        this.updateCount += 1;
        this.loadError = undefined;
        this.helpTextById = {};

        const parsedValue =
            typeof value === 'string'
                ? this.parseJson(value)
                : value;
        const attributes = new Map();
        collectSelectedAttributes(parsedValue, attributes, new WeakSet());
        this.selectedAttributes = [...attributes.values()];

        console.log('[AttributeValueHelpDebug] Data Manager update', {
            updateCount: this.updateCount,
            selectedAttributes: this.selectedAttributes.map(
                ({ attribute, value, picklistValueId }) => ({
                    attribute,
                    value,
                    picklistValueId,
                }),
            ),
        });

        const recordIds = [...new Set(this.selectedAttributes.map((item) => item.picklistValueId))];
        this.recordRequests = recordIds.length
            ? [{ recordIds, fields: PICKLIST_VALUE_FIELDS }]
            : undefined;
    }

    @wire(getRecords, { records: '$recordRequests' })
    wiredPicklistValues({ data, error }) {
        if (data) {
            const results = data.results ?? [];
            this.helpTextById = results.reduce((result, item) => {
                if (item.result) {
                    result[item.result.id] = {
                        helpText: getFieldValue(item.result, HELP_TEXT_FIELD),
                        value: getFieldValue(item.result, PICKLIST_VALUE_FIELD),
                    };
                }
                return result;
            }, {});
            console.log(
                '[AttributeValueHelpDebug] Picklist help text results',
                this.rows.map(({ attribute, value, helpText }) => ({
                    attribute,
                    value,
                    helpText,
                })),
            );
            this.loadError = results.some((item) => item.error)
                ? 'Some selected value help records could not be read. Check field and record access.'
                : undefined;
        } else if (error) {
            this.helpTextById = {};
            this.loadError =
                'Could not read picklist value help text. Check access to AttributePicklistValue.Help_Text__c.';
        }
    }

    parseJson(value) {
        try {
            return JSON.parse(value);
        } catch {
            this.loadError = 'Data Manager supplied a string that is not valid JSON.';
            return undefined;
        }
    }

    get rows() {
        return this.selectedAttributes.map((attribute) => ({
            ...attribute,
            value:
                this.helpTextById[attribute.picklistValueId]?.value ??
                attribute.value,
            helpText: this.helpTextById[attribute.picklistValueId]?.helpText,
        }));
    }

    get hasRows() {
        return this.rows.length > 0;
    }
}