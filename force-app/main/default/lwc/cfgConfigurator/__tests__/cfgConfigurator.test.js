import { createElement } from 'lwc';
import { MessageContext, publish } from 'lightning/messageService';
import CfgConfigurator from 'c/cfgConfigurator';

jest.mock('@salesforce/apex/CfgRuntimeController.getLayoutForProduct', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CfgLayoutService.getLayoutTree', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CfgRuntimeController.getLinkedProductSetup', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/messageChannel/lightning__productConfigurator_notification', () => ({ default: {} }), { virtual: true });
jest.mock('c/cfgLinkedModal', () => ({ default: {} }), { virtual: true });
jest.mock('c/cfgLayoutRenderer', () => {
    const { LightningElement, registerComponent, registerDecorators, registerTemplate } = require('lwc');
    class Renderer extends LightningElement {}
    registerDecorators(Renderer, { publicProps: { layout: { config: 0 }, model: { config: 0 }, mode: { config: 0 }, disabled: { config: 0 } } });
    return { __esModule: true, default: registerComponent(Renderer, { tmpl: registerTemplate(() => []) }) };
}, { virtual: true });
jest.mock('c/cfgModel', () => ({
    buildLayoutTree: (value) => value,
    buildRuntimeModel: ({ attributeCategories, salesTransactionItems, transactionLineId }) => {
        const attributes = {};
        (attributeCategories || []).forEach((category) => category.attributes.forEach((attribute) => {
            const current = salesTransactionItems?.find((item) => item.id === transactionLineId)
                ?.SalesTransactionItemAttribute?.find((item) => item.AttributeKey === attribute.id);
            attributes[attribute.id] = {
                ...attribute,
                value: current?.AttributeValue,
                picklistValueId: current?.AttributePicklistValue
            };
        }));
        return { attributes, messages: [], isValid: true };
    },
    applyPendingValues: (value) => value,
    defaultLayoutFor: () => ({ settings: {} }),
    clone: (value) => value,
    ref: (value) => value,
    unref: (value) => value,
    CfgMemo: class {}
}), { virtual: true });

const flush = () => Array.from({ length: 10 }).reduce((promise) => promise.then(() => {}), Promise.resolve());
const label = '120/240 V, three-phase';
const voltage = () => ({
    id: 'voltage',
    developerName: 'GN_D2_2_VOLTAGE',
    values: [{ id: 'picklist-3ph', label, value: '120/240_3PH' }]
});

class ConfiguratorWithoutIsConnected extends CfgConfigurator {
    get isConnected() {
        return undefined;
    }
}

describe('PQR attribute defaults', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        publish.mockReset();
    });
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.useRealTimers();
    });
    const assignments = () => ({ rootId: 'ref_1', defaults: [{
        attributeId: 'voltage', label: 'Voltage', picklistValueId: 'picklist-3ph', value: '120/240_3PH'
    }] });
    const mount = async (root = 'ref_1', responses = JSON.stringify(assignments()), component = CfgConfigurator) => {
        const element = createElement('c-cfg-configurator', { is: component });
        element.transactionId = 'quote';
        element.transactionLineId = root;
        element.currentTransactionLineId = root;
        element.guidedSellingResponses = responses;
        document.body.appendChild(element);
        MessageContext.emit({});
        await flush();
        return element;
    };
    const initialise = async (element, attribute = voltage()) => {
        element.attributeCategories = [{ attributes: [attribute] }];
        element.salesTransactionItems = [{ id: 'ref_1', SalesTransactionItemAttribute: [{
            AttributeKey: 'voltage', AttributeValue: '120/240_1PH', AttributePicklistValue: 'picklist-1ph'
        }] }];
        await flush();
    };
    it('waits for the exact root and applies the mapped picklist ID once through AttributeField', async () => {
        const element = await mount();
        element.attributeCategories = [{ attributes: [voltage()] }];
        element.salesTransactionItems = [{ id: 'ref_other' }];
        await flush();
        expect(publish).not.toHaveBeenCalled();
        await initialise(element);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish.mock.calls[0][2]).toEqual({
            action: 'valueChanged',
            data: [{ key: ['ref_1'], field: 'AttributeField', attributeId: 'voltage', value: 'picklist-3ph' }]
        });
        element.salesTransactionItems = [{ id: 'ref_1', SalesTransactionItemAttribute: [{
            AttributeKey: 'voltage', AttributeValue: '120/240_3PH', AttributePicklistValue: 'picklist-3ph'
        }] }];
        await flush();
        expect(element.shadowRoot.querySelector('[role="alert"]')).toBeNull();
        expect(publish).toHaveBeenCalledTimes(1);
        expect(element.shadowRoot.querySelector('.cfg-footer lightning-button').disabled).toBe(false);
    });
    it('preserves manual edits after applying the initial default', async () => {
        const element = await mount();
        await initialise(element);
        element.shadowRoot.querySelector('c-cfg-layout-renderer').dispatchEvent(new CustomEvent('cfgchange', {
            bubbles: true, composed: true,
            detail: { changes: [{ attributeId: 'voltage', value: '120/240_1PH', picklistValueId: 'picklist-1ph' }] }
        }));
        await flush();
        element.attributeCategories = [{ attributes: [voltage()] }];
        await flush();
        expect(publish).toHaveBeenCalledTimes(2);
        expect(publish.mock.calls[1][2].data[0].value).toBe('picklist-1ph');
        expect(element.shadowRoot.querySelector('[role="alert"]')).toBeNull();
    });
    it('does not overwrite existing quote lines', async () => {
        const element = await mount('0QLexisting');
        await initialise(element);
        expect(publish).not.toHaveBeenCalled();
        expect(element.shadowRoot.querySelector('[role="alert"]')).toBeNull();
    });
    it('reports an unavailable choice rather than sending the label', async () => {
        const element = await mount();
        await initialise(element, { ...voltage(), values: [{ id: 'other', value: '1PH' }] });
        expect(publish).not.toHaveBeenCalled();
        expect(element.shadowRoot.textContent).toContain('not available');
    });
    it('reports missing readiness without retrying', async () => {
        const missing = await mount();
        jest.advanceTimersByTime(10000);
        await flush();
        expect(missing.shadowRoot.textContent).toContain('Product defaults could not be applied');
        expect(publish).not.toHaveBeenCalled();
    });
    it('does not publish invalid responses or closed sessions', async () => {
        const invalid = await mount('ref_1', '{"defaults":false}');
        expect(invalid.shadowRoot.textContent).toContain('Product defaults could not be read');
        document.body.removeChild(invalid);
        const closed = await mount();
        closed.attributeCategories = [{ attributes: [voltage()] }];
        closed.salesTransactionItems = [{ id: 'ref_1' }];
        document.body.removeChild(closed);
        await flush();
        expect(publish).not.toHaveBeenCalled();
    });
    it('leaves product defaults untouched when unanswered', async () => {
        const element = await mount('ref_1', undefined);
        element.guidedSellingResponses = null;
        await initialise(element);
        expect(publish).not.toHaveBeenCalled();
    });
    it('reports publication failure and does not retry', async () => {
        publish.mockImplementation(() => { throw new Error('LMS failed'); });
        const element = await mount();
        await initialise(element);
        expect(element.shadowRoot.textContent).toContain('Product defaults could not be applied');
        await initialise(element);
        expect(publish).toHaveBeenCalledTimes(1);
    });
    it('publishes when the runtime does not expose isConnected', async () => {
        const element = await mount('ref_1', JSON.stringify(assignments()), ConfiguratorWithoutIsConnected);
        await initialise(element);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish.mock.calls[0][2].data[0].value).toBe('picklist-3ph');
    });
    it('preserves manual edits made before initial defaulting', async () => {
        const element = await mount();
        element.attributeCategories = [{ attributes: [voltage()] }];
        element.shadowRoot.querySelector('c-cfg-layout-renderer').dispatchEvent(new CustomEvent('cfgchange', {
            bubbles: true, composed: true,
            detail: { changes: [{ attributeId: 'voltage', value: '120/240_1PH', picklistValueId: 'picklist-1ph' }] }
        }));
        await initialise(element);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish.mock.calls[0][2].data[0].value).toBe('picklist-1ph');
    });
    it('assigns a typed numeric value and rejects values outside runtime limits', async () => {
        const input = { rootId: 'ref_1', defaults: [{ attributeId: 'load', label: 'Load', value: 12.5 }] };
        const element = await mount('ref_1', JSON.stringify(input));
        await initialise(element, { id: 'load', dataType: 'number', min: 0, max: 20 });
        expect(publish.mock.calls[0][2].data[0]).toEqual({
            key: ['ref_1'], field: 'AttributeField', attributeId: 'load', value: 12.5
        });
        document.body.removeChild(element);
        publish.mockClear();
        const outside = await mount('ref_1', JSON.stringify(input));
        await initialise(outside, { id: 'load', dataType: 'number', max: 10 });
        expect(publish).not.toHaveBeenCalled();
        expect(outside.shadowRoot.textContent).toContain('not available');
    });
    it('does not publish defaults intended for another root', async () => {
        const element = await mount('ref_other');
        expect(publish).not.toHaveBeenCalled();
        expect(element.shadowRoot.textContent).toContain('different configuration');
    });
    it('waits for picklist choices that arrive after the attribute', async () => {
        const element = await mount();
        await initialise(element, { ...voltage(), values: [] });
        expect(publish).not.toHaveBeenCalled();
        expect(element.shadowRoot.querySelector('[role="alert"]')).toBeNull();
        element.attributeCategories = [{ attributes: [voltage()] }];
        await flush();
        expect(publish).toHaveBeenCalledTimes(1);
    });
});
