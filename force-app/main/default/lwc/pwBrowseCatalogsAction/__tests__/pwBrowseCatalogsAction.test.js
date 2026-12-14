import { createElement } from 'lwc';
import { navigate } from 'lightning/navigation';
import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';
import PwBrowseCatalogsAction from 'c/pwBrowseCatalogsAction';

jest.mock('@salesforce/apex/PwPLPController.getCatalogs', () => ({ default: jest.fn() }), { virtual: true });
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

describe('c-pw-browse-catalogs-action', () => {
    afterEach(() => {
        while (document.body.firstChild) {
            document.body.removeChild(document.body.firstChild);
        }
        jest.clearAllMocks();
    });

    it('includes the resolved catalog in the navigation state', async () => {
        getCatalogs.mockResolvedValue([{ Id: '0ZScW00000038YvWAI', Name: 'Generac Base' }]);
        const element = createElement('c-pw-browse-catalogs-action', { is: PwBrowseCatalogsAction });
        element.recordId = '0Q0cW0000001234QAA';
        element.objectApiName = 'Quote';
        document.body.appendChild(element);
        await element.invoke();

        expect(navigate).toHaveBeenCalledWith({
            type: 'standard__navItemPage',
            attributes: { apiName: 'Product_Catalog' },
            state: {
                c__transactionId: element.recordId,
                c__objectApiName: 'Quote',
                c__defaultCatalogId: '0ZScW00000038YvWAI'
            }
        });
    });

    it('reports a catalog lookup error', async () => {
        getCatalogs.mockRejectedValue(new Error('Catalog access denied'));
        const element = createElement('c-pw-browse-catalogs-action', { is: PwBrowseCatalogsAction });
        const toast = jest.fn();
        element.addEventListener('lightning__showtoast', toast);
        document.body.appendChild(element);
        await element.invoke();
        expect(navigate).not.toHaveBeenCalled();
        expect(toast.mock.calls[0][0].detail.message).toBe('Catalog access denied');
    });
});
