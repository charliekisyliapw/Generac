import { createElement } from 'lwc';
import PwPLPContainer from 'c/pwPLPContainer';
import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';
import getCategories from '@salesforce/apex/PwPLPController.getCategories';
import getProducts from '@salesforce/apex/PwPLPController.getProducts';
import getConfiguratorContext from '@salesforce/apex/PwPLPController.getConfiguratorContext';

jest.mock('@salesforce/apex/PwPLPController.getCatalogs', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getCategories', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getProducts', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/PwPLPController.getConfiguratorContext', () => ({ default: jest.fn() }), { virtual: true });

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
    });

    afterEach(() => {
        while (document.body.firstChild) {
            document.body.removeChild(document.body.firstChild);
        }
        jest.useRealTimers();
    });

    it('keeps category filtering available when the guided panel is collapsed', async () => {
        const element = createElement('c-pw-p-l-p-container', { is: PwPLPContainer });
        document.body.appendChild(element);
        await flush();

        const panel = element.shadowRoot.querySelector('.guided-panel');
        const toggle = element.shadowRoot.querySelector('.guided-toggle');
        const categoryFilter = element.shadowRoot.querySelector('[data-id="category-filter"]');
        expect(panel.hidden).toBe(false);
        expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
        expect(panel.textContent).toContain('not connected yet');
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
        expect(panel.hidden).toBe(true);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(toggle.textContent).toContain('Show Guided Selling');
        expect(categoryFilter.value).toBe('child');
        expect(element.shadowRoot.querySelector('.results-heading h2').textContent).toBe('Generators / Diesel');
        expect(getProducts).toHaveBeenCalledTimes(requests);
        toggle.click();
        await flush();
        expect(panel.hidden).toBe(false);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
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
            afterId: null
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
        const context = { transactionId: '0Q0000000000001', transactionLineId: 'ref_1', addedNodes: [{ id: 'ref_1' }] };
        let log;

        beforeEach(() => {
            log = jest.spyOn(console, 'log').mockImplementation(() => {});
        });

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
            expect(log).toHaveBeenCalledWith('[Configure] Context request succeeded.');
            expect(log).toHaveBeenCalledWith('[Configure] Flow view rendered; lightning-flow present:', true);
            const flow = element.shadowRoot.querySelector('lightning-flow');
            expect(flow.flowApiName).toBe('Cfg_Custom_Configurator_Flow');
            expect(flow.flowInputVariables).toEqual([{ name: 'configuratorContext', type: 'Apex', value: context }]);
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
            expect(log).toHaveBeenCalledWith('[Configure] Flow status:', 'ERROR');
            expect(element.shadowRoot.querySelector('.configurator [role="alert"]').textContent)
                .toContain('could not be started or completed');

            flow.dispatchEvent(new CustomEvent('statuschange', { detail: { status: 'FINISHED' } }));
            await flush();
            expect(element.shadowRoot.querySelector('lightning-flow')).toBeNull();
            expect(element.shadowRoot.querySelector('.notice').textContent).toBe('Configuration for Diesel Bundle finished.');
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
