/**
 * Generac guided product selection.
 * Filters RCA generator products by the Market, Fuel, Minimum kW and Voltage answers.
 *
 * There is no mapping table. Each answer is matched straight to the Attribute Picklist
 * Value records of the attribute: a value matches when the answer equals its selection
 * label, Display Value, Value, Name, Code or record ID. One answer can name several
 * values separated by semicolons (for example "NATURAL GAS;LP").
 *
 * Selection label = Guided_Selection_Label__c when that optional field exists and is filled,
 * otherwise Display Value, otherwise Value. Values that share a label act as one answer.
 */
public with sharing class GeneratorProductFilter {

    public static final String KEY_MARKET  = 'GN_D2_2_SHIP_TO';
    public static final String KEY_FUEL    = 'GN_D2_2_FUEL';
    public static final String KEY_KW      = 'GN_D2_2_KW';
    public static final String KEY_VOLTAGE = 'GN_D2_2_VOLTAGE';

    /** Optional text field on Attribute Picklist Value. Change the name here if yours differs. */
    public static final String LABEL_FIELD = 'Guided_Selection_Label__c';

    private static final Integer MAX_PRODUCTS = 10000;
    private static final Pattern KW_PATTERN = Pattern.compile('(\\d+(?:\\.\\d+)?)\\s*-?\\s*KW');
    private static final Pattern NUMBER_PATTERN = Pattern.compile('\\d+(?:\\.\\d+)?');

    @TestVisible private static CatalogData dataOverride;
    private static Boolean labelFieldReadable;

    // ---------- Flow inputs and outputs ----------

    public class Request {
        @InvocableVariable(label='Market Choice' description='Answer for GN_D2_2_SHIP_TO: a selection label, or attribute values separated by semicolons')
        public String marketChoice;

        @InvocableVariable(label='Fuel Choice' description='Answer for GN_D2_2_FUEL')
        public String fuelChoice;

        @InvocableVariable(label='Minimum kW' description='Products need a GN_D2_2_KW value at or above this number. Blank or 0 skips the question.')
        public Decimal minimumKw;

        @InvocableVariable(label='Voltage Choice' description='Answer for GN_D2_2_VOLTAGE')
        public String voltageChoice;

        @InvocableVariable(label='Catalog Id' description='Optional. Limits results to products in this catalog.')
        public Id catalogId;

        @InvocableVariable(label='Active Products Only' description='Defaults to true.')
        public Boolean activeOnly;
    }

    public class Result {
        @InvocableVariable(label='Matching Products')
        public List<Product2> products;

        @InvocableVariable(label='Match Count')
        public Integer matchCount;

        @InvocableVariable(label='Message' description='Shown to the user when an answer matched nothing or no products matched')
        public String message;

        @InvocableVariable(label='Debug Summary' description='How many products each question ruled out')
        public String debugSummary;
    }

    @InvocableMethod(label='Filter Generators by Selection Answers' category='Generac Product Selection' description='Returns generator products whose attribute picklist values match the selected market, fuel, minimum kW and voltage.')
    public static List<Result> filterProducts(List<Request> requests) {
        List<Result> results = new List<Result>();
        for (Request req : requests) {
            results.add(run(req));
        }
        return results;
    }

    private static Result run(Request req) {
        try {
            if (req == null) {
                req = new Request();
            }
            CatalogData catalog = (dataOverride != null)
                ? dataOverride
                : loadCatalogData(req.catalogId, req.activeOnly != false);
            return evaluate(req, catalog);
        } catch (Exception e) {
            Result failed = new Result();
            failed.products = new List<Product2>();
            failed.matchCount = 0;
            failed.message = 'The generator filter could not run: ' + e.getMessage();
            failed.debugSummary = e.getTypeName() + ': ' + e.getMessage() + '\n' + e.getStackTraceString();
            return failed;
        }
    }

    // ---------- Filtering ----------

    @TestVisible
    private static Result evaluate(Request req, CatalogData catalog) {
        Diagnostics diag = new Diagnostics();
        List<Criterion> criteria = buildCriteria(req, catalog, diag);
        List<Candidate> matches = new List<Candidate>();

        for (Product2 p : catalog.products) {
            Boolean passes = true;
            Decimal productKw = null;
            for (Criterion c : criteria) {
                Boolean ok = false;
                for (Id definitionId : c.definitionIds) {
                    Set<Id> available = availableValueIds(p, definitionId, catalog);
                    if (available == null || available.isEmpty()) {
                        continue;
                    }
                    if (c.minimumKw != null) {
                        Decimal hit = smallestKwAtOrAbove(available, c.minimumKw, catalog, diag);
                        if (hit != null) {
                            ok = true;
                            productKw = (productKw == null) ? hit : Math.min(productKw, hit);
                        }
                    } else if (containsAny(available, c.targetValueIds)) {
                        ok = true;
                    }
                }
                if (!ok) {
                    c.excludedCount++;
                    passes = false;
                    break;
                }
            }
            if (passes) {
                matches.add(new Candidate(p, productKw));
            }
        }
        matches.sort();

        Result res = new Result();
        res.products = new List<Product2>();
        for (Candidate cand : matches) {
            res.products.add(cand.product);
        }
        res.matchCount = res.products.size();

        List<String> lines = new List<String>();
        lines.add('Products checked: ' + catalog.products.size()
            + (catalog.products.size() >= MAX_PRODUCTS ? ' (product limit reached; scope by catalog)' : ''));
        for (Criterion c : criteria) {
            String detail = (c.minimumKw != null)
                ? 'at least ' + String.valueOf(c.minimumKw) + ' kW'
                : '"' + c.answer + '" matched ' + c.targetValueIds.size() + ' attribute value(s)';
            lines.add(c.question + ': ' + detail + '; ruled out ' + c.excludedCount + ' product(s)');
        }
        if (!diag.unparsedKw.isEmpty()) {
            lines.add('kW values with no number (never match a minimum): '
                + String.join(new List<String>(diag.unparsedKw), ', '));
        }
        lines.addAll(diag.warnings);
        res.debugSummary = String.join(lines, '\n');

        if (!diag.warnings.isEmpty()) {
            res.message = String.join(diag.warnings, ' ');
        } else if (res.matchCount == 0) {
            res.message = 'No generators match all of your answers. Try a lower kW or change another answer.';
        }
        return res;
    }

    private static List<Criterion> buildCriteria(Request req, CatalogData catalog, Diagnostics diag) {
        List<Criterion> criteria = new List<Criterion>();
        addChoiceCriterion(criteria, KEY_MARKET, 'Market', req.marketChoice, catalog, diag);
        addChoiceCriterion(criteria, KEY_FUEL, 'Fuel', req.fuelChoice, catalog, diag);
        if (req.minimumKw != null && req.minimumKw > 0) {
            Criterion c = new Criterion(KEY_KW, 'Minimum kW', String.valueOf(req.minimumKw));
            c.minimumKw = req.minimumKw;
            c.definitionIds = definitionsFor(KEY_KW, catalog, diag);
            criteria.add(c);
        }
        addChoiceCriterion(criteria, KEY_VOLTAGE, 'Voltage', req.voltageChoice, catalog, diag);
        return criteria;
    }

    private static void addChoiceCriterion(List<Criterion> criteria, String key, String question,
                                           String choice, CatalogData catalog, Diagnostics diag) {
        if (String.isBlank(choice)) {
            return;
        }
        Criterion c = new Criterion(key, question, choice.trim());
        c.definitionIds = definitionsFor(key, catalog, diag);
        for (Id definitionId : c.definitionIds) {
            List<AttributePicklistValue> values =
                catalog.valuesByPicklist.get(catalog.picklistIdByDefinition.get(definitionId));
            c.targetValueIds.addAll(resolveChoice(choice, values));
        }
        if (c.targetValueIds.isEmpty()) {
            diag.warnings.add(question + ': "' + choice.trim() + '" does not match any active '
                + key + ' value, so no products can match.');
        }
        criteria.add(c);
    }

    private static Set<Id> definitionsFor(String key, CatalogData catalog, Diagnostics diag) {
        Set<Id> ids = catalog.definitionIdsByKey.get(key.toUpperCase());
        if (ids == null || ids.isEmpty()) {
            diag.warnings.add('No attribute definition or attribute picklist named ' + key + ' was found.');
            return new Set<Id>();
        }
        return ids;
    }

    /** Values of the attribute this product can be sold with. Null = attribute not on the product. */
    @TestVisible
    private static Set<Id> availableValueIds(Product2 p, Id definitionId, CatalogData catalog) {
        AttrRow productRow = catalog.productAttrs.get(pairKey(p.Id, definitionId));
        AttrRow classRow = (p.BasedOnId == null)
            ? null
            : catalog.classificationAttrs.get(pairKey(p.BasedOnId, definitionId));
        AttrRow row = (productRow != null) ? productRow : classRow;
        if (row == null || row.isInactive()) {
            return null;
        }

        Set<Id> available = new Set<Id>();
        List<AttributePicklistValue> values =
            catalog.valuesByPicklist.get(catalog.picklistIdByDefinition.get(definitionId));
        if (values == null) {
            return available;
        }

        // Read-only attribute with a default: only the default can be sold
        if (row.isReadOnly && String.isNotBlank(row.defaultValue)) {
            for (AttributePicklistValue v : values) {
                if (isSameValue(row.defaultValue, v)) {
                    available.add(v.Id);
                }
            }
            return available;
        }

        // Otherwise every active value minus exclusions (product's own, else the classification's)
        Set<Id> excluded = catalog.excludedByRow.get(row.rowId);
        if (excluded == null && productRow != null && classRow != null) {
            excluded = catalog.excludedByRow.get(classRow.rowId);
        }
        for (AttributePicklistValue v : values) {
            if (!isActiveValue(v)) {
                continue;
            }
            if (excluded != null && excluded.contains(v.Id)) {
                continue;
            }
            available.add(v.Id);
        }
        return available;
    }

    private static Boolean containsAny(Set<Id> available, Set<Id> targets) {
        for (Id valueId : available) {
            if (targets.contains(valueId)) {
                return true;
            }
        }
        return false;
    }

    private static Decimal smallestKwAtOrAbove(Set<Id> valueIds, Decimal minimum,
                                               CatalogData catalog, Diagnostics diag) {
        Decimal best = null;
        for (Id valueId : valueIds) {
            AttributePicklistValue v = catalog.valueById.get(valueId);
            Decimal kw = kwOf(v);
            if (kw == null) {
                diag.noteUnparsed(v);
                continue;
            }
            if (kw >= minimum && (best == null || kw < best)) {
                best = kw;
            }
        }
        return best;
    }

    // ---------- Matching helpers (also used by GeneratorFilterChoices) ----------

    /** Record IDs of the active values that an answer names. */
    public static Set<Id> resolveChoice(String choice, List<AttributePicklistValue> values) {
        Set<Id> matched = new Set<Id>();
        if (String.isBlank(choice) || values == null) {
            return matched;
        }
        Set<String> tokens = new Set<String>();
        Set<String> idTokens = new Set<String>();
        for (String part : choice.split('[;\\r\\n]+')) {
            String token = part.trim();
            if (token == '') {
                continue;
            }
            tokens.add(norm(token));
            if (Pattern.matches('[a-zA-Z0-9]{15}|[a-zA-Z0-9]{18}', token)) {
                idTokens.add(token);
            }
        }
        for (AttributePicklistValue v : values) {
            if (!isActiveValue(v)) {
                continue;
            }
            String idText = String.valueOf(v.Id);
            Boolean hit = (idText != null && (idTokens.contains(idText) || idTokens.contains(idText.left(15))))
                || tokens.contains(norm(selectionLabel(v)))
                || tokens.contains(norm(v.DisplayValue))
                || tokens.contains(norm(v.Value))
                || tokens.contains(norm(v.Name))
                || tokens.contains(norm(v.Code));
            if (hit) {
                matched.add(v.Id);
            }
        }
        return matched;
    }

    /** Label shown in the flow: Guided Selection Label, else Display Value, else Value. */
    public static String selectionLabel(AttributePicklistValue v) {
        if (v == null) {
            return '';
        }
        if (hasLabelField() && v.isSet(LABEL_FIELD)) {
            String custom = (String) v.get(LABEL_FIELD);
            if (String.isNotBlank(custom)) {
                return custom.normalizeSpace();
            }
        }
        if (String.isNotBlank(v.DisplayValue)) {
            return v.DisplayValue.normalizeSpace();
        }
        if (String.isNotBlank(v.Value)) {
            return v.Value.normalizeSpace();
        }
        return (v.Name == null) ? '' : v.Name.normalizeSpace();
    }

    public static Boolean hasLabelField() {
        if (labelFieldReadable == null) {
            Schema.SObjectField f = Schema.SObjectType.AttributePicklistValue.fields.getMap().get(LABEL_FIELD.toLowerCase());
            labelFieldReadable = (f != null && f.getDescribe().isAccessible());
        }
        return labelFieldReadable;
    }

    public static Boolean isActiveValue(AttributePicklistValue v) {
        return v != null && (String.isBlank(v.Status) || v.Status.equalsIgnoreCase('Active'));
    }

    /** Default values can be stored as the value's record ID or as its text. */
    public static Boolean isSameValue(String stored, AttributePicklistValue v) {
        if (String.isBlank(stored) || v == null) {
            return false;
        }
        String s = stored.trim();
        String idText = String.valueOf(v.Id);
        if (idText != null && (s.equals(idText) || s.equals(idText.left(15)))) {
            return true;
        }
        String n = norm(s);
        return n == norm(v.Value) || n == norm(v.Name) || n == norm(v.Code) || n == norm(v.DisplayValue);
    }

    public static Decimal kwOf(AttributePicklistValue v) {
        if (v == null) {
            return null;
        }
        for (String candidate : new List<String>{ v.Value, v.DisplayValue, v.Name, v.Code }) {
            Decimal kw = parseKw(candidate);
            if (kw != null) {
                return kw;
            }
        }
        return null;
    }

    /** '10 KW' -> 10, '22kW' -> 22, '1,000 KW' -> 1000, '25' -> 25, 'NONE' -> null. */
    public static Decimal parseKw(String text) {
        if (String.isBlank(text)) {
            return null;
        }
        String t = text.toUpperCase().replace(',', '').normalizeSpace();
        if (Pattern.matches('\\d+(?:\\.\\d+)?', t)) {
            return Decimal.valueOf(t);
        }
        Decimal best = null;
        Matcher m = KW_PATTERN.matcher(t);
        while (m.find()) {
            Decimal n = Decimal.valueOf(m.group(1));
            if (best == null || n > best) {
                best = n;
            }
        }
        if (best != null) {
            return best;
        }
        if (t.contains('KW')) {
            Matcher nm = NUMBER_PATTERN.matcher(t);
            List<Decimal> nums = new List<Decimal>();
            while (nm.find()) {
                nums.add(Decimal.valueOf(nm.group()));
            }
            if (nums.size() == 1) {
                return nums[0];
            }
        }
        return null;
    }

    public static String norm(String text) {
        return (text == null) ? '' : text.normalizeSpace().toUpperCase();
    }

    public static String pairKey(Id first, Id second) {
        return String.valueOf(first) + '|' + String.valueOf(second);
    }

    // ---------- Loading ----------

    public static CatalogData loadCatalogData(Id catalogId, Boolean activeOnly) {
        CatalogData catalog = new CatalogData();
        loadDefinitionsAndValues(catalog, new List<String>{ KEY_MARKET, KEY_FUEL, KEY_KW, KEY_VOLTAGE });
        Set<Id> definitionIds = new Set<Id>(catalog.picklistIdByDefinition.keySet());
        if (definitionIds.isEmpty()) {
            return catalog;
        }

        Set<Id> productIds = new Set<Id>();
        for (ProductAttributeDefinition pad : [
                SELECT Id, Product2Id, AttributeDefinitionId, DefaultValue, IsReadOnly, Status
                FROM ProductAttributeDefinition
                WHERE AttributeDefinitionId IN :definitionIds AND OverrideContextId = null
                WITH USER_MODE
                LIMIT 50000]) {
            catalog.addProductAttribute(pad);
            productIds.add(pad.Product2Id);
        }

        Set<Id> classificationIds = new Set<Id>();
        for (ProductClassificationAttr pca : [
                SELECT Id, ProductClassificationId, AttributeDefinitionId, DefaultValue, IsReadOnly, Status
                FROM ProductClassificationAttr
                WHERE AttributeDefinitionId IN :definitionIds
                WITH USER_MODE
                LIMIT 50000]) {
            catalog.addClassificationAttribute(pca);
            classificationIds.add(pca.ProductClassificationId);
        }

        Set<Id> valueIds = new Set<Id>(catalog.valueById.keySet());
        if (!valueIds.isEmpty()) {
            for (AttrPicklistExcludedValue x : [
                    SELECT AttributeId, AttributePicklistValueId
                    FROM AttrPicklistExcludedValue
                    WHERE AttributePicklistValueId IN :valueIds
                    WITH USER_MODE
                    LIMIT 50000]) {
                catalog.addExclusion(x);
            }
        }

        // (IsActive = true OR IsActive = :onlyActive) -> active only when onlyActive is true, all otherwise
        Boolean onlyActive = activeOnly;
        if (catalogId != null) {
            Set<Id> catalogProductIds = new Set<Id>();
            for (ProductCategoryProduct pcp : [
                    SELECT ProductId FROM ProductCategoryProduct
                    WHERE CatalogId = :catalogId
                    WITH USER_MODE
                    LIMIT 50000]) {
                catalogProductIds.add(pcp.ProductId);
            }
            catalog.products = [
                SELECT Id, Name, ProductCode, Description, Family, IsActive, BasedOnId
                FROM Product2
                WHERE Id IN :catalogProductIds
                  AND (Id IN :productIds OR BasedOnId IN :classificationIds)
                  AND (IsActive = true OR IsActive = :onlyActive)
                WITH USER_MODE
                ORDER BY Name
                LIMIT :MAX_PRODUCTS];
        } else {
            catalog.products = [
                SELECT Id, Name, ProductCode, Description, Family, IsActive, BasedOnId
                FROM Product2
                WHERE (Id IN :productIds OR BasedOnId IN :classificationIds)
                  AND (IsActive = true OR IsActive = :onlyActive)
                WITH USER_MODE
                ORDER BY Name
                LIMIT :MAX_PRODUCTS];
        }
        return catalog;
    }

    /** Finds attribute definitions by Developer Name, Name, Code or picklist name, then loads their values. */
    public static void loadDefinitionsAndValues(CatalogData catalog, List<String> keys) {
        Set<String> wanted = new Set<String>();
        for (String k : keys) {
            if (String.isNotBlank(k)) {
                wanted.add(k.trim().toUpperCase());
            }
        }
        if (wanted.isEmpty()) {
            return;
        }
        List<String> keyList = new List<String>(wanted);

        Set<Id> picklistIds = new Set<Id>();
        for (AttributeDefinition d : [
                SELECT Id, Name, DeveloperName, Code, PicklistId, Picklist.Name
                FROM AttributeDefinition
                WHERE PicklistId != null
                  AND (DeveloperName IN :keyList OR Name IN :keyList OR Code IN :keyList OR Picklist.Name IN :keyList)
                WITH USER_MODE
                LIMIT 2000]) {
            for (String candidate : new List<String>{ d.DeveloperName, d.Name, d.Code, d.Picklist?.Name }) {
                if (candidate != null && wanted.contains(candidate.toUpperCase())) {
                    catalog.addDefinition(candidate, d.Id, d.PicklistId);
                    picklistIds.add(d.PicklistId);
                }
            }
        }
        if (picklistIds.isEmpty()) {
            return;
        }

        String soql = 'SELECT Id, Name, Value, Code, DisplayValue, Status, Sequence, PicklistId'
            + (hasLabelField() ? ', ' + LABEL_FIELD : '')
            + ' FROM AttributePicklistValue WHERE PicklistId IN :picklistIds'
            + ' ORDER BY Sequence ASC NULLS LAST, Name ASC LIMIT 50000';
        List<AttributePicklistValue> values = Database.queryWithBinds(
            soql, new Map<String, Object>{ 'picklistIds' => picklistIds }, AccessLevel.USER_MODE);
        for (AttributePicklistValue v : values) {
            catalog.addValue(v);
        }
    }

    // ---------- Inner types ----------

    public class CatalogData {
        public List<Product2> products = new List<Product2>();
        public Map<String, Set<Id>> definitionIdsByKey = new Map<String, Set<Id>>();
        public Map<Id, Id> picklistIdByDefinition = new Map<Id, Id>();
        public Map<Id, List<AttributePicklistValue>> valuesByPicklist = new Map<Id, List<AttributePicklistValue>>();
        public Map<Id, AttributePicklistValue> valueById = new Map<Id, AttributePicklistValue>();
        public Map<String, AttrRow> productAttrs = new Map<String, AttrRow>();
        public Map<String, AttrRow> classificationAttrs = new Map<String, AttrRow>();
        public Map<Id, Set<Id>> excludedByRow = new Map<Id, Set<Id>>();

        public void addDefinition(String key, Id definitionId, Id picklistId) {
            String k = key.toUpperCase();
            if (!definitionIdsByKey.containsKey(k)) {
                definitionIdsByKey.put(k, new Set<Id>());
            }
            definitionIdsByKey.get(k).add(definitionId);
            picklistIdByDefinition.put(definitionId, picklistId);
        }

        public void addValue(AttributePicklistValue v) {
            if (!valuesByPicklist.containsKey(v.PicklistId)) {
                valuesByPicklist.put(v.PicklistId, new List<AttributePicklistValue>());
            }
            valuesByPicklist.get(v.PicklistId).add(v);
            valueById.put(v.Id, v);
        }

        public void addProductAttribute(ProductAttributeDefinition pad) {
            productAttrs.put(GeneratorProductFilter.pairKey(pad.Product2Id, pad.AttributeDefinitionId),
                new AttrRow(pad.Id, pad.DefaultValue, pad.IsReadOnly, pad.Status));
        }

        public void addClassificationAttribute(ProductClassificationAttr pca) {
            classificationAttrs.put(GeneratorProductFilter.pairKey(pca.ProductClassificationId, pca.AttributeDefinitionId),
                new AttrRow(pca.Id, pca.DefaultValue, pca.IsReadOnly, pca.Status));
        }

        public void addExclusion(AttrPicklistExcludedValue x) {
            if (!excludedByRow.containsKey(x.AttributeId)) {
                excludedByRow.put(x.AttributeId, new Set<Id>());
            }
            excludedByRow.get(x.AttributeId).add(x.AttributePicklistValueId);
        }
    }

    public class AttrRow {
        public Id rowId;
        public String defaultValue;
        public Boolean isReadOnly;
        public String status;

        public AttrRow(Id rowId, String defaultValue, Boolean isReadOnly, String status) {
            this.rowId = rowId;
            this.defaultValue = defaultValue;
            this.isReadOnly = (isReadOnly == true);
            this.status = status;
        }

        public Boolean isInactive() {
            return status != null && status.equalsIgnoreCase('Inactive');
        }
    }

    public class Criterion {
        public String key;
        public String question;
        public String answer;
        public Decimal minimumKw;
        public Set<Id> definitionIds = new Set<Id>();
        public Set<Id> targetValueIds = new Set<Id>();
        public Integer excludedCount = 0;

        public Criterion(String key, String question, String answer) {
            this.key = key;
            this.question = question;
            this.answer = answer;
        }
    }

    public class Candidate implements Comparable {
        public Product2 product;
        public Decimal kw;

        public Candidate(Product2 product, Decimal kw) {
            this.product = product;
            this.kw = kw;
        }

        public Integer compareTo(Object other) {
            Candidate o = (Candidate) other;
            if (kw != o.kw) {
                if (kw == null) {
                    return 1;
                }
                if (o.kw == null) {
                    return -1;
                }
                return (kw < o.kw) ? -1 : 1;
            }
            String mine = (product.Name == null) ? '' : product.Name;
            String theirs = (o.product.Name == null) ? '' : o.product.Name;
            return mine.compareTo(theirs);
        }
    }

    public class Diagnostics {
        public List<String> warnings = new List<String>();
        public Set<String> unparsedKw = new Set<String>();

        public void noteUnparsed(AttributePicklistValue v) {
            if (v == null) {
                return;
            }
            String text = String.isNotBlank(v.Value) ? v.Value : v.Name;
            if (String.isBlank(text) || GeneratorProductFilter.norm(text) == 'NONE') {
                return;
            }
            if (unparsedKw.size() < 10) {
                unparsedKw.add(text);
            }
        }
    }
}