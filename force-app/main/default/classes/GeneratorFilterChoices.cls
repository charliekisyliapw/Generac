/**
 * Builds the answer choices for a Generac guided-selection question straight from the
 * attribute picklist: active values only, in Sequence order, one choice per distinct label.
 */
public with sharing class GeneratorFilterChoices {

    public class Request {
        @InvocableVariable(label='Attribute Key' description='Attribute definition or attribute picklist name, for example GN_D2_2_FUEL' required=true)
        public String attributeKey;
    }

    public class Result {
        @InvocableVariable(label='Choices' description='One choice per distinct selection label, in Sequence order')
        public List<GeneratorChoice> choices;

        @InvocableVariable(label='Choice Count')
        public Integer choiceCount;

        @InvocableVariable(label='Message')
        public String message;
    }

    @InvocableMethod(label='Get Generator Question Choices' category='Generac Product Selection' description='Builds answer choices for a guided-selection question from the active values of an attribute picklist.')
    public static List<Result> getChoices(List<Request> requests) {
        List<Result> results = new List<Result>();
        try {
            List<String> keys = new List<String>();
            for (Request req : requests) {
                if (req != null && String.isNotBlank(req.attributeKey)) {
                    keys.add(req.attributeKey.trim());
                }
            }
            GeneratorProductFilter.CatalogData catalog = new GeneratorProductFilter.CatalogData();
            if (!keys.isEmpty()) {
                GeneratorProductFilter.loadDefinitionsAndValues(catalog, keys);
            }
            for (Request req : requests) {
                results.add(buildChoices(req == null ? null : req.attributeKey, catalog));
            }
        } catch (Exception e) {
            results.clear();
            for (Request req : requests) {
                Result failed = new Result();
                failed.choices = new List<GeneratorChoice>();
                failed.choiceCount = 0;
                failed.message = 'Choices could not be loaded: ' + e.getMessage();
                results.add(failed);
            }
        }
        return results;
    }

    @TestVisible
    private static Result buildChoices(String attributeKey, GeneratorProductFilter.CatalogData catalog) {
        Result res = new Result();
        res.choices = new List<GeneratorChoice>();
        Set<Id> definitionIds = String.isBlank(attributeKey)
            ? null
            : catalog.definitionIdsByKey.get(attributeKey.trim().toUpperCase());

        if (definitionIds == null || definitionIds.isEmpty()) {
            res.message = 'No attribute definition or attribute picklist named ' + attributeKey + ' was found.';
        } else {
            List<Id> picklistIds = new List<Id>();
            for (Id definitionId : definitionIds) {
                Id picklistId = catalog.picklistIdByDefinition.get(definitionId);
                if (picklistId != null && !picklistIds.contains(picklistId)) {
                    picklistIds.add(picklistId);
                }
            }
            Set<String> seen = new Set<String>();
            for (Id picklistId : picklistIds) {
                List<AttributePicklistValue> values = catalog.valuesByPicklist.get(picklistId);
                if (values == null) {
                    continue;
                }
                for (AttributePicklistValue v : values) {
                    if (!GeneratorProductFilter.isActiveValue(v)) {
                        continue;
                    }
                    String label = GeneratorProductFilter.selectionLabel(v);
                    String normalized = GeneratorProductFilter.norm(label);
                    if (normalized == '' || seen.contains(normalized)) {
                        continue;
                    }
                    seen.add(normalized);
                    res.choices.add(new GeneratorChoice(label, label));
                }
            }
        }
        res.choiceCount = res.choices.size();
        return res;
    }
}