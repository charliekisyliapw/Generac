public with sharing class PwEffectiveProductAttributes {
  private static final Integer BATCH_SIZE = 20;

  public class Attribute {
    public String dataType;
    public String status;
    public String minimumValue;
    public String maximumValue;
    public Set<Id> picklistValueIds = new Set<Id>();
  }

  public class AttributeResolutionException extends Exception {}

  public static Map<Id, Map<Id, Attribute>> getForProducts(Set<Id> productIds) {
    Map<Id, Map<Id, Attribute>> byProduct = new Map<Id, Map<Id, Attribute>>();
    if (productIds.isEmpty()) {
      return byProduct;
    }
    requireAttributeAccess();

    Set<Id> accessibleIds = new Map<Id, Product2>(
      [SELECT Id FROM Product2 WHERE Id IN :productIds WITH USER_MODE]
    ).keySet();
    if (accessibleIds.size() != productIds.size()) {
      throw new AttributeResolutionException('A product is unavailable.');
    }

    List<Id> ids = new List<Id>(productIds);
    for (Integer start = 0; start < ids.size(); start += BATCH_SIZE) {
      List<runtime_industries_cpq.BulkProductDetailsInputBody> items = new List<runtime_industries_cpq.BulkProductDetailsInputBody>();
      for (Integer i = start; i < ids.size() && i < start + BATCH_SIZE; i++) {
        runtime_industries_cpq.BulkProductDetailsInputBody item = new runtime_industries_cpq.BulkProductDetailsInputBody();
        item.productId = ids[i];
        items.add(item);
      }
      runtime_industries_cpq.BulkProductDetailsInputBodyList inputs = new runtime_industries_cpq.BulkProductDetailsInputBodyList();
      inputs.productData = items;
      Invocable.Action action = Invocable.Action.createStandardAction(
        'getMultipleProductDetails'
      );
      action.setInvocationParameter('productDataInputs', inputs);
      action.setInvocationParameter('enablePricing', false);
      action.setInvocationParameter('enableQualificationProcedure', false);
      List<Invocable.Action.Result> results = action.invoke();
      if (results.size() != 1 || !results[0].isSuccess()) {
        String reason = 'No successful response.';
        if (results.size() == 1 && results[0].getOutputParameters() != null) {
          runtime_industries_cpq.ApiStatusRepresentation status =
            (runtime_industries_cpq.ApiStatusRepresentation) results[0]
              .getOutputParameters()
              .get('apiStatusOutputRepresentation');
          if (status != null) {
            reason = status.statusCode + ': ' + status.statusMessage;
          }
        }
        throw new AttributeResolutionException(
          'Salesforce could not retrieve effective product attributes: ' + reason
        );
      }
      List<runtime_industries_cpq.BulkProductDetailsRepresentation> products =
        (List<runtime_industries_cpq.BulkProductDetailsRepresentation>) results[0]
          .getOutputParameters()
          .get('productDetailsOutputRepresentation');
      if (products == null || products.size() != items.size()) {
        throw new AttributeResolutionException(
          'Salesforce did not return details for every requested product.'
        );
      }
      for (
        runtime_industries_cpq.BulkProductDetailsRepresentation product : products
      ) {
        if (String.isBlank(product.id)) {
          throw new AttributeResolutionException(
            'Salesforce returned product details without a product ID.'
          );
        }
        Map<Id, Attribute> attributes = new Map<Id, Attribute>();
        if (product.attributes != null) {
          addAttributes(attributes, product.attributes);
        }
        if (product.attributeCategories != null) {
          for (
            runtime_industries_cpq.AttributeCategoryOutputRepresentation category : product.attributeCategories
          ) {
            if (category.records != null) {
              addAttributes(attributes, category.records);
            }
          }
        }
        byProduct.put((Id) product.id, attributes);
      }
    }
    if (byProduct.keySet() != productIds) {
      throw new AttributeResolutionException(
        'Salesforce returned unexpected product details.'
      );
    }
    return byProduct;
  }

  private static void requireAttributeAccess() {
    for (Schema.SObjectType objectType : new List<Schema.SObjectType>{
      ProductClassification.SObjectType,
      ProductClassificationAttr.SObjectType,
      ProductAttributeDefinition.SObjectType,
      AttributeDefinition.SObjectType,
      AttributePicklistValue.SObjectType,
      AttrPicklistExcludedValue.SObjectType
    }) {
      if (!objectType.getDescribe().isAccessible()) {
        throw new AttributeResolutionException(
          'Access to product attribute metadata is required.'
        );
      }
    }
    for (Schema.SObjectField field : new List<Schema.SObjectField>{
      Product2.BasedOnId,
      ProductClassification.ParentProductClassificationId,
      ProductClassificationAttr.ProductClassificationId,
      ProductClassificationAttr.AttributeDefinitionId,
      ProductClassificationAttr.OverriddenInheritedAttributeId,
      ProductClassificationAttr.Status,
      ProductClassificationAttr.MinimumValue,
      ProductClassificationAttr.MaximumValue,
      ProductAttributeDefinition.Product2Id,
      ProductAttributeDefinition.AttributeDefinitionId,
      ProductAttributeDefinition.ProductClassificationAttributeId,
      ProductAttributeDefinition.OverrideContextId,
      ProductAttributeDefinition.OverriddenProductAttributeDefinitionId,
      ProductAttributeDefinition.Status,
      ProductAttributeDefinition.MinimumValue,
      ProductAttributeDefinition.MaximumValue,
      AttributeDefinition.DataType,
      AttributeDefinition.IsActive,
      AttributeDefinition.PicklistId,
      AttributePicklistValue.PicklistId,
      AttributePicklistValue.Status,
      AttributePicklistValue.Value,
      AttrPicklistExcludedValue.AttributeId,
      AttrPicklistExcludedValue.AttributePicklistValueId
    }) {
      if (!field.getDescribe().isAccessible()) {
        throw new AttributeResolutionException(
          'Access to product attribute metadata fields is required.'
        );
      }
    }
  }

  private static void addAttributes(
    Map<Id, Attribute> attributes,
    List<runtime_industries_cpq.ProductAttributeOutputRepresentation> records
  ) {
    for (runtime_industries_cpq.ProductAttributeOutputRepresentation record : records) {
      if (String.isBlank(record.id)) {
        throw new AttributeResolutionException(
          'Salesforce returned an attribute without an ID.'
        );
      }
      Attribute attribute = new Attribute();
      attribute.dataType = record.dataType;
      attribute.status = record.status;
      attribute.minimumValue = record.minimumValue;
      attribute.maximumValue = record.maximumValue;
      if (
        record.attributePickList != null &&
        record.attributePickList.values != null
      ) {
        for (
          runtime_industries_cpq.AttributePickListValueOutputRepresentation value : record.attributePickList.values
        ) {
          if (!String.isBlank(value.id) && value.status == 'Active') {
            attribute.picklistValueIds.add((Id) value.id);
          }
        }
      }
      attributes.put((Id) record.id, attribute);
    }
  }
}
