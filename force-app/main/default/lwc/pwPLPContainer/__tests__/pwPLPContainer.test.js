import { createElement } from 'lwc';
import { navigate } from 'lightning/navigation';
import PwPLPContainer from 'c/pwPLPContainer';
import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';
import getCategories from '@salesforce/apex/PwPLPController.getCategories';
import getProducts from '@salesforce/apex/PwPLPController.getProducts';
import getConfiguratorContext from '@salesforce/apex/PwPLPController.getConfiguratorContext';
import getGuidedAttributeDefaults from '@salesforce/apex/PwPLPController.getGuidedAttributeDefaults';
import saveConfiguration from '@salesforce/apex/PwPLPController.saveConfiguration';
import getGuidedQuestions from '@salesforce/apex/PwPLPController.getGuidedQuestions';
import saveGuidedSellingResponses from '@salesforce/apex/PwPLPController.saveGuidedSellingResponses';
import getQuoteLines from '@salesforce/apex/PwPLPController.getQuoteLines';

jest.mock('@salesforce/apex/PwPLPController.getCatalogs', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getCategories', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getProducts', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getConfiguratorContext', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getGuidedAttributeDefaults', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.saveConfiguration', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getGuidedQuestions', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.saveGuidedSellingResponses', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getQuoteLines', () => ({ default: jest.fn() }), { virtual: true });
jest.mock(
    'lightning/navigation',
    () => {
        const navigateMock = jest.fn();
        const navigateSymbol = Symbol('Navigate');
        const NavigationMixin = (Base) => class extends Base {
            [navigateSymbol](pageReference) {
                navigateMock(pageReference);
            }
        };
        NavigationMixin.Navigate = navigateSymbol;
        return { NavigationMixin, navigate: navigateMock };
    },
    { virtual: true }
);

const flush = () => Array.from({ length: 10 }).reduce((promise) => promise.then(() => {}), Promise.resolve());

const categories = [
    { Id: 'root', Name: 'Generators', ParentCategoryId: null },
    { Id: 'child', Name: 'Diesel', ParentCategoryId: 'root' }
];
const product = (id, name, url, configurable = false) => ({
    Id: id,
    Name: name,
    Description: 'A product description',
    DisplayUrl: url,
    IsConfigurable: configurable
});

class CatalogWithoutIsConnected extends PwPLPContainer {
    get isConnected() {
        return undefined;
    }
}

describe('c-pw-p-l-p-container', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getCatalogs.mockResolvedValue([{ Id: 'catalog', Name: 'Generac Base' }]);
        getCategories.mockResolvedValue(categories);
        getProducts.mockResolvedValue([]);
        getGuidedQuestions.mockReset();
        getGuidedQuestions.mockResolvedValue([]);
        getGuidedAttributeDefaults.mockReset();
        getGuidedAttributeDefaults.mockResolvedValue([]);
        saveGuidedSellingResponses.mockReset();
        saveGuidedSellingResponses.mockResolvedValue();
        getQuoteLines.mockReset();
        getQuoteLines.mockResolvedValue({ lines: [], totalPrice: 0, currencyCode: 'USD' });
    });

    it('shows top-level quote lines, refreshes on open, and closes with Escape', async () => {
        getQuoteLines.mockResolvedValue({
            lines: [{ Id: 'line', Product2: { Name: 'Diesel Bundle' }, Quantity: 2 }],
            totalPrice: 250,
            currencyCode: 'EUR'
        });
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        element.quoteId = '0Q0000000000001';
        document.body.appendChild(element);
        await flush();
        const toggle = element.shadowRoot.querySelector('[data-id="quote-lines-toggle"]');
        expect(toggle.textContent).toContain('View Quote Lines (1)');
        toggle.click();
        await flush();
        const panel = element.shadowRoot.querySelector('[role="dialog"]');
        expect(getQuoteLines).toHaveBeenCalledTimes(2);
        expect(getQuoteLines).toHaveBeenLastCalledWith({ quoteId: '0Q0000000000001' });
        expect(panel.textContent).toContain('Diesel Bundle');
        expect(panel.querySelector('lightning-formatted-number').value).toBe(250);
        expect(panel.querySelectorAll('lightning-formatted-number')[1].value).toBe(2);
        panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await flush();
        expect(element.shadowRoot.querySelector('[role="dialog"]')).toBeNull();
        expect(element.shadowRoot.activeElement).toBe(toggle);
    });

    it('reports quote-line errors and ignores stale quote responses', async () => {
        let resolveOld;
        getQuoteLines.mockImplementation(({ quoteId }) => (quoteId === 'old'
            ? new Promise((resolve) => { resolveOld = resolve; })
            : Promise.reject({ body: { message: 'Access denied.' } })));
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        element.quoteId = 'old';
        document.body.appendChild(element);
        await flush();
        element.quoteId = 'new';
        await flush();
        resolveOld({ lines: [{ Id: 'old', Product2: { Name: 'Old line' } }], totalPrice: 1 });
        await flush();
        element.shadowRoot.querySelector('[data-id="quote-lines-toggle"]').click();
        await flush();
        expect(element.shadowRoot.querySelector('[role="dialog"]').textContent).toContain('Access denied.');
        expect(element.shadowRoot.querySelector('[role="dialog"]').textContent).not.toContain('Old line');
        expect(element.shadowRoot.querySelector('[data-id="quote-lines-toggle"]').textContent).not.toContain('(1)');
    });

    it('shows an empty quote', async () => {
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        element.quoteId = '0Q0000000000001';
        document.body.appendChild(element);
        await flush();
        element.shadowRoot.querySelector('[data-id="quote-lines-toggle"]').click();
        await flush();
        expect(element.shadowRoot.querySelector('[data-id="quote-lines-toggle"]').textContent).toContain('(0)');
        expect(element.shadowRoot.querySelector('[role="dialog"]').textContent).toContain('No quote lines yet.');
    });

    it('navigates to the current quote and is disabled without one', async () => {
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        const button = element.shadowRoot.querySelector('[data-id="go-to-quote"]');
        expect(button.disabled).toBe(true);
        button.click();
        expect(navigate).not.toHaveBeenCalled();

        element.quoteId = '0Q0000000000002';
        await flush();
        expect(button.disabled).toBe(false);
        button.click();
        expect(navigate).toHaveBeenCalledWith({
            type: 'standard__recordPage',
            attributes: { recordId: '0Q0000000000002', objectApiName: 'Quote', actionName: 'view' }
        });
    });

    afterEach(() => {
        while (document.body.firstChild) {
            document.body.removeChild(document.body.firstChild);
        }
        jest.useRealTimers();
    });

    it('uses the requested catalog and reports an unavailable default', async () => {
        getCatalogs.mockResolvedValue([
            { Id: 'other', Name: 'Other' },
            { Id: 'catalog', Name: 'Generac Base' }
        ]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        element.defaultCatalogId = 'catalog';
        document.body.appendChild(element);
        await flush();
        expect(getCategories).toHaveBeenCalledWith({ catalogId: 'catalog' });

        element.defaultCatalogId = 'missing';
        await flush();
        expect(element.shadowRoot.querySelector('[role="alert"]').textContent).toContain('default catalog is unavailable');
        element.defaultCatalogId = 'other';
        await flush();
        expect(getCategories).toHaveBeenCalledWith({ catalogId: 'other' });
    });

    it('keeps category filtering available when the guided panel is collapsed', async () => {
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();

        const panel = element.shadowRoot.querySelector('.guided-panel');
        let toggle = element.shadowRoot.querySelector('.guided-toggle');
        const categoryFilter = element.shadowRoot.querySelector('[data-id="category-filter"]');
        expect(panel.querySelector('.guided-heading .guided-toggle')).toBe(toggle);
        expect(panel.textContent).not.toContain('Use questions to help narrow down the right products.');
        expect(element.shadowRoot.querySelectorAll('.guided-toggle')).toHaveLength(1);
        expect(panel.hidden).toBe(false);
        expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
        expect(panel.textContent).toContain('No active guided selling questions');
        const scrollRegion = panel.querySelector('.guided-body');
        expect(scrollRegion.getAttribute('role')).toBe('region');
        expect(scrollRegion.getAttribute('tabindex')).toBe('0');
        expect(scrollRegion.getAttribute('aria-label')).toBe('Guided selling questions');
        expect(categoryFilter.options).toEqual([
            { label: 'All categories', value: 'all' },
            { label: 'Generators', value: 'root' },
            { label: 'Generators / Diesel', value: 'child' }
        ]);
        categoryFilter.dispatchEvent(new CustomEvent('change', { detail: { value: 'child' } }));
        await flush();
        const requests = getProducts.mock.calls.length;
        toggle.click();
        await flush();
        toggle = element.shadowRoot.querySelector('.guided-toggle');
        expect(panel.hidden).toBe(true);
        expect(toggle.nextElementSibling).toBe(element.shadowRoot.querySelector('.catalog-layout'));
        expect(element.shadowRoot.activeElement).toBe(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(toggle.textContent).toContain('Show Guided Selling');
        expect(categoryFilter.value).toBe('child');
        expect(element.shadowRoot.querySelector('.results-heading h2').textContent).toBe('Generators / Diesel');
        expect(getProducts).toHaveBeenCalledTimes(requests);
        toggle.click();
        await flush();
        toggle = element.shadowRoot.querySelector('.guided-toggle');
        expect(panel.hidden).toBe(false);
        expect(panel.querySelector('.guided-heading .guided-toggle')).toBe(toggle);
        expect(element.shadowRoot.activeElement).toBe(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
    });

    it('renders, captures, and clears answers while preserving catalog filters', async () => {
        getGuidedQuestions.mockResolvedValue([
            { id: 'q-text', label: 'Site name', dataType: 'Text', category: 'Demographic', helpText: 'Enter the site.', options: [] },
            { id: 'q-check', label: 'Existing site?', dataType: 'Checkbox', category: 'Demographic', options: [] },
            { id: 'q-select', label: 'Fuel', dataType: 'Select', category: 'Financial', options: ['Diesel', 'Gas'] },
            { id: 'q-radio', label: 'Phase', dataType: 'RadioGroup', category: 'Financial', options: ['One', 'Three'] },
            { id: 'q-multi', label: 'Options', dataType: 'Multiselect', category: 'Financial', options: ['A', 'B'] },
            { id: 'q-area', label: 'Details', dataType: 'TextArea', category: 'Financial', options: [] },
            { id: 'q-number', label: 'Load', dataType: 'Decimal', category: 'Financial', options: [] },
            { id: 'q-other', label: 'Upload', dataType: 'File', category: 'Financial', options: [] }
        ]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        expect(getGuidedQuestions).toHaveBeenCalledWith();
        const panel = element.shadowRoot.querySelector('.guided-panel');
        expect(panel.querySelectorAll('.question-group')).toHaveLength(2);
        expect(panel.textContent).toContain('not supported yet');
        const find = (id) => panel.querySelector(`[data-question-id="${id}"]`);
        expect(find('q-text').fieldLevelHelp).toBe('Enter the site.');
        expect(find('q-check').fieldLevelHelp).toBeUndefined();
        const select = find('q-select');
        expect(select.tagName).toBe('LIGHTNING-SELECT');
        expect(select.label).toBe('Fuel');
        expect(select.options).toEqual([
            { label: 'Clear selection', value: '' },
            { label: 'Diesel', value: 'Diesel' },
            { label: 'Gas', value: 'Gas' }
        ]);
        expect(find('q-number').type).toBe('number');
        find('q-text').value = 'Test site';
        find('q-text').dispatchEvent(new CustomEvent('change'));
        find('q-check').checked = true;
        find('q-check').dispatchEvent(new CustomEvent('change'));
        find('q-select').dispatchEvent(new CustomEvent('change', { detail: { value: 'Diesel' } }));
        find('q-radio').dispatchEvent(new CustomEvent('change', { detail: { value: 'Three' } }));
        find('q-multi').dispatchEvent(new CustomEvent('change', { detail: { value: ['A', 'B'] } }));
        find('q-area').value = 'Test details';
        find('q-area').dispatchEvent(new CustomEvent('change'));
        await flush();
        element.shadowRoot.querySelector('[data-id="category-filter"]').dispatchEvent(
            new CustomEvent('change', { detail: { value: 'child' } })
        );
        element.shadowRoot.querySelector('.guided-toggle').click();
        element.shadowRoot.querySelector('.guided-toggle').click();
        await flush();
        expect(find('q-text').value).toBe('Test site');
        expect(find('q-check').checked).toBe(true);
        expect(find('q-select').value).toBe('Diesel');
        expect(find('q-radio').value).toBe('Three');
        expect(find('q-multi').value).toEqual(['A', 'B']);
        expect(find('q-area').value).toBe('Test details');
        expect(getGuidedQuestions).toHaveBeenCalledTimes(1);
        find('q-select').dispatchEvent(new CustomEvent('change', { detail: { value: '' } }));
        await flush();
        expect(find('q-select').value).toBe('');
        find('q-select').dispatchEvent(new CustomEvent('change', { detail: { value: 'Gas' } }));
        await flush();
        expect(find('q-select').value).toBe('Gas');
        panel.querySelector('lightning-button').click();
        await flush();
        expect(find('q-text').value).toBeFalsy();
        expect(find('q-check').checked).toBe(false);
        expect(find('q-select').value).toBeFalsy();
        expect(find('q-radio').value).toBeFalsy();
        expect(find('q-multi').value).toEqual([]);
        expect(find('q-area').value).toBeFalsy();
    });

    it('shows help beside supported question labels only when help text is not blank', async () => {
        getGuidedQuestions.mockResolvedValue([
            { id: 'check', label: 'Existing site?', dataType: 'Checkbox', helpText: 'Checkbox help' },
            { id: 'select', label: 'Fuel', dataType: 'Select', helpText: 'Select help', options: ['Gas'] },
            { id: 'area', label: 'Details', dataType: 'TextArea', helpText: 'Details help' },
            { id: 'radio', label: 'Phase', dataType: 'RadioGroup', helpText: 'Radio help', options: ['One'] },
            { id: 'multi', label: 'Options', dataType: 'Multiselect', helpText: 'Options help', options: ['A'] },
            { id: 'blank', label: 'Other', dataType: 'Multiselect', helpText: '  ', options: ['B'] },
            { id: 'unsupported', label: 'Upload', dataType: 'File', helpText: 'Upload help' }
        ]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        const find = (id) => element.shadowRoot.querySelector(`[data-question-id="${id}"]`);
        expect(find('check').fieldLevelHelp).toBe('Checkbox help');
        expect(find('select').fieldLevelHelp).toBe('Select help');
        expect(find('area').fieldLevelHelp).toBe('Details help');
        expect(find('radio').variant).toBe('label-hidden');
        expect(find('radio').previousElementSibling.querySelector('lightning-helptext').content).toBe('Radio help');
        expect(find('multi').variant).toBe('label-hidden');
        expect(find('multi').previousElementSibling.querySelector('lightning-helptext').content).toBe('Options help');
        expect(find('blank').variant).toBe('standard');
        expect(find('blank').parentElement.querySelector('lightning-helptext')).toBeNull();
        const unsupported = [...element.shadowRoot.querySelectorAll('.guided-question')]
            .find((question) => question.textContent.includes('Upload'));
        expect(unsupported.querySelector('lightning-helptext').content).toBe('Upload help');
    });

    it('shows per-answer help and preserves multiselect answer order and clearing', async () => {
        getGuidedQuestions.mockResolvedValue([{
            id: 'voltage',
            label: 'What is the required voltage?',
            dataType: 'Multiselect',
            helpText: 'Question help',
            options: ['120/208 V, three-phase', '346/600 V, three-phase', 'NONE'],
            answerHelp: {
                '346/600 V, three-phase': 'EXAMPLE: This is for big generators',
                NONE: ' '
            }
        }]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        const group = element.shadowRoot.querySelector('.guided-answer-group');
        expect(group.querySelector('legend').textContent).toContain('What is the required voltage?');
        expect(group.querySelector('legend lightning-helptext').content).toBe('Question help');
        const rows = group.querySelectorAll('.slds-form-element__control > .guided-answer-option');
        expect(rows).toHaveLength(3);
        expect(rows[0].querySelector('lightning-helptext')).toBeNull();
        expect(rows[1].querySelector('lightning-helptext').content).toBe('EXAMPLE: This is for big generators');
        expect(rows[2].querySelector('lightning-helptext')).toBeNull();
        const first = rows[0].querySelector('lightning-input');
        const second = rows[1].querySelector('lightning-input');
        second.checked = true;
        second.dispatchEvent(new CustomEvent('change'));
        first.checked = true;
        first.dispatchEvent(new CustomEvent('change'));
        await flush();
        expect(JSON.parse(getProducts.mock.calls.at(-1)[0].answersJson)).toEqual({
            voltage: ['120/208 V, three-phase', '346/600 V, three-phase']
        });
        expect(first.checked).toBe(true);
        expect(second.checked).toBe(true);
        second.checked = false;
        second.dispatchEvent(new CustomEvent('change'));
        await flush();
        expect(JSON.parse(getProducts.mock.calls.at(-1)[0].answersJson)).toEqual({
            voltage: ['120/208 V, three-phase']
        });
        element.shadowRoot.querySelector('.guided-panel lightning-button').click();
        await flush();
        expect(first.checked).toBe(false);
        expect(second.checked).toBe(false);
        expect(getProducts.mock.calls.at(-1)[0].answersJson).toBe('{}');
    });

    it('shows guided loading, empty and error states and ignores stale responses', async () => {
        let resolveOld;
        getGuidedQuestions
            .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce({ body: { message: 'No access to questions.' } });
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        expect(element.shadowRoot.querySelector('.guided-loading')).not.toBeNull();
        document.body.removeChild(element);
        document.body.appendChild(element);
        await flush();
        expect(element.shadowRoot.querySelector('.guided-panel').textContent).toContain('No active guided selling questions');
        resolveOld([{ id: 'stale', label: 'Stale question', dataType: 'Text', options: [] }]);
        await flush();
        expect(element.shadowRoot.querySelector('.guided-panel').textContent).not.toContain('Stale question');
        document.body.removeChild(element);
        document.body.appendChild(element);
        await flush();
        expect(element.shadowRoot.querySelector('.guided-panel [role="alert"]').textContent).toContain('No access to questions.');
    });

    it('loads categories and product details with safe images and fallbacks', async () => {
        getProducts.mockResolvedValue([
            product('1', 'Diesel', 'https://example.com/product.png'),
            product('2', 'Gas', 'http://example.com/product.png')
        ]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();

        expect(getProducts).toHaveBeenCalledWith({
            catalogId: 'catalog',
            categoryId: null,
            searchTerm: '',
            afterName: null,
            afterId: null,
            answersJson: '{}'
        });
        expect(element.shadowRoot.querySelector('[data-id="category-filter"]').options).toHaveLength(3);
        expect(element.shadowRoot.querySelectorAll('.product-card')).toHaveLength(2);
        expect(element.shadowRoot.querySelector('.product-card').textContent).toContain('A product description');
        expect(element.shadowRoot.querySelector('img').getAttribute('src')).toBe('https://example.com/product.png');
        expect(element.shadowRoot.querySelectorAll('.product-image lightning-icon')).toHaveLength(1);
        element.shadowRoot.querySelector('img').dispatchEvent(new CustomEvent('error'));
        await flush();
        expect(element.shadowRoot.querySelectorAll('.product-image lightning-icon')).toHaveLength(2);
    });

    it('refreshes products for answers and clearing, discarding stale responses', async () => {
        getGuidedQuestions.mockResolvedValue([
            { id: 'q-fuel', label: 'Fuel', dataType: 'Select', options: ['Diesel', 'Gas'] }
        ]);
        getProducts.mockResolvedValueOnce([product('all', 'All products', null)]);
        let resolveOld;
        getProducts.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
        getProducts.mockResolvedValueOnce([product('gas', 'Gas product', null)]);
        getProducts.mockResolvedValueOnce([product('all', 'All products', null)]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        const select = element.shadowRoot.querySelector('[data-question-id="q-fuel"]');
        select.dispatchEvent(new CustomEvent('change', { detail: { value: 'Diesel' } }));
        expect(getProducts.mock.calls.at(-1)[0]).toMatchObject({
            answersJson: '{"q-fuel":"Diesel"}',
            afterName: null,
            afterId: null
        });
        select.dispatchEvent(new CustomEvent('change', { detail: { value: 'Gas' } }));
        await flush();
        resolveOld([product('diesel', 'Stale diesel', null)]);
        await flush();
        expect(element.shadowRoot.querySelector('.product-card').textContent).toContain('Gas product');
        expect(element.shadowRoot.textContent).not.toContain('Stale diesel');
        element.shadowRoot.querySelector('.guided-panel lightning-button').click();
        await flush();
        expect(getProducts.mock.calls.at(-1)[0].answersJson).toBe('{}');
        expect(element.shadowRoot.querySelector('.product-card').textContent).toContain('All products');
    });

    it('filters by category and debounces name searches', async () => {
        jest.useFakeTimers();
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();

        const categoryFilter = element.shadowRoot.querySelector('[data-id="category-filter"]');
        categoryFilter.dispatchEvent(new CustomEvent('change', { detail: { value: 'child' } }));
        await flush();
        expect(getProducts.mock.calls.at(-1)[0].categoryId).toBe('child');
        expect(categoryFilter.value).toBe('child');

        const search = element.shadowRoot.querySelector('lightning-input');
        search.value = 'diesel';
        search.dispatchEvent(new CustomEvent('change'));
        jest.advanceTimersByTime(300);
        await flush();
        expect(getProducts.mock.calls.at(-1)[0]).toMatchObject({ categoryId: 'child', searchTerm: 'diesel' });

        element.shadowRoot.querySelector('lightning-combobox').dispatchEvent(
            new CustomEvent('change', { detail: { value: 'another-catalog' } })
        );
        await flush();
        expect(categoryFilter.value).toBe('all');
        expect(getProducts.mock.calls.at(-1)[0]).toMatchObject({ catalogId: 'another-catalog', categoryId: null });
    });

    it('uses the last displayed product as the next-page cursor', async () => {
        const page = Array.from({ length: 25 }, (_, i) => product(`${i}`, `Product ${i}`, null));
        getProducts.mockResolvedValueOnce(page).mockResolvedValueOnce([page[24]]);
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();

        expect(element.shadowRoot.querySelectorAll('.product-card')).toHaveLength(24);
        element.shadowRoot.querySelector('lightning-button').click();
        await flush();
        expect(getProducts.mock.calls.at(-1)[0]).toMatchObject({ afterId: '23', afterName: 'Product 23' });
        expect(element.shadowRoot.querySelectorAll('.product-card')).toHaveLength(25);
        expect(element.shadowRoot.querySelector('lightning-button')).toBeNull();
    });

    it('surfaces server errors and ignores stale product responses', async () => {
        getProducts.mockRejectedValueOnce({ body: { message: 'No field access' } });
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();
        expect(element.shadowRoot.querySelector('[role="alert"]').textContent).toContain('No field access');

        let resolveOld;
        getProducts.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
        getProducts.mockResolvedValueOnce([product('new', 'Current', null)]);
        const categoryFilter = element.shadowRoot.querySelector('[data-id="category-filter"]');
        categoryFilter.dispatchEvent(new CustomEvent('change', { detail: { value: 'child' } }));
        categoryFilter.dispatchEvent(new CustomEvent('change', { detail: { value: 'all' } }));
        await flush();
        resolveOld([product('old', 'Stale', null)]);
        await flush();
        expect(element.shadowRoot.querySelector('.product-card').textContent).toContain('Current');
        expect(element.shadowRoot.textContent).not.toContain('Stale');
    });

    describe('Configure', () => {
        const context = {
            transactionId: '0Q0000000000001',
            transactionLineId: 'ref_1',
            currentTransactionLineId: 'ref_1',
            parentName: 'Quote',
            origin: 'Quote',
            addedNodes: [{
                id: 'ref_1',
                businessObjectType: 'QuoteLineItem',
                salesTransactionItemSource: 'ref_1',
                product: 'bundle',
                pricebookEntry: 'price',
                productSellingModel: 'model',
                sellingModelType: 'OneTime',
                unitPrice: 125,
                quantity: 1
            }],
            contextId: null,
            transactionLineGroupId: null,
            explainabilityEnabled: false,
            userContext: null
        };
        afterEach(() => {
            jest.restoreAllMocks();
        });

        const mount = async (quoteId = '0Q0000000000001', component = PwPLPContainer) => {
            getProducts.mockResolvedValue([
                product('bundle', 'Diesel Bundle', null, true),
                product('simple', 'Simple Part', null, false)
            ]);
            const element = createElement('c-pw-p-l-p-container', { is: component });
            element.quoteId = quoteId;
            document.body.appendChild(element);
            await flush();
            return element;
        };
        const catalogSection = (element) => element.shadowRoot.querySelector('.catalog');

        it('shows Configure only on configurable products', async () => {
            const element = await mount();
            const buttons = element.shadowRoot.querySelectorAll('.configure-button');
            expect(buttons).toHaveLength(1);
            expect(buttons[0].dataset.id).toBe('bundle');
            expect(buttons[0].getAttribute('aria-label')).toBe('Configure Diesel Bundle');
            expect(buttons[0].disabled).toBe(false);
        });

        it('disables Configure without a quote context', async () => {
            const element = await mount(null);
            expect(element.shadowRoot.querySelector('.configure-button').disabled).toBe(true);
        });

        it('resolves answers through PQR assignments and scopes defaults to the new root', async () => {
            getGuidedQuestions.mockResolvedValue([
                { id: 'voltage', developerName: 'Whatistherequiredvoltage', dataType: 'Multiselect', options: ['120/240 V, three-phase', '120/208 V, three-phase'] }
            ]);
            getConfiguratorContext.mockResolvedValue(context);
            const defaults = [{ attributeId: 'voltage-attribute', picklistValueId: 'three-phase', value: '120/240_3PH' }];
            getGuidedAttributeDefaults.mockResolvedValue(defaults);
            saveConfiguration.mockResolvedValue(null);
            const element = await mount();
            element.shadowRoot.querySelector('[data-question-id="voltage"]')
                .dispatchEvent(new CustomEvent('change', { detail: { value: ['120/240 V, three-phase', '120/208 V, three-phase'] } }));
            await flush();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            const flow = element.shadowRoot.querySelector('lightning-flow');
            expect(flow.flowInputVariables).toEqual([
                { name: 'configuratorContext', type: 'Apex', value: context },
                { name: 'GuidedSellingResponses', type: 'String', value: JSON.stringify({ rootId: 'ref_1', defaults }) }
            ]);
            expect(getGuidedAttributeDefaults).toHaveBeenCalledWith({
                productId: 'bundle',
                answersJson: '{"voltage":["120/240 V, three-phase","120/208 V, three-phase"]}'
            });
            expect(saveGuidedSellingResponses).toHaveBeenCalledWith({
                answersJson: '{"voltage":["120/240 V, three-phase","120/208 V, three-phase"]}'
            });
            flow.dispatchEvent(new CustomEvent('save', {
                detail: { transactionContextId: 'live', transactionContext: { SalesTransaction: [{ id: '0Q0000000000001' }] } }
            }));
            await flush();
            expect(saveConfiguration).toHaveBeenCalledWith({
                quoteId: '0Q0000000000001', contextId: 'live', rootReference: 'ref_1'
            });
        });

        it('opens the normal configurator without overrides for an unmapped answer', async () => {
            getGuidedQuestions.mockResolvedValue([
                { id: 'voltage', dataType: 'Multiselect', options: ['Unmapped voltage'] }
            ]);
            getConfiguratorContext.mockResolvedValue(context);
            getGuidedAttributeDefaults.mockResolvedValue([]);
            const element = await mount();
            element.shadowRoot.querySelector('[data-question-id="voltage"]')
                .dispatchEvent(new CustomEvent('change', { detail: { value: ['Unmapped voltage'] } }));
            await flush();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow').flowInputVariables).toEqual([
                { name: 'configuratorContext', type: 'Apex', value: context }
            ]);
            expect(element.shadowRoot.textContent).not.toContain('Unable to configure');
        });

        it('warns if tracking fails without blocking the configurator', async () => {
            getGuidedQuestions.mockResolvedValue([
                { id: 'fuel', dataType: 'Text' }
            ]);
            getConfiguratorContext.mockResolvedValue(context);
            let rejectTracking;
            saveGuidedSellingResponses.mockImplementation(() => new Promise((resolve, reject) => {
                rejectTracking = reject;
            }));
            const element = await mount();
            const toast = jest.fn();
            element.addEventListener('lightning__showtoast', toast);
            element.shadowRoot.querySelector('[data-question-id="fuel"]')
                .dispatchEvent(new CustomEvent('change', { detail: { value: 'Diesel' } }));
            await flush();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).not.toBeNull();
            rejectTracking({ body: { message: 'No assessment access.' } });
            await flush();
            expect(toast).toHaveBeenCalledTimes(1);
            expect(toast.mock.calls[0][0].detail).toMatchObject({
                variant: 'warning',
                message: 'No assessment access.'
            });
        });

        it('still shows invalid mapping errors before opening the flow', async () => {
            getGuidedAttributeDefaults.mockRejectedValue({ body: { message: 'An assigned picklist value is unavailable.' } });
            getGuidedQuestions.mockResolvedValue([
                { id: 'voltage', developerName: 'Whatistherequiredvoltage', dataType: 'Multiselect', options: ['120/240 V, three-phase'] }
            ]);
            const element = await mount();
            element.shadowRoot.querySelector('[data-question-id="voltage"]')
                .dispatchEvent(new CustomEvent('change', { detail: { value: ['Unknown'] } }));
            await flush();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            expect(getConfiguratorContext).not.toHaveBeenCalled();
            expect(saveGuidedSellingResponses).not.toHaveBeenCalled();
            expect(element.shadowRoot.textContent).toContain('An assigned picklist value is unavailable.');
        });

        it('launches the configurator flow once and preserves catalog state on return', async () => {
            let resolveContext;
            getConfiguratorContext.mockImplementation(() => new Promise((resolve) => { resolveContext = resolve; }));
            const element = await mount('0Q0000000000001', CatalogWithoutIsConnected);
            const categoryFilter = element.shadowRoot.querySelector('[data-id="category-filter"]');
            categoryFilter.dispatchEvent(new CustomEvent('change', { detail: { value: 'child' } }));
            await flush();
            const requests = getProducts.mock.calls.length;

            const button = element.shadowRoot.querySelector('.configure-button');
            button.click();
            await flush();
            expect(button.disabled).toBe(true);
            expect(button.getAttribute('aria-busy')).toBe('true');
            button.click();
            await flush();
            expect(getConfiguratorContext).toHaveBeenCalledTimes(1);
            expect(getConfiguratorContext).toHaveBeenCalledWith({ quoteId: '0Q0000000000001', productId: 'bundle' });

            resolveContext(context);
            await flush();
            const flow = element.shadowRoot.querySelector('lightning-flow');
            expect(flow.flowApiName).toBe('Cfg_Custom_Configurator_Flow');
            expect(flow.flowInputVariables).toEqual([{ name: 'configuratorContext', type: 'Apex', value: context }]);
            expect(saveGuidedSellingResponses).not.toHaveBeenCalled();
            expect(catalogSection(element).hidden).toBe(true);
            expect(element.shadowRoot.querySelector('.configurator-heading h1').textContent)
                .toBe('Configure Diesel Bundle');
            expect(element.shadowRoot.activeElement).toBe(element.shadowRoot.querySelector('[data-id="back-to-catalog"]'));

            element.shadowRoot.querySelector('[data-id="back-to-catalog"]').click();
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
            expect(catalogSection(element).hidden).toBe(false);
            expect(element.shadowRoot.querySelector('[data-id="category-filter"]')).toBe(categoryFilter);
            expect(categoryFilter.value).toBe('child');
            expect(getProducts).toHaveBeenCalledTimes(requests);
            expect(element.shadowRoot.activeElement).toBe(element.shadowRoot.querySelector('.configure-button'));
        });

        it('ignores a stale response after disconnecting and reconnecting', async () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            let resolveOld;
            let resolveNew;
            getConfiguratorContext
                .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
                .mockImplementationOnce(() => new Promise((resolve) => { resolveNew = resolve; }));
            const element = await mount();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            document.body.removeChild(element);
            document.body.appendChild(element);
            await flush();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();

            resolveOld(context);
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
            expect(element.shadowRoot.querySelector('.configure-button').disabled).toBe(true);
            expect(warn).toHaveBeenCalledWith('[Configure] Discarded a stale launch response.');

            resolveNew(context);
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).not.toBeNull();
        });

        it('returns to the catalog when the flow finishes and reports flow errors', async () => {
            getConfiguratorContext.mockResolvedValue(context);
            const element = await mount();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();

            const flow = element.shadowRoot.querySelector('lightning-flow');
            flow.dispatchEvent(new CustomEvent('statuschange', { detail: { status: 'ERROR' } }));
            await flush();
            expect(element.shadowRoot.querySelector('.configurator [role="alert"]').textContent)
                .toContain('could not be started or completed');

            flow.dispatchEvent(new CustomEvent('statuschange', { detail: { status: 'FINISHED' } }));
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
            expect(element.shadowRoot.querySelector('.notice')).toBeNull();
        });

        it('saves the live context once and reports success only after confirmation', async () => {
            getConfiguratorContext.mockResolvedValue(context);
            let finishSave;
            saveConfiguration.mockImplementation(() => new Promise((resolve) => { finishSave = resolve; }));
            const element = await mount();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            const flow = element.shadowRoot.querySelector('lightning-flow');
            const detail = {
                transactionContextId: 'live-context',
                transactionContext: { SalesTransaction: [{ id: '0Q0000000000001' }] }
            };
            flow.dispatchEvent(new CustomEvent('save', { detail }));
            flow.dispatchEvent(new CustomEvent('save', { detail }));
            await flush();
            expect(saveConfiguration).toHaveBeenCalledTimes(1);
            expect(saveConfiguration).toHaveBeenCalledWith({
                quoteId: '0Q0000000000001', contextId: 'live-context', rootReference: 'ref_1'
            });
            expect(element.shadowRoot.querySelector('[data-id="back-to-catalog"]').disabled).toBe(true);
            expect(element.shadowRoot.querySelector('.notice')).toBeNull();
            getQuoteLines.mockResolvedValue({
                lines: [{ Id: 'saved', Product2: { Name: 'Diesel Bundle' }, Quantity: 1 }],
                totalPrice: 125,
                currencyCode: 'EUR'
            });
            finishSave(null);
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
            expect(catalogSection(element).hidden).toBe(false);
            expect(element.shadowRoot.querySelector('[data-id="quote-lines-toggle"]').textContent).toContain('(1)');
            expect(element.shadowRoot.querySelector('.notice').textContent).toBe('Configuration for Diesel Bundle saved.');
        });

        it('rejects mismatched contexts and does not retry an uncertain save', async () => {
            getConfiguratorContext.mockResolvedValue(context);
            saveConfiguration.mockRejectedValue({ body: { message: 'Save failed.' } });
            const element = await mount();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            const flow = element.shadowRoot.querySelector('lightning-flow');
            flow.dispatchEvent(new CustomEvent('save', { detail: {
                transactionContextId: 'live-context', transactionContext: { SalesTransaction: [{ id: 'other' }] }
            } }));
            expect(saveConfiguration).not.toHaveBeenCalled();
            const detail = {
                transactionContextId: 'live-context',
                transactionContext: { SalesTransaction: [{ id: '0Q0000000000001' }] }
            };
            flow.dispatchEvent(new CustomEvent('save', { detail }));
            await flush();
            expect(element.shadowRoot.querySelector('.configurator [role="alert"]').textContent)
                .toContain('Check the quote before trying again.');
            flow.dispatchEvent(new CustomEvent('save', { detail }));
            expect(saveConfiguration).toHaveBeenCalledTimes(1);
        });

        it('keeps the configurator open when persistence cannot be verified', async () => {
            getConfiguratorContext.mockResolvedValue(context);
            saveConfiguration.mockResolvedValue('The quote line was created, but its attributes could not be verified.');
            const element = await mount();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            const flow = element.shadowRoot.querySelector('lightning-flow');
            flow.dispatchEvent(new CustomEvent('save', { detail: {
                transactionContextId: 'live-context',
                transactionContext: { SalesTransaction: [{ id: '0Q0000000000001' }] }
            } }));
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).not.toBeNull();
            expect(element.shadowRoot.querySelector('.configurator [role="alert"]').textContent)
                .toContain('attributes could not be verified');
            expect(element.shadowRoot.querySelector('.notice')).toBeNull();
        });

        it('shows launch errors in the catalog without opening the flow', async () => {
            const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
            getConfiguratorContext.mockRejectedValue({ body: { message: 'No active price for EUR.' } });
            const element = await mount();
            element.shadowRoot.querySelector('.configure-button').click();
            await flush();
            expect(errorLog).toHaveBeenCalledWith('[Configure] Context request or flow setup failed; see the catalog error.');
            expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
            expect(element.shadowRoot.querySelector('[role="alert"]').textContent)
                .toBe('Unable to configure Diesel Bundle: No active price for EUR.');
            expect(element.shadowRoot.querySelector('.configure-button').disabled).toBe(false);
            errorLog.mockRestore();
        });
    });
});
