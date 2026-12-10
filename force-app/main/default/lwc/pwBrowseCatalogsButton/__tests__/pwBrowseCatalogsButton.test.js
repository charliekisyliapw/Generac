import { createElement } from 'lwc';
import { navigate } from 'lightning/navigation';
import PwBrowseCatalogsButton from 'c/pwBrowseCatalogsButton';

jest.mock(
    'lightning/navigation',
    () => {
        const navigate = jest.fn();
        const navigateSymbol = Symbol('Navigate');
        const NavigationMixin = (Base) =>
            class extends Base {
                [navigateSymbol](pageReference) {
                    navigate(pageReference);
                }
            };
        NavigationMixin.Navigate = navigateSymbol;
        return { NavigationMixin, navigate };
    },
    { virtual: true }
);

const QUOTE_ID = '0Q0cW0000001234QAA';
const flush = () => Promise.resolve();

describe('c-pw-browse-catalogs-button', () => {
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

        expect(navigate).toHaveBeenCalledWith({
            type: 'standard__webPage',
            attributes: {
                url: `${window.location.origin}/lightning/n/Product_Catalog?c__transactionId=${QUOTE_ID}&c__objectApiName=Quote`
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
});
