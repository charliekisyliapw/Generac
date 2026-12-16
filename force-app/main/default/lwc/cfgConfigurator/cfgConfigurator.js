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

/**
 * Run-time configurator. Sits in a configuration flow next to the standard RCA Data Manager
 * (runtime_industries_cfg:dataManager), receives its outputs as inputs, renders the layout
 * resolved for the product and sends every change back through the configurator message
 * channel, exactly like Salesforce's documented third-party configurator UI pattern.
 */
// Data arriving this long after a change was sent counts as its answer even if the request
// was never seen starting.
const ANSWER_GRACE_MS = 1500;
// Quiet period after a response before its values are trusted over the ones still showing.
const SETTLE_MS = 400;

// Queue trace, visible in the browser console with the "Verbose" level on.
function trace(...args) {
    // eslint-disable-next-line no-console
    console.debug('[cfg-queue]', ...args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : a)));
}

function toPendingChange(c) {
    return { attributeId: c.attributeId, value: c.value, picklistValueId: c.picklistValueId || null, label: c.label || (c.attribute && c.attribute.label) || c.attributeId };
}

/**
 * Checks a change queued during a request against the configuration that came back.
 * Returns { ok, unchanged } when it can be sent (or is already in effect), { conflict } when
 * the user has to choose again, or { notice } when the attribute can no longer be changed.
 */
export function checkQueuedChange(a, q) {
    if (!a || a.hidden) return { notice: `Your change to ${(a && a.label) || 'an option'} was not applied: it is no longer available.` };
    if (a.readOnly || a.disabled) return { notice: `Your change to ${a.label} was not applied: it can no longer be changed.` };
    if (q.picklistValueId) {
        const choice = (a.values || []).find((v) => v.id === q.picklistValueId);
        if (!choice || choice.hidden || choice.disabled) {
            return { conflict: `${choice ? '"' + choice.label + '"' : 'Your selection'} is no longer available after your previous change. Choose again.` };
        }
        const current = a.picklistValueId || a.selectedValueId;
        return { ok: true, unchanged: current === q.picklistValueId };
    }
    if (['number', 'currency', 'percent'].includes(a.dataType) && q.value !== '' && q.value != null) {
        const n = Number(q.value);
        if ((a.min != null && n < a.min) || (a.max != null && n > a.max)) {
            const range = a.min != null && a.max != null ? `between ${a.min} and ${a.max}` : a.min != null ? `at least ${a.min}` : `at most ${a.max}`;
            return { conflict: `${q.value} is now out of range: enter a value ${range}.` };
        }
    }
    return { ok: true, unchanged: String(a.value ?? '') === String(q.value ?? '') };
}

export default class CfgConfigurator extends LightningElement {
    _connected = false;
    renderedCallback() {
        this.scheduleGuidedHandoff();
        if (!this._measured && !this.isDesignTime) {
            this._measured = true;
            // Measure after the modal has finished opening, then once more once content settles.
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => this.measureViewport(), 300);
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => this.measureViewport(true), 1500);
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
    _isApiInProgress;
    @api
    get isApiInProgress() {
        return this._isApiInProgress;
    }
    set isApiInProgress(v) {
        const was = !!this._isApiInProgress;
        this._isApiInProgress = v;
        if (was !== !!v) trace('isApiInProgress', !!v, 'inflight', Object.keys(this.inflight || {}).length, 'queued', Object.keys(this.queued || {}).length);
        // A request has started: whatever was sent before now is part of it.
        if (!was && v) Object.values(this.inflight).forEach((c) => (c.started = true));
        if (was && !v) this.onRequestFinished();
    }
    _salesTransactionItems;
    @api
    get salesTransactionItems() {
        return this._salesTransactionItems;
    }
    set salesTransactionItems(value) {
        this._salesTransactionItems = value;
        trace('input salesTransactionItems');
        this.onServerData();
        this.scheduleGuidedHandoff();
    }
    _guidedSellingResponses;
    guidedDefaultsError;
    guidedHandoffScheduled = false;
    guidedHandoffSent = false;
    guidedHandoffFailed = false;
    guidedHandoffTimer;
    guidedDefaults;
    guidedRootId;
    manuallyChangedAttributes = new Set();
    @api
    get guidedSellingResponses() {
        return this._guidedSellingResponses;
    }
    set guidedSellingResponses(value) {
        if (this.guidedHandoffSent && value !== this._guidedSellingResponses) {
            this.failGuidedHandoff('Guided answers changed after configuration started. Return to the catalog and try again.');
            return;
        }
        this._guidedSellingResponses = value;
        this.guidedDefaults = undefined;
        if (value) {
            try {
                const input = JSON.parse(value);
                if (typeof input?.rootId !== 'string' || !Array.isArray(input.defaults) ||
                    input.defaults.some((item) => !item || typeof item.attributeId !== 'string' ||
                        !['string', 'number'].includes(typeof item.value) ||
                        (typeof item.value === 'number' && !Number.isFinite(item.value)) ||
                        (item.picklistValueId != null && typeof item.picklistValueId !== 'string'))) {
                    throw new Error('Invalid assignments');
                }
                this.guidedRootId = input.rootId;
                this.guidedDefaults = input.defaults;
            } catch (error) {
                this.failGuidedHandoff('Product defaults could not be read. Return to the catalog and try again.');
                return;
            }
        }
        this.scheduleGuidedHandoff();
    }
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
    messageContext;
    @wire(MessageContext)
    receiveMessageContext(value) {
        this.messageContext = value;
        this.scheduleGuidedHandoff();
    }

    // Inputs whose arrival means RCA has answered: drop optimistic values then.
    @api
    get header() {
        return this._header;
    }
    set header(v) {
        this._header = v;
        trace('input header');
        this.onServerData();
        this.ensureLayout();
        this.scheduleGuidedHandoff();
    }
    @api
    get attributeCategories() {
        return this._attributeCategories;
    }
    set attributeCategories(v) {
        this._attributeCategories = v;
        trace('input attributeCategories');
        this.onServerData();
        this.scheduleGuidedHandoff();
    }
    @api
    get messages() {
        return this._messages;
    }
    set messages(v) {
        this._messages = v;
    }

    connectedCallback() {
        this._connected = true;
        this.ensureLayout();
        this._onResize = () => this.measureViewport();
        window.addEventListener('resize', this._onResize);
        this.scheduleGuidedHandoff();
    }
    disconnectedCallback() {
        this._connected = false;
        window.removeEventListener('resize', this._onResize);
        clearTimeout(this._inflightTimer);
        clearTimeout(this._settleTimer);
        clearTimeout(this.guidedHandoffTimer);
        this.guidedHandoffTimer = undefined;
    }

    scheduleGuidedHandoff() {
        if (!this._connected || !this.guidedDefaults?.length ||
            this.guidedHandoffSent || this.guidedHandoffFailed) return;
        if (!this.guidedHandoffTimer) {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this.guidedHandoffTimer = setTimeout(() => {
                this.failGuidedHandoff('Product defaults could not be applied. Select the attributes manually or return to the catalog.');
            }, 10000);
        }
        if (this.guidedHandoffScheduled || !this.messageContext) return;
        this.guidedHandoffScheduled = true;
        Promise.resolve().then(() => {
            this.guidedHandoffScheduled = false;
            if (!this._connected || this.guidedHandoffSent || this.guidedHandoffFailed) return;
            const rootId = this.transactionLineId;
            if (!rootId || !this.transactionId) return;
            if (!rootId.startsWith('ref_')) {
                this.guidedHandoffSent = true;
                clearTimeout(this.guidedHandoffTimer);
                this.guidedHandoffTimer = undefined;
                return;
            }
            if (rootId !== this.guidedRootId) {
                this.failGuidedHandoff('Product defaults belong to a different configuration. Return to the catalog and try again.');
                return;
            }
            if (this.currentTransactionLineId && this.currentTransactionLineId !== rootId) return;
            if (!Array.isArray(this._salesTransactionItems) ||
                !this._salesTransactionItems.some((item) => item?.id === rootId && !item.Deleted)) return;
            if (this.isApiInProgress) return;
            const changes = this.guidedDefaults.filter((item) => !this.manuallyChangedAttributes.has(item.attributeId));
            const attributes = this.baseModel.attributes || {};
            if (changes.some((item) => !attributes[item.attributeId])) return;
            if (changes.some((item) => item.picklistValueId && !attributes[item.attributeId].values?.length)) return;
            for (const item of changes) {
                const attribute = attributes[item.attributeId];
                const choice = item.picklistValueId && (attribute.values || []).find((option) => option.id === item.picklistValueId);
                if (attribute.readOnly || attribute.disabled || attribute.hidden ||
                    (item.picklistValueId && (!choice || choice.hidden || choice.disabled || choice.value !== item.value)) ||
                    (!item.picklistValueId && (typeof item.value !== 'number' ||
                        !['number', 'currency', 'percent'].includes(attribute.dataType) ||
                        (attribute.min != null && item.value < attribute.min) ||
                        (attribute.max != null && item.value > attribute.max)))) {
                    this.failGuidedHandoff(`The guided answer for ${item.label || attribute.label || 'an attribute'} is not available. Select it manually.`);
                    return;
                }
            }
            try {
                this.guidedHandoffSent = true;
                clearTimeout(this.guidedHandoffTimer);
                this.guidedHandoffTimer = undefined;
                if (changes.length) this.publishAttributeChanges(changes);
            } catch (error) {
                this.clearPending();
                this.failGuidedHandoff('Product defaults could not be applied. Select the attributes manually.');
            }
        });
    }

    failGuidedHandoff(message) {
        clearTimeout(this.guidedHandoffTimer);
        this.guidedHandoffTimer = undefined;
        this.guidedHandoffFailed = true;
        this.guidedDefaultsError = message;
        // eslint-disable-next-line no-console
        console.warn('[Guided selling]', message);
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
        // Drops every unconfirmed value (sent and queued). Only touches the tracked field when
        // there is something to clear, so repeated input updates don't trigger extra renders.
        this.inflight = {};
        this.queued = {};
        this.refreshPending();
    }

    // ------------------------------------------------------------ change queue
    //
    // Inputs stay live while Data Manager is working. A change made while a request is in
    // flight is queued (and shown straight away); when the response lands, each queued
    // selection is checked against the new configuration. Selections that are no longer
    // allowed are flagged on their attribute for the user to fix; the rest go to Data
    // Manager together in one request.
    inflight = {}; // attributeId -> change, sent and awaiting the response
    queued = {}; // attributeId -> change, made while a request was in flight
    conflicts = {}; // attributeId -> message; the user has to choose again
    queueNotices = []; // queued changes that could not be applied and need no action
    _inflightTimer;
    _settleTimer;
    _reconcileScheduled = false;

    refreshPending() {
        const next = { ...this.inflight, ...this.queued };
        const cur = this.pending || {};
        const same = Object.keys(next).length === Object.keys(cur).length && Object.keys(next).every((k) => cur[k] === next[k]);
        if (!same) this.pending = next;
    }
    get awaitingResponse() {
        return !!this._isApiInProgress || Object.keys(this.inflight).length > 0;
    }
    get queuedCount() {
        return Object.keys(this.queued).length;
    }
    get hasConflicts() {
        return Object.keys(this.conflicts).length > 0;
    }
    // Data Manager answers in pieces (header, attribute categories, line items, the busy
    // flag) that can arrive in any order, and a piece of one response can still arrive after
    // the next request has started. So a sent change only counts as answered once a request
    // that started after it was sent has finished, and once the pieces of that response have
    // stopped arriving for a moment. Until then its value keeps showing.
    onServerData() {
        if (this._isApiInProgress) return;
        const now = Date.now();
        let answered = false;
        Object.values(this.inflight).forEach((c) => {
            // Request never seen starting (it can be too quick to show): fall back on age.
            if (!c.started && now - c.sentAt >= ANSWER_GRACE_MS) c.finished = true;
            if (c.finished) answered = true;
        });
        if (answered) this.scheduleSettle();
        else this.scheduleReconcile();
    }
    onRequestFinished() {
        Object.values(this.inflight).forEach((c) => {
            if (c.started) c.finished = true;
        });
        this.scheduleSettle();
    }
    scheduleSettle() {
        clearTimeout(this._settleTimer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._settleTimer = setTimeout(() => this.settle(), SETTLE_MS);
    }
    settle(all) {
        trace('settle', all ? 'timeout' : '', 'inProgress', !!this._isApiInProgress, 'inflight', Object.values(this.inflight).map((c) => c.label + (c.finished ? ':done' : c.started ? ':started' : ':sent')));
        if (this._isApiInProgress && !all) return;
        const inflight = {};
        Object.keys(this.inflight).forEach((id) => {
            const c = this.inflight[id];
            if (!all && !c.finished) inflight[id] = c;
        });
        if (Object.keys(inflight).length !== Object.keys(this.inflight).length) this.inflight = inflight;
        if (!Object.keys(inflight).length) clearTimeout(this._inflightTimer);
        this.refreshPending();
        this.scheduleReconcile();
    }
    scheduleReconcile() {
        if (this._reconcileScheduled) return;
        this._reconcileScheduled = true;
        Promise.resolve().then(() => {
            this._reconcileScheduled = false;
            this.reconcileQueue();
        });
    }
    reconcileQueue() {
        if (this.awaitingResponse) return;
        const attributes = this.baseModel.attributes || {};
        // Flags on attributes the user can no longer change can't be acted on: drop them.
        const conflicts = { ...this.conflicts };
        Object.keys(conflicts).forEach((id) => {
            const a = attributes[id];
            if (!a || a.hidden || a.readOnly || a.disabled) delete conflicts[id];
        });
        const ids = Object.keys(this.queued);
        const toSend = [];
        const notices = [];
        ids.forEach((id) => {
            const q = this.queued[id];
            const verdict = checkQueuedChange(attributes[id], q);
            if (verdict.ok && !verdict.unchanged) toSend.push(q);
            else if (verdict.conflict) conflicts[id] = verdict.conflict;
            else if (verdict.notice) notices.push(verdict.notice);
        });
        trace('reconcile', { send: toSend.map((q) => q.label), conflicts: Object.keys(conflicts).length, notices: notices.length });
        this.queued = {};
        this.conflicts = conflicts;
        if (notices.length) this.queueNotices = [...this.queueNotices, ...notices];
        if (toSend.length) this.sendChanges(toSend);
        else this.refreshPending();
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
        const key = [base, this.pending, this.conflicts, this.linkedResults];
        if (memo.model && key.every((k, i) => k === memo.modelKey[i])) return memo.model;
        memo.modelKey = key;
        const withValues = applyPendingValues(base, clone(this.pending));
        const attributes = { ...withValues.attributes };
        Object.keys(this.pending).forEach((id) => {
            const a = attributes[id];
            if (!a) {
                trace('pending attribute missing from model', id);
                return;
            }
            if (a.dataType === 'picklist' && this.pending[id].picklistValueId && a.selectedValueId !== this.pending[id].picklistValueId) {
                trace('pending value not found', a.label, this.pending[id], (a.values || []).map((v) => v.id));
            }
            attributes[id] = { ...a, pending: true };
        });
        Object.keys(this.conflicts).forEach((id) => {
            if (attributes[id]) attributes[id] = { ...attributes[id], conflict: this.conflicts[id] };
        });
        memo.model = { ...withValues, attributes, linkedResults: clone(this.linkedResults) };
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
        if (this.initialising || this.layoutLoading) return 'Loading configuration…';
        const n = this.queuedCount;
        return n ? `Updating configuration… ${n} more change${n === 1 ? '' : 's'} waiting` : 'Updating configuration…';
    }
    get showBusy() {
        return this.busy || Object.keys(this.inflight).length > 0;
    }
    get conflictText() {
        const n = Object.keys(this.conflicts).length;
        return n === 1 ? 'One selection is no longer available. Choose again where marked.' : `${n} selections are no longer available. Choose again where marked.`;
    }
    get noticeRows() {
        return this.queueNotices.map((text, i) => ({ key: 'qn' + i, text }));
    }
    get showNotices() {
        return this.queueNotices.length > 0;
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
        return this.busy || this.awaitingResponse || this.queuedCount > 0 || this.hasConflicts || this.disabled || this.hasErrors;
    }

    // ------------------------------------------------------------ changes -> RCA

    handleChange(e) {
        e.stopPropagation();
        const changes = (e.detail && e.detail.changes) || [];
        if (!changes.length) return;
        changes.forEach((change) => this.manuallyChangedAttributes.add(change.attributeId));
        // Choosing again clears the flag on that attribute.
        const conflicts = { ...this.conflicts };
        let cleared = false;
        changes.forEach((c) => {
            if (conflicts[c.attributeId]) {
                delete conflicts[c.attributeId];
                cleared = true;
            }
        });
        if (cleared) this.conflicts = conflicts;
        if (this.queueNotices.length) this.queueNotices = [];
        this.publishAttributeChanges(changes);
    }

    publishAttributeChanges(changes) {
        if (this.awaitingResponse) {
            // A request is in flight: hold these until its response has been checked.
            const queued = { ...this.queued };
            changes.forEach((c) => {
                queued[c.attributeId] = toPendingChange(c);
            });
            this.queued = queued;
            this.refreshPending();
            trace('queued', changes.map((c) => c.label || c.attributeId));
            return;
        }
        this.sendChanges(changes);
    }

    sendChanges(changes) {
        const key = this.model.rootKey || [this.currentTransactionLineId || this.transactionLineId];
        const inflight = { ...this.inflight };
        const sentAt = Date.now();
        const data = changes.map((c) => {
            inflight[c.attributeId] = { ...toPendingChange(c), sentAt, started: false, finished: false };
            return { key, field: 'AttributeField', attributeId: c.attributeId, value: c.picklistValueId || c.value };
        });
        this.inflight = inflight;
        this.refreshPending();
        trace('send', data);
        publish(this.messageContext, CONFIGR_CHANNEL, { action: 'valueChanged', data });
        // If Data Manager never answers (e.g. the change was a no-op), stop waiting.
        clearTimeout(this._inflightTimer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._inflightTimer = setTimeout(() => {
            this.settle(true);
        }, 20000);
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