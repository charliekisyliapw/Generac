import { createElement } from 'lwc';
import { navigate } from 'lightning/navigation';
import PwBrowseCatalogsButton from 'c/pwBrowseCatalogsButton';
import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';

jest.mock('@salesforce/apex/PwPLPController.getCatalogs', () => ({ default: jest.fn() }), { virtual: true });

jest.mock(
    'lightning/navigation',
    () => {
        const navigateMock = jest.fn();
        const navigateSymbol = Symbol('Navigate');
        const NavigationMixin = (Base) =>
            class extends Base {
                [navigateSymbol](pageReference) {
                    navigateMock(pageReference);
                }
            };
        NavigationMixin.Navigate = navigateSymbol;
        return { NavigationMixin, navigate: navigateMock };
    },
    { virtual: true }
);

const QUOTE_ID = '0Q0cW0000001234QAA';
const CATALOG_ID = '0ZScW00000038YvWAI';
const flush = () => Array.from({ length: 10 }).reduce((promise) => promise.then(() => {}), Promise.resolve());

describe('c-pw-browse-catalogs-button', () => {
    beforeEach(() => {
        getCatalogs.mockResolvedValue([{ Id: CATALOG_ID, Name: 'Generac Base' }]);
    });

    afterEach(() => {
        while (document.body.firstChild) {
            document.body.removeChild(document.body.firstChild);
        }
        jest.clearAllMocks();
    });

    it('navigates to the catalog URL with quote context', async () => {
        const element = createElement('c-pw-browse-catalogs-button', { is: PwBrowseCatalogsButton });
        element.recordId = QUOTE_ID;
        document.body.appendChild(element);
        element.shadowRoot.querySelector('lightning-button').click();
        await flush();

        expect(navigate).toHaveBeenCalledWith({
            type: 'standard__webPage',
            attributes: {
                url: `${window.location.origin}/lightning/n/Product_Catalog?c__transactionId=${QUOTE_ID}&c__objectApiName=Quote&c__defaultCatalogId=${CATALOG_ID}`
            }
        });
    });

    it('shows an error when the tab cannot be opened', async () => {
        navigate.mockImplementationOnce(() => {
            throw new Error('Tab unavailable');
        });
        const element = createElement('c-pw-browse-catalogs-button', { is: PwBrowseCatalogsButton });
        element.recordId = QUOTE_ID;
        document.body.appendChild(element);
        element.shadowRoot.querySelector('lightning-button').click();
        await flush();

        expect(element.shadowRoot.querySelector('[role="alert"]').textContent).toContain('Tab unavailable');
    });

    it('reports an ambiguous or missing Generac Base catalog instead of navigating', async () => {
        getCatalogs.mockResolvedValueOnce([]);
        const element = createElement('c-pw-browse-catalogs-button', { is: PwBrowseCatalogsButton });
        element.recordId = QUOTE_ID;
        document.body.appendChild(element);
        element.shadowRoot.querySelector('lightning-button').click();
        await flush();
        await flush();

        expect(navigate).not.toHaveBeenCalled();
        expect(element.shadowRoot.querySelector('[role="alert"]').textContent).toContain('Exactly one accessible Generac Base catalog');
    });
});
