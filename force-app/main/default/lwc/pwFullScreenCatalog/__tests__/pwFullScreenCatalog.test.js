import { createElement } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';
import PwFullScreenCatalog from 'c/pwFullScreenCatalog';

jest.mock(
    '@salesforce/apex/PwPLPController.getCatalogs',
    () => ({ default: jest.fn().mockResolvedValue([]) }),
    { virtual: true }
);
jest.mock(
    '@salesforce/apex/PwPLPController.getCategories',
    () => ({ default: jest.fn() }),
    { virtual: true }
);
jest.mock(
    '@salesforce/apex/PwPLPController.getProducts',
    () => ({ default: jest.fn() }),
    { virtual: true }
);

const QUOTE_ID = '0Q0cW0000001234QAA';
const flush = () => Promise.resolve();

describe('c-pw-full-screen-catalog', () => {
    afterEach(() => {
        while (document.body.firstChild) {
            document.body.removeChild(document.body.firstChild);
        }
    });

    it('passes the quote context to the standard discovery flow', async () => {
        const element = createElement('c-pw-full-screen-catalog', { is: PwFullScreenCatalog });
        document.body.appendChild(element);
        CurrentPageReference.emit({ state: { c__transactionId: QUOTE_ID, c__objectApiName: 'Quote' } });
        await flush();

        const flow = element.shadowRoot.querySelector('lightning-flow');
        expect(flow.flowApiName).toBe('revenue_products__DiscoverProducts');
        expect(flow.flowInputVariables).toEqual([
            { name: 'recordId', type: 'String', value: QUOTE_ID },
            { name: 'objectApiName', type: 'String', value: 'Quote' }
        ]);
    });

    it('does not start the flow without a valid quote', async () => {
        const element = createElement('c-pw-full-screen-catalog', { is: PwFullScreenCatalog });
        document.body.appendChild(element);
        CurrentPageReference.emit({ state: { c__transactionId: 'invalid', c__objectApiName: 'Quote' } });
        await flush();

        expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
        expect(element.shadowRoot.querySelector('[role="alert"]').textContent).toContain('Open Product Catalog from a quote');
    });

    it('reports a flow failure', async () => {
        const element = createElement('c-pw-full-screen-catalog', { is: PwFullScreenCatalog });
        document.body.appendChild(element);
        CurrentPageReference.emit({ state: { c__transactionId: QUOTE_ID, c__objectApiName: 'Quote' } });
        await flush();
        element.shadowRoot.querySelector('lightning-flow').dispatchEvent(
            new CustomEvent('statuschange', { detail: { status: 'ERROR' } })
        );
        await flush();

        expect(element.shadowRoot.querySelector('[role="alert"]').textContent).toContain('could not be started or completed');
    });

    it('switches views without replacing the standard flow interview', async () => {
        const element = createElement('c-pw-full-screen-catalog', { is: PwFullScreenCatalog });
        document.body.appendChild(element);
        CurrentPageReference.emit({ state: { c__transactionId: QUOTE_ID, c__objectApiName: 'Quote' } });
        await flush();
        const flow = element.shadowRoot.querySelector('lightning-flow');
        const selector = element.shadowRoot.querySelector('lightning-radio-group');

        selector.dispatchEvent(new CustomEvent('change', { detail: { value: 'custom' } }));
        await flush();
        expect(flow.parentElement.hidden).toBe(true);
        expect(element.shadowRoot.querySelector('c-pw-p-l-p-container').quoteId).toBe(QUOTE_ID);

        selector.dispatchEvent(new CustomEvent('change', { detail: { value: 'standard' } }));
        await flush();
        expect(element.shadowRoot.querySelector('lightning-flow')).toBe(flow);
        expect(flow.parentElement.hidden).toBe(false);
        expect(element.shadowRoot.querySelector('c-pw-p-l-p-container').parentElement.hidden).toBe(true);
    });
});
