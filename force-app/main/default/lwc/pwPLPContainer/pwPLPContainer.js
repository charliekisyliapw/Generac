import { LightningElement, api } from 'lwc';
import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';
import getCategories from '@salesforce/apex/PwPLPController.getCategories';
import getProducts from '@salesforce/apex/PwPLPController.getProducts';
import getConfiguratorContext from '@salesforce/apex/PwPLPController.getConfiguratorContext';

const PAGE_SIZE = 24;
const CONFIGURATOR_FLOW = 'Cfg_Custom_Configurator_Flow';

function messageFor(error) {
    return error?.body?.message || error?.message || 'An unexpected error occurred. Contact your Salesforce administrator.';
}

function imageUrl(value) {
    if (!value) {
        return undefined;
    }
    if (/^https:\/\//i.test(value) || /^\/(?!\/)/.test(value)) {
        return value;
    }
    return undefined;
}

export default class PwPLPContainer extends LightningElement {
    @api quoteId;
    configuratorFlow = CONFIGURATOR_FLOW;
    configuratorInputs;
    configuringProduct;
    launchingProductId;
    configureError;
    configuratorError;
    configuratorNotice;
    pendingFocus;
    catalogs = [];
    categories = [];
    products = [];
    selectedCatalog;
    selectedCategory;
    searchTerm = '';
    error;
    loading = false;
    hasMore = false;
    guidedOpen = true;
    catalogRequest = 0;
    productRequest = 0;
    configureRequest = 0;
    searchTimer;

    connectedCallback() {
        this.loadCatalogs();
    }

    renderedCallback() {
        if (!this.pendingFocus) {
            return;
        }
        if (this.pendingFocus === '[data-id="back-to-catalog"]') {
            // eslint-disable-next-line no-console
            console.log('[Configure] Flow view rendered; lightning-flow present:', Boolean(this.template.querySelector('lightning-flow')));
        }
        const target = this.template.querySelector(this.pendingFocus);
        if (target) {
            this.pendingFocus = undefined;
            target.focus();
        }
    }

    disconnectedCallback() {
        clearTimeout(this.searchTimer);
        this.catalogRequest += 1;
        this.productRequest += 1;
        this.configureRequest += 1;
        this.launchingProductId = undefined;
    }

    get catalogOptions() {
        return this.catalogs.map((catalog) => ({ label: catalog.Name, value: catalog.Id }));
    }

    get categoryOptions() {
        const children = new Map();
        const ids = new Set(this.categories.map((category) => category.Id));
        this.categories.forEach((category) => {
            const parent = ids.has(category.ParentCategoryId) ? category.ParentCategoryId : null;
            if (!children.has(parent)) {
                children.set(parent, []);
            }
            children.get(parent).push(category);
        });
        const items = [{ label: 'All categories', value: 'all' }];
        const visited = new Set();
        const visit = (parent, path) => {
            (children.get(parent) || []).forEach((category) => {
                if (visited.has(category.Id)) {
                    return;
                }
                visited.add(category.Id);
                const label = path ? `${path} / ${category.Name}` : category.Name;
                items.push({ label, value: category.Id });
                visit(category.Id, label);
            });
        };
        visit(null, '');
        return items;
    }

    get categoryValue() {
        return this.selectedCategory || 'all';
    }

    get selectedCategoryLabel() {
        return this.categoryOptions.find((option) => option.value === this.categoryValue)?.label || 'All categories';
    }

    get layoutClass() {
        return this.guidedOpen ? 'catalog-layout' : 'catalog-layout catalog-layout_collapsed';
    }

    get guidedHidden() {
        return !this.guidedOpen;
    }

    get guidedToggleLabel() {
        return this.guidedOpen ? 'Hide Guided Selling' : 'Show Guided Selling';
    }

    get guidedToggleIcon() {
        return this.guidedOpen ? 'utility:chevronleft' : 'utility:chevronright';
    }

    get isConfiguring() {
        return Boolean(this.configuratorInputs);
    }

    get isLaunching() {
        return Boolean(this.launchingProductId);
    }

    get canConfigure() {
        return Boolean(this.quoteId);
    }

    get productCards() {
        return this.products.map((product) => ({
            ...product,
            configureLabel: `Configure ${product.name}`,
            configureDisabled: this.isLaunching || !this.canConfigure,
            launching: product.id === this.launchingProductId
        }));
    }

    get hasProducts() {
        return this.products.length > 0;
    }

    get resultAnnouncement() {
        if (!this.hasProducts) {
            return '';
        }
        const noun = this.products.length === 1 ? 'product' : 'products';
        return `${this.products.length} ${noun} shown${this.hasMore ? ' (more available)' : ''}`;
    }

    get showEmpty() {
        return !this.loading && !this.error && this.selectedCatalog && !this.hasProducts;
    }

    get showNoCatalogs() {
        return !this.loading && !this.error && this.catalogs.length === 0;
    }

    async loadCatalogs() {
        const request = ++this.catalogRequest;
        this.loading = true;
        this.error = undefined;
        try {
            const catalogs = await getCatalogs();
            if (request !== this.catalogRequest) {
                return;
            }
            this.catalogs = catalogs;
            if (this.catalogs.length) {
                this.selectedCatalog = this.catalogs[0].Id;
                await this.loadCategoryAndProducts();
            } else {
                this.loading = false;
            }
        } catch (error) {
            if (request === this.catalogRequest) {
                this.loading = false;
                this.error = `Unable to load catalogs: ${messageFor(error)}`;
            }
        }
    }

    async loadCategoryAndProducts() {
        const request = ++this.catalogRequest;
        this.productRequest += 1;
        this.loading = true;
        this.error = undefined;
        this.categories = [];
        this.products = [];
        this.hasMore = false;
        try {
            const categories = await getCategories({ catalogId: this.selectedCatalog });
            if (request !== this.catalogRequest) {
                return;
            }
            this.categories = categories;
            await this.loadProducts();
        } catch (error) {
            if (request === this.catalogRequest) {
                this.loading = false;
                this.error = `Unable to load categories: ${messageFor(error)}`;
            }
        }
    }

    async loadProducts(append = false) {
        const request = ++this.productRequest;
        const last = append ? this.products[this.products.length - 1] : undefined;
        this.loading = true;
        this.error = undefined;
        if (!append) {
            this.products = [];
            this.hasMore = false;
        }
        try {
            const records = await getProducts({
                catalogId: this.selectedCatalog,
                categoryId: this.selectedCategory || null,
                searchTerm: this.searchTerm,
                afterName: last?.name || null,
                afterId: last?.id || null
            });
            if (request !== this.productRequest) {
                return;
            }
            this.hasMore = records.length > PAGE_SIZE;
            const next = records.slice(0, PAGE_SIZE).map((product) => ({
                id: product.Id,
                name: product.Name,
                description: product.Description,
                image: imageUrl(product.DisplayUrl),
                configurable: product.IsConfigurable === true
            }));
            this.products = append ? [...this.products, ...next] : next;
        } catch (error) {
            if (request === this.productRequest) {
                this.error = `Unable to load products: ${messageFor(error)}`;
            }
        } finally {
            if (request === this.productRequest) {
                this.loading = false;
            }
        }
    }

    handleCatalogChange(event) {
        clearTimeout(this.searchTimer);
        this.selectedCatalog = event.detail.value;
        this.selectedCategory = undefined;
        this.loadCategoryAndProducts();
    }

    handleCategoryChange(event) {
        clearTimeout(this.searchTimer);
        this.selectedCategory = event.detail.value === 'all' ? undefined : event.detail.value;
        this.loadProducts();
    }

    handleGuidedToggle() {
        this.guidedOpen = !this.guidedOpen;
    }

    handleSearch(event) {
        this.searchTerm = event.target.value || '';
        clearTimeout(this.searchTimer);
        this.productRequest += 1;
        this.loading = true;
        // Debounce name searches while the user is typing.
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.searchTimer = setTimeout(() => this.loadProducts(), 300);
    }

    handleLoadMore() {
        this.loadProducts(true);
    }

    async handleConfigure(event) {
        // eslint-disable-next-line no-console
        console.log('[Configure] Click received', {
            launching: this.isLaunching,
            configuring: this.isConfiguring,
            hasQuote: this.canConfigure
        });
        if (this.isLaunching || this.isConfiguring || !this.canConfigure) {
            // eslint-disable-next-line no-console
            console.warn('[Configure] Launch blocked by current state.');
            return;
        }
        const product = this.products.find((item) => item.id === event.currentTarget.dataset.id);
        if (!product) {
            // eslint-disable-next-line no-console
            console.warn('[Configure] Selected product was not found in the catalog.');
            return;
        }
        this.launchingProductId = product.id;
        const request = ++this.configureRequest;
        this.configureError = undefined;
        this.configuratorNotice = undefined;
        try {
            // eslint-disable-next-line no-console
            console.log('[Configure] Requesting configurator context.');
            const context = await getConfiguratorContext({ quoteId: this.quoteId, productId: product.id });
            // eslint-disable-next-line no-console
            console.log('[Configure] Context request succeeded.');
            if (request !== this.configureRequest) {
                // eslint-disable-next-line no-console
                console.warn('[Configure] Discarded a stale launch response.');
                return;
            }
            this.configuringProduct = product;
            this.configuratorError = undefined;
            this.configuratorInputs = [{ name: 'configuratorContext', type: 'Apex', value: context }];
            this.pendingFocus = '[data-id="back-to-catalog"]';
            // eslint-disable-next-line no-console
            console.log('[Configure] Flow inputs set; waiting for the flow view to render.');
        } catch (error) {
            if (request === this.configureRequest) {
                // eslint-disable-next-line no-console
                console.error('[Configure] Context request or flow setup failed; see the catalog error.');
                this.configureError = `Unable to configure ${product.name}: ${messageFor(error)}`;
            }
        } finally {
            if (request === this.configureRequest) {
                this.launchingProductId = undefined;
            }
        }
    }

    handleConfiguratorStatus(event) {
        const status = event.detail.status;
        // eslint-disable-next-line no-console
        console.log('[Configure] Flow status:', status);
        if (status === 'FINISHED' || status === 'FINISHED_SCREEN') {
            this.closeConfigurator(`Configuration for ${this.configuringProduct.name} finished.`);
        } else if (status === 'ERROR') {
            this.configuratorError = 'The configurator could not be started or completed. Return to the catalog and try again, or contact your Salesforce administrator.';
        }
    }

    handleBackToCatalog() {
        this.closeConfigurator();
    }

    closeConfigurator(notice) {
        const productId = this.configuringProduct?.id;
        this.configuratorInputs = undefined;
        this.configuringProduct = undefined;
        this.configuratorError = undefined;
        this.configuratorNotice = notice;
        this.pendingFocus = productId ? `button[data-id="${productId}"]` : undefined;
    }

    handleImageError(event) {
        const id = event.currentTarget.dataset.id;
        this.products = this.products.map((product) => (
            product.id === id ? { ...product, image: undefined } : product
        ));
    }
}
