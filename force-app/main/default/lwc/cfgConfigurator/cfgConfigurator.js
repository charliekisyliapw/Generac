import { LightningElement, api, wire } from 'lwc';
import { MessageContext, publish } from 'lightning/messageService';
import { FlowAttributeChangeEvent } from 'lightning/flowSupport';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import CONFIGR_CHANNEL from '@salesforce/messageChannel/lightning__productConfigurator_notification';
import getLayoutForProduct from '@salesforce/apex/CfgRuntimeController.getLayoutForProduct';
import getLayoutTree from '@salesforce/apex/CfgLayoutService.getLayoutTree';
import getLinkedProductSetup from '@salesforce/apex/CfgRuntimeController.getLinkedProductSetup';
import CfgLinkedModal from 'c/cfgLinkedModal';
import { buildLayoutTree, buildRuntimeModel, applyPendingValues, defaultLayoutFor, clone, ref, unref, CfgMemo } from 'c/cfgModel';

// Space left below the footer for the scrolling container's own bottom padding. The footer
// paints its background down over it, so a generous value just looks like footer padding.
const BOTTOM_ALLOWANCE = 24;

/**
 * Run-time configurator. Sits in a configuration flow next to the standard RCA Data Manager
 * (runtime_industries_cfg:dataManager), receives its outputs as inputs, renders the layout
 * resolved for the product and sends every change back through the configurator message
 * channel, exactly like Salesforce's documented third-party configurator UI pattern.
 */
export default class CfgConfigurator extends LightningElement {
    // Diagnostics: warn if this component keeps re-rendering (render-loop detection).
    _renderCount = 0;
    renderedCallback() {
        if (!this._measured && !this.isDesignTime) {
            this._measured = true;
            // Measure after the modal has finished opening, then once more once content settles.
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => this.measureViewport(), 300);
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => this.measureViewport(true), 1500);
        }
        this._renderCount += 1;
        if (this._renderCount === 25 || this._renderCount === 100 || this._renderCount % 1000 === 0) {
            // eslint-disable-next-line no-console
            console.warn('[cfg] CfgConfigurator rendered ' + this._renderCount + ' times', this.node ? this.node.key : this.element ? this.element.key : this.attribute ? this.attribute.id : '');
        }
    }

    // ---- Data Manager / context inputs (same names as the standard components)
    @api transactionLineId;
    @api currentTransactionLineId;
    @api transactionId;
    @api addedNodes;
    @api parentName;
    @api origin;
    @api optionGroups;
    @api summary;
    @api navigationRoute;
    @api currencyCode;
    @api transactionRecord;
    @api isDesignTime;
    @api headerTitle;
    @api isConfiguratorDisabled;
    @api isApiInProgress;
    @api salesTransactionItems;
    @api contextId;
    @api layoutId;
    // ---- outputs
    _linkedResultsJson;
    _saveRequested = false;
    // Output properties need setters too: the flow runtime may hand stored output values
    // back to the component when it re-renders the screen.
    @api
    get linkedResultsJson() {
        return this._linkedResultsJson;
    }
    set linkedResultsJson(v) {
        this._linkedResultsJson = v;
    }
    @api
    get saveRequested() {
        return this._saveRequested;
    }
    set saveRequested(v) {
        this._saveRequested = !!v;
    }

    _header;
    _attributeCategories;
    _messages;
    pending = {};
    layout; // CfgRef of the loaded layout tree (unproxied)
    _memo = new CfgMemo(); // memoised models; not reactive
    layoutProductId;
    layoutLoading = false;
    layoutError;
    linkedResults = {};
    @wire(MessageContext) messageContext;

    // Inputs whose arrival means RCA has answered: drop optimistic values then.
    @api
    get header() {
        return this._header;
    }
    set header(v) {
        this._header = v;
        this.clearPending();
        this.ensureLayout();
    }
    @api
    get attributeCategories() {
        return this._attributeCategories;
    }
    set attributeCategories(v) {
        this._attributeCategories = v;
        this.clearPending();
    }
    @api
    get messages() {
        return this._messages;
    }
    set messages(v) {
        this._messages = v;
    }

    connectedCallback() {
        this.ensureLayout();
        this._onResize = () => this.measureViewport();
        window.addEventListener('resize', this._onResize);
    }
    disconnectedCallback() {
        window.removeEventListener('resize', this._onResize);
    }

    // ------------------------------------------------------------ fitting to the window

    // The configurator runs inside a flow screen, usually in a modal whose body scrolls.
    // A sticky footer inside that scroller stops short of the modal's edge and bounces with
    // overscroll, so instead the component sizes itself to the visible part of the scrolling
    // container and scrolls its own body; the footer is then a plain flex row at the bottom.
    // Lightning's security layer hides the surrounding DOM, so the container is measured
    // through our own elements: scrolling a marker into view and reading where it lands.
    // All scrolling happens within one frame and is undone, so nothing visibly moves.
    viewStyle = '';
    contained = false;
    _measured = false;
    _measuring = false;
    _fitHeight = 0;
    showProbe = false;

    get el() {
        return {
            root: this.template.querySelector('.cfg-runtime'),
            top: this.template.querySelector('.cfg-mark_top'),
            bottom: this.template.querySelector('.cfg-mark_bottom'),
            end: this.template.querySelector('.cfg-mark_end')
        };
    }
    scrollTo(marker, block) {
        if (marker && marker.scrollIntoView) marker.scrollIntoView({ block, inline: 'nearest' });
    }
    measureViewport(capture) {
        if (this._measuring || this.isDesignTime) return;
        if (!this.template.querySelector('.cfg-runtime')) return;
        this._measuring = true;
        this.showProbe = true; // renders a marker 300vh down
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const diag = {};
            try {
                const { root, top, end } = this.el;
                const origTop = root.getBoundingClientRect().top;
                // Scroll the far marker to the bottom of the visible area: where it lands is
                // the bottom edge of whichever container clips us.
                this.scrollTo(end, 'end');
                const visBottom = Math.min(end.getBoundingClientRect().bottom, window.innerHeight);
                // Back to the top.
                this.scrollTo(top, 'start');
                const topNow = root.getBoundingClientRect().top;
                Object.assign(diag, { vh: window.innerHeight, origTop, visBottom, topNow });
                this.showProbe = false;
                this._measuring = false;
                this.applyFit(Math.floor(visBottom - topNow));
                // Once laid out at that height, trim whatever padding below us still lets the
                // outer container scroll (that is what bounces).
                // eslint-disable-next-line @lwc/lwc/no-async-operation
                setTimeout(() => this.trimOverflow(diag, capture), 60);
            } catch (e) {
                diag.error = String(e && e.message);
                this.showProbe = false;
                this._measuring = false;
            }
        });
    }
    trimOverflow(diag, capture) {
        try {
            const { root, top, bottom } = this.el;
            if (this.contained && root && bottom) {
                const t0 = root.getBoundingClientRect().top;
                // Ask for our bottom edge at the top of the view: the container can only scroll
                // as far as its overflow, so the distance moved is exactly the excess.
                this.scrollTo(bottom, 'start');
                const excess = Math.round(t0 - root.getBoundingClientRect().top);
                this.scrollTo(top, 'start');
                diag.excess = excess;
                if (excess > 0) this.applyFit(this._fitHeight - excess);
            }
        } catch (e) {
            diag.trimError = String(e && e.message);
        }
        diag.height = this._fitHeight;
        diag.contained = this.contained;
    }
    applyFit(height) {
        let style;
        let contained = false;
        if (height >= 320) {
            contained = true;
            this._fitHeight = height;
            style =
                `height:${height}px;` +
                // pinned sections stick inside .cfg-body: its height is ours minus the footer
                `--cfg-pin-top:0px;--cfg-footer-height:0px;--cfg-view-height:calc(${height}px - 4.25rem);`;
        } else {
            style = '--cfg-footer-height:3.5rem;';
        }
        if (style !== this.viewStyle) this.viewStyle = style;
        if (contained !== this.contained) this.contained = contained;
    }
    get runtimeClass() {
        return 'cfg-runtime' + (this.contained ? ' cfg-runtime_contained' : '');
    }
    // ------------------------------------------------------------ model

    clearPending() {
        // Only touch the tracked field when there is something to clear, so repeated input
        // updates from the flow don't trigger extra renders.
        if (Object.keys(this.pending).length) this.pending = {};
    }

    // The Data Manager payload is large (hundreds of KB), so the model is rebuilt only when
    // one of its inputs actually changes, not on every getter access.
    get baseModel() {
        const memo = this._memo;
        const lineId = this.currentTransactionLineId || this.transactionLineId;
        const key = [this._header, this._attributeCategories, this.optionGroups, this.summary, this._messages, this.salesTransactionItems, this.currencyCode, lineId, this.headerTitle];
        if (memo.baseModel && key.every((k, i) => k === memo.baseKey[i])) return memo.baseModel;
        memo.baseKey = key;
        // clone() copies the result out of the flow's proxies so it can be handed down raw.
        memo.baseModel = clone(
            buildRuntimeModel({
                header: this._header,
                attributeCategories: this._attributeCategories,
                optionGroups: this.optionGroups,
                summary: this.summary,
                messages: this._messages,
                salesTransactionItems: this.salesTransactionItems,
                currencyCode: this.currencyCode,
                transactionLineId: lineId,
                headerTitle: this.headerTitle
            })
        );
        return memo.baseModel;
    }


    get model() {
        const memo = this._memo;
        const base = this.baseModel;
        const key = [base, this.pending, this.linkedResults];
        if (memo.model && key.every((k, i) => k === memo.modelKey[i])) return memo.model;
        memo.modelKey = key;
        memo.model = { ...applyPendingValues(base, clone(this.pending)), linkedResults: clone(this.linkedResults) };
        return memo.model;
    }
    get modelRef() {
        return ref(this.model);
    }

    get productId() {
        const h = this._header || {};
        if (h.id) return h.id;
        const items = this.salesTransactionItems || [];
        const lineId = this.currentTransactionLineId || this.transactionLineId;
        const line = items.find((i) => i.id === lineId) || items[0];
        return line ? line.productId || line.product || line.Product2Id || null : null;
    }

    async ensureLayout() {
        const productId = this.productId;
        const want = this.layoutId || productId;
        if (!want || want === this.layoutProductId || this.layoutLoading) return;
        this.layoutLoading = true;
        this.layoutProductId = want;
        try {
            const flat = this.layoutId ? await getLayoutTree({ layoutId: this.layoutId }) : await getLayoutForProduct({ productId });
            this.layout = flat ? ref(clone(buildLayoutTree(flat))) : null;
            this.layoutError = null;
        } catch (e) {
            this.layoutError = this.errorText(e);
            this.layout = null;
        } finally {
            this.layoutLoading = false;
        }
    }

    get effectiveLayout() {
        if (this.layout) return unref(this.layout);
        const memo = this._memo;
        const base = this.baseModel;
        if (memo.defaultLayoutFor !== base) {
            memo.defaultLayoutFor = base;
            memo.defaultLayout = defaultLayoutFor(base);
        }
        return memo.defaultLayout;
    }
    get layoutRef() {
        return ref(this.effectiveLayout);
    }
    get layoutSettings() {
        return this.effectiveLayout.settings || {};
    }
    get showMessages() {
        return this.layoutSettings.showMessages !== false && this.messageRows.length > 0;
    }
    get messageRows() {
        return (this.model.messages || []).map((m, i) => ({
            key: 'm' + i,
            text: m.text,
            cls: 'slds-notify slds-notify_alert cfg-msg ' + (m.severity === 'error' ? 'slds-alert_error' : m.severity === 'warning' ? 'slds-alert_warning' : 'slds-alert_offline cfg-msg_info'),
            icon: m.severity === 'error' ? 'utility:error' : m.severity === 'warning' ? 'utility:warning' : 'utility:info'
        }));
    }
    get disabled() {
        return !!this.isConfiguratorDisabled || !!this.isDesignTime;
    }
    // Still loading: Data Manager hasn't delivered the configuration yet, the layout is
    // loading, or a configuration update is in flight.
    get initialising() {
        return !this._header && !this._attributeCategories;
    }
    get busy() {
        return !!this.isApiInProgress || this.layoutLoading || (this.initialising && !this.isDesignTime);
    }
    get busyLabel() {
        return this.initialising || this.layoutLoading ? 'Loading configuration…' : 'Updating configuration…';
    }
    get hasErrors() {
        return !this.model.isValid;
    }
    get showFooter() {
        return !this.isDesignTime;
    }
    get showSave() {
        return this.layoutSettings.showSaveButton !== false && !this.isDesignTime;
    }
    get saveLabel() {
        return this.layoutSettings.saveButtonLabel || 'Save';
    }
    get saveDisabled() {
        return this.busy || this.disabled || this.hasErrors;
    }

    // ------------------------------------------------------------ changes -> RCA

    handleChange(e) {
        e.stopPropagation();
        const changes = (e.detail && e.detail.changes) || [];
        if (!changes.length) return;
        const key = this.model.rootKey || [this.currentTransactionLineId || this.transactionLineId];
        const pending = { ...this.pending };
        const data = changes.map((c) => {
            pending[c.attributeId] = { value: c.value, picklistValueId: c.picklistValueId || null };
            return { key, field: 'AttributeField', attributeId: c.attributeId, value: c.picklistValueId || c.value };
        });
        this.pending = pending;
        publish(this.messageContext, CONFIGR_CHANNEL, { action: 'valueChanged', data });
    }

    // ------------------------------------------------------------ linked products

    async handleAction(e) {
        e.stopPropagation();
        const d = e.detail || {};
        if (d.type !== 'linkedProduct' || !d.productId) return;
        try {
            const setup = await getLinkedProductSetup({ transactionId: this.transactionId, productId: d.productId });
            if (!setup.flowApiName) throw new Error('No configuration flow is assigned to ' + setup.productName + '.');
            const quantity = (d.settings && d.settings.quantity) || 1;
            // Same shape RCA uses when a product is added from the catalog: a new line with a
            // temporary "ref_" id, configured in its own Data Manager session in the modal.
            const refId = 'ref_' + this.uuid();
            const context = {
                transactionId: this.transactionId,
                transactionLineId: refId,
                parentName: this.parentName,
                origin: this.origin,
                addedNodes: [
                    {
                        businessObjectType: setup.businessObjectType,
                        id: refId,
                        product: setup.productId,
                        productBasedOn: setup.productBasedOn,
                        productCode: setup.productCode,
                        productName: setup.productName,
                        pricebookEntry: setup.pricebookEntryId,
                        productSellingModel: setup.productSellingModelId,
                        sellingModelType: setup.sellingModelType,
                        unitPrice: setup.unitPrice || 0,
                        quantity
                    }
                ]
            };
            const result = await CfgLinkedModal.open({
                size: 'large',
                label: d.label || setup.productName,
                flowApiName: setup.flowApiName,
                inputVariables: [{ name: 'configuratorContext', type: 'Apex', value: context }]
            });
            if (result && result.status === 'finished') {
                this.linkedResults = {
                    ...this.linkedResults,
                    [d.elementKey]: { productId: setup.productId, productName: setup.productName, quantity, summary: setup.productName + ' configured', outputVariables: result.outputVariables || [] }
                };
                const json = JSON.stringify(this.linkedResults);
                this._linkedResultsJson = json;
                this.dispatchEvent(new FlowAttributeChangeEvent('linkedResultsJson', json));
            }
        } catch (err) {
            this.dispatchEvent(new ShowToastEvent({ title: 'Could not open linked product', message: this.errorText(err), variant: 'error' }));
        }
    }

    // ------------------------------------------------------------ save

    handleSave() {
        // Same message the standard footer sends: Data Manager saves the configuration
        // to the transaction and closes the configurator.
        this._saveRequested = true;
        this.dispatchEvent(new FlowAttributeChangeEvent('saveRequested', true));
        publish(this.messageContext, CONFIGR_CHANNEL, { action: 'navigate', type: 'saveAndExit' });
    }

    uuid() {
        // eslint-disable-next-line no-bitwise
        return 'xxxxxxxx_xxxx_4xxx_yxxx_xxxxxxxxxxxx'.replace(/[xy]/g, (c) => ((c === 'x' ? Math.random() * 16 : (Math.random() * 4) + 8) | 0).toString(16));
    }

    errorText(e) {
        return (e && e.body && e.body.message) || (e && e.message) || String(e);
    }
}