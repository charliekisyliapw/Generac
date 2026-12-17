import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getCatalogs from '@salesforce/apex/PwPLPController.getCatalogs';
import getCategories from '@salesforce/apex/PwPLPController.getCategories';
import getProducts from '@salesforce/apex/PwPLPController.getProducts';
import getConfiguratorContext from '@salesforce/apex/PwPLPController.getConfiguratorContext';
import getGuidedAttributeDefaults from '@salesforce/apex/PwPLPController.getGuidedAttributeDefaults';
import saveConfiguration from '@salesforce/apex/PwPLPController.saveConfiguration';
import getGuidedQuestions from '@salesforce/apex/PwPLPController.getGuidedQuestions';
import saveGuidedSellingResponses from '@salesforce/apex/PwPLPController.saveGuidedSellingResponses';
import getQuoteLines from '@salesforce/apex/PwPLPController.getQuoteLines';

const PAGE_SIZE = 24;
const CONFIGURATOR_FLOW = 'Cfg_Custom_Configurator_Flow';
const INPUT_TYPES = {
    Checkbox: 'checkbox',
    Currency: 'number',
    Date: 'date',
    DateTime: 'datetime',
    Decimal: 'number',
    Email: 'email',
    Integer: 'number',
    Telephone: 'tel',
    Text: 'text',
    Time: 'time',
    URL: 'url'
};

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

export default class PwPLPContainer extends NavigationMixin(LightningElement) {
    _quoteId;
    _connected = false;
    @api
    get quoteId() {
        return this._quoteId;
    }
    set quoteId(value) {
        if (value === this._quoteId) return;
        this._quoteId = value;
        this.quoteLinesRequest += 1;
        this.quoteSummary = undefined;
        this.quoteLinesError = undefined;
        this.quoteLinesOpen = false;
        if (this._connected) this.loadQuoteLines();
    }
    _defaultCatalogId;

    @api
    get defaultCatalogId() {
        return this._defaultCatalogId;
    }

    set defaultCatalogId(value) {
        if (value === this._defaultCatalogId) {
            return;
        }
        this._defaultCatalogId = value;
        if (!value && this.catalogs.length && !this.selectedCatalog) {
            this.selectedCatalog = this.catalogs[0].Id;
            this.selectedCategory = undefined;
            this.loadCategoryAndProducts();
            return;
        }
        if (value && this.catalogs.length) {
            const catalog = this.findDefaultCatalog();
            if (!catalog) {
                this.catalogRequest += 1;
                this.productRequest += 1;
                this.selectedCatalog = undefined;
                this.categories = [];
                this.products = [];
                this.loading = false;
                this.error = 'The default catalog is unavailable.';
            } else if (catalog.Id !== this.selectedCatalog || this.error) {
                this.selectedCatalog = catalog.Id;
                this.selectedCategory = undefined;
                this.loadCategoryAndProducts();
            }
        }
    }

    guidedQuestions = [];
    guidedAnswers = {};
    guidedError;
    guidedLoading = false;
    guidedRequest = 0;
    configuratorFlow = CONFIGURATOR_FLOW;
    configuratorInputs;
    configuringProduct;
    launchingProductId;
    configureError;
    configuratorError;
    configuratorNotice;
    savePending = false;
    saveAttempted = false;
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
    quoteSummary;
    quoteLinesOpen = false;
    quoteLinesLoading = false;
    quoteLinesError;
    quoteLinesRequest = 0;

    connectedCallback() {
        this._connected = true;
        this.loadCatalogs();
        this.loadGuidedQuestions();
        this.loadQuoteLines();
    }

    renderedCallback() {
        if (!this.pendingFocus) {
            return;
        }
        const target = this.template.querySelector(this.pendingFocus);
        if (target) {
            this.pendingFocus = undefined;
            target.focus();
        }
    }

    disconnectedCallback() {
        this._connected = false;
        clearTimeout(this.searchTimer);
        this.catalogRequest += 1;
        this.productRequest += 1;
        this.configureRequest += 1;
        this.guidedRequest += 1;
        this.quoteLinesRequest += 1;
        this.launchingProductId = undefined;
    }

    get quoteLinesLabel() {
        return this.quoteSummary
            ? `View Quote Lines (${this.quoteSummary.lines.length})`
            : 'View Quote Lines';
    }

    get canNotConfigure() {
        return !this.quoteId;
    }

    get hasQuoteLines() {
        return Boolean(this.quoteSummary?.lines.length);
    }

    async loadQuoteLines() {
        const request = ++this.quoteLinesRequest;
        if (!this.quoteId) {
            this.quoteLinesLoading = false;
            return;
        }
        this.quoteLinesLoading = true;
        this.quoteLinesError = undefined;
        try {
            const summary = await getQuoteLines({ quoteId: this.quoteId });
            if (request === this.quoteLinesRequest) this.quoteSummary = summary;
        } catch (error) {
            if (request === this.quoteLinesRequest) {
                this.quoteSummary = undefined;
                this.quoteLinesError = `Unable to load quote lines: ${messageFor(error)}`;
            }
        } finally {
            if (request === this.quoteLinesRequest) this.quoteLinesLoading = false;
        }
    }

    handleQuoteLinesToggle() {
        if (this.quoteLinesOpen) {
            this.closeQuoteLines();
        } else {
            this.quoteLinesOpen = true;
            this.pendingFocus = '[data-id="close-quote-lines"]';
            this.loadQuoteLines();
        }
    }

    closeQuoteLines() {
        this.quoteLinesOpen = false;
        this.pendingFocus = '[data-id="quote-lines-toggle"]';
    }

    handleQuoteLinesKeydown(event) {
        if (event.key === 'Escape') this.closeQuoteLines();
    }

    handleGoToQuote() {
        if (!this.quoteId) return;
        this[NavigationMixin.Navigate]({
            type: 'standard__recordPage',
            attributes: {
                recordId: this.quoteId,
                objectApiName: 'Quote',
                actionName: 'view'
            }
        });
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

    get guidedEmpty() {
        return !this.guidedLoading && !this.guidedError && !this.guidedQuestions.length;
    }

    get hasGuidedQuestions() {
        return this.guidedQuestions.length > 0;
    }

    get guidedGroups() {
        const groups = new Map();
        this.guidedQuestions.forEach((question) => {
            const category = question.category || 'Other';
            if (!groups.has(category)) {
                groups.set(category, []);
            }
            const type = question.dataType;
            const inputType = INPUT_TYPES[type];
            const options = (question.options || []).map((value) => ({ label: value, value }));
            const answer = this.guidedAnswers[question.id];
            const helpText = question.helpText && question.helpText.trim() ? question.helpText : undefined;
            const answerOptions = options.map((option) => ({
                ...option,
                helpText: question.answerHelp?.[option.value]?.trim() ? question.answerHelp[option.value] : undefined,
                checked: Array.isArray(answer) && answer.includes(option.value)
            }));
            groups.get(category).push({
                ...question,
                helpText,
                groupVariant: helpText ? 'label-hidden' : 'standard',
                inputType,
                step: type === 'Integer' ? '1' : (inputType === 'number' ? 'any' : undefined),
                isInput: Boolean(inputType),
                isTextarea: type === 'TextArea',
                isSelect: type === 'Select' && options.length > 0,
                isRadio: (type === 'Radio' || type === 'RadioGroup') && options.length > 0,
                isMulti: type === 'Multiselect' && options.length > 0,
                hasAnswerHelp: type === 'Multiselect' && answerOptions.some((option) => option.helpText),
                answerOptions,
                options: type === 'Select' ? [{ label: 'Clear selection', value: '' }, ...options] : options,
                value: type === 'Multiselect' ? (answer || []) : (type === 'Select' ? (answer || '') : answer),
                checked: answer === true
            });
        });
        return Array.from(groups, ([category, questions]) => ({ category, questions }));
    }

    async loadGuidedQuestions() {
        const request = ++this.guidedRequest;
        this.guidedLoading = true;
        this.guidedError = undefined;
        try {
            const questions = await getGuidedQuestions();
            if (request === this.guidedRequest) {
                if (!Array.isArray(questions)) {
                    throw new Error('The server returned an invalid question list.');
                }
                this.guidedQuestions = questions;
            }
        } catch (error) {
            if (request === this.guidedRequest) {
                this.guidedQuestions = [];
                this.guidedError = `Unable to load guided selling questions: ${messageFor(error)}`;
            }
        } finally {
            if (request === this.guidedRequest) {
                this.guidedLoading = false;
            }
        }
    }

    handleGuidedAnswer(event) {
        const id = event.target.dataset.questionId;
        const value = event.target.dataset.kind === 'checkbox'
            ? event.target.checked
            : (event.detail?.value ?? event.target.value);
        this.setGuidedAnswer(id, value);
    }

    handleGuidedOptionChange(event) {
        const id = event.target.dataset.questionId;
        const selected = new Set(this.guidedAnswers[id] || []);
        if (event.target.checked) {
            selected.add(event.target.dataset.answer);
        } else {
            selected.delete(event.target.dataset.answer);
        }
        const question = this.guidedQuestions.find((item) => item.id === id);
        this.setGuidedAnswer(id, question.options.filter((option) => selected.has(option)));
    }

    setGuidedAnswer(id, value) {
        const answers = { ...this.guidedAnswers };
        if (value === '' || value == null || (Array.isArray(value) && !value.length)) {
            delete answers[id];
        } else {
            answers[id] = value;
        }
        this.guidedAnswers = answers;
        this.refreshGuidedProducts();
    }

    handleClearGuidedAnswers() {
        this.guidedAnswers = {};
        this.refreshGuidedProducts();
    }

    refreshGuidedProducts() {
        clearTimeout(this.searchTimer);
        if (this.selectedCatalog) {
            this.loadProducts();
        }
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

    findDefaultCatalog() {
        return this.catalogs.find((catalog) =>
            catalog.Id === this.defaultCatalogId ||
            (this.defaultCatalogId?.length === 15 && catalog.Id.slice(0, 15) === this.defaultCatalogId)
        );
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
            if (this.defaultCatalogId && !this.findDefaultCatalog()) {
                throw new Error('The default catalog is unavailable.');
            }
            if (this.catalogs.length) {
                this.selectedCatalog = this.defaultCatalogId ? this.findDefaultCatalog().Id : this.catalogs[0].Id;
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
                afterId: last?.id || null,
                answersJson: JSON.stringify(this.guidedAnswers)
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
        this.pendingFocus = '.guided-toggle';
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
        const answersJson = JSON.stringify(this.guidedAnswers);
        this.configureError = undefined;
        this.configuratorNotice = undefined;
        try {
            const defaults = await getGuidedAttributeDefaults({
                productId: product.id,
                answersJson
            });
            if (!Array.isArray(defaults)) {
                throw new Error('The server returned invalid attribute assignments.');
            }
            if (request !== this.configureRequest) return;
            const context = await getConfiguratorContext({ quoteId: this.quoteId, productId: product.id });
            if (request !== this.configureRequest) {
                // eslint-disable-next-line no-console
                console.warn('[Configure] Discarded a stale launch response.');
                return;
            }
            this.configuringProduct = product;
            this.configuratorError = undefined;
            this.savePending = false;
            this.saveAttempted = false;
            this.configuratorInputs = [{ name: 'configuratorContext', type: 'Apex', value: context }];
            if (defaults.length) {
                this.configuratorInputs = [
                    ...this.configuratorInputs,
                    { name: 'GuidedSellingResponses', type: 'String', value: JSON.stringify({ rootId: context.transactionLineId, defaults }) }
                ];
            }
            this.pendingFocus = '[data-id="back-to-catalog"]';
            if (answersJson !== '{}') {
                saveGuidedSellingResponses({ answersJson }).catch((error) => {
                    this.dispatchEvent(new ShowToastEvent({
                        title: 'Guided selling answers were not saved',
                        message: messageFor(error),
                        variant: 'warning'
                    }));
                });
            }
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
        if (status === 'FINISHED' || status === 'FINISHED_SCREEN') {
            if (!this.savePending) {
                this.closeConfigurator();
            }
        } else if (status === 'ERROR') {
            this.configuratorError = 'The configurator could not be started or completed. Return to the catalog and try again, or contact your Salesforce administrator.';
        }
    }

    async handleConfiguratorSave(event) {
        event.stopPropagation();
        if (this.saveAttempted || this.savePending) {
            return;
        }
        const detail = event.detail;
        const context = this.configuratorInputs?.[0]?.value;
        const transaction = detail?.transactionContext?.SalesTransaction;
        if (!detail?.transactionContextId || !context?.transactionLineId ||
            transaction?.length !== 1 || transaction[0].id !== this.quoteId) {
            this.configuratorError = 'The configuration session does not match this quote. Return to the catalog and try again.';
            return;
        }
        this.saveAttempted = true;
        this.savePending = true;
        this.configuratorError = undefined;
        try {
            const error = await saveConfiguration({
                quoteId: this.quoteId,
                contextId: detail.transactionContextId,
                rootReference: context.transactionLineId
            });
            if (error) {
                this.configuratorError = error;
            } else {
                this.closeConfigurator(`Configuration for ${this.configuringProduct.name} saved.`);
            }
        } catch (error) {
            this.configuratorError = `Save could not be confirmed: ${messageFor(error)} Check the quote before trying again.`;
        } finally {
            this.savePending = false;
        }
    }

    handleBackToCatalog() {
        if (!this.savePending) {
            this.closeConfigurator();
        }
    }

    closeConfigurator(notice) {
        const productId = this.configuringProduct?.id;
        this.configuratorInputs = undefined;
        this.configuringProduct = undefined;
        this.configuratorError = undefined;
        this.configuratorNotice = notice;
        this.pendingFocus = productId ? `button[data-id="${productId}"]` : undefined;
        this.loadQuoteLines();
    }

    handleImageError(event) {
        const id = event.currentTarget.dataset.id;
        this.products = this.products.map((product) => (
            product.id === id ? { ...product, image: undefined } : product
        ));
    }
}