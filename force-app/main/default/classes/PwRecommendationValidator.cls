public without sharing class PwRecommendationValidator {
  private static final Set<String> NUMERIC_TYPES = new Set<String>{
    'Number', 'Currency', 'Percent'
  };
  private static final Set<String> NUMERIC_QUESTIONS = new Set<String>{
    'Integer', 'Decimal', 'Currency'
  };

  public static void validate(
    List<ProductQuestionRecommendation__c> records,
    Map<Id, ProductQuestionRecommendation__c> oldRecords
  ) {
    List<ProductQuestionRecommendation__c> toValidate = new List<ProductQuestionRecommendation__c>();
    for (ProductQuestionRecommendation__c record : records) {
      ProductQuestionRecommendation__c oldRecord = oldRecords?.get(record.Id);
      if (
        oldRecord != null &&
        !record.IsActive__c &&
        record.Product__c == oldRecord.Product__c &&
        record.AssessmentQuestion__c == oldRecord.AssessmentQuestion__c &&
        record.AttributeDefinition__c == oldRecord.AttributeDefinition__c &&
        record.AttributePicklistValue__c == oldRecord.AttributePicklistValue__c &&
        record.Comparison_Mode__c == oldRecord.Comparison_Mode__c &&
        (record.QuestionAnswerValue__c == null
          ? oldRecord.QuestionAnswerValue__c == null
          : record.QuestionAnswerValue__c.equals(oldRecord.QuestionAnswerValue__c))
      ) {
        record.MappingKey__c = oldRecord.MappingKey__c;
      } else {
        toValidate.add(record);
      }
    }
    if (toValidate.isEmpty()) {
      return;
    }
    Set<Id> productIds = new Set<Id>();
    Set<Id> questionIds = new Set<Id>();
    Set<Id> attributeIds = new Set<Id>();
    Set<Id> valueIds = new Set<Id>();
    Set<Id> updatedIds = new Set<Id>();
    for (ProductQuestionRecommendation__c record : toValidate) {
      productIds.add(record.Product__c);
      questionIds.add(record.AssessmentQuestion__c);
      attributeIds.add(record.AttributeDefinition__c);
      valueIds.add(record.AttributePicklistValue__c);
      if (record.Id != null) {
        updatedIds.add(record.Id);
      }
    }
    productIds.remove(null);
    questionIds.remove(null);
    attributeIds.remove(null);
    valueIds.remove(null);
    Map<Id, AttributeDefinition> definitions = new Map<Id, AttributeDefinition>(
      [
        SELECT Id, DataType, IsActive, PicklistId
        FROM AttributeDefinition
        WHERE Id IN :attributeIds
        WITH USER_MODE
      ]
    );
    Map<Id, AttributePicklistValue> values = new Map<Id, AttributePicklistValue>(
      [
        SELECT Id, PicklistId, Status, Value
        FROM AttributePicklistValue
        WHERE Id IN :valueIds
        WITH USER_MODE
      ]
    );
    Map<Id, AssessmentQuestion> questions = new Map<Id, AssessmentQuestion>(
      [
        SELECT Id, DataType, ActiveVersion.DataType
        FROM AssessmentQuestion
        WHERE Id IN :questionIds
        WITH USER_MODE
      ]
    );
    Map<Id, Map<Id, PwEffectiveProductAttributes.Attribute>> effective = PwEffectiveProductAttributes.getForProducts(
      productIds
    );
    Set<Id> ratingIds = new Set<Id>();
    for (ProductQuestionRecommendation__c record : toValidate) {
      if (record.Comparison_Mode__c == 'Minimum_kW') {
        PwEffectiveProductAttributes.Attribute attribute = effective.get(record.Product__c)?.get(record.AttributeDefinition__c);
        if (attribute != null) {
          ratingIds.addAll(attribute.picklistValueIds);
        }
      }
    }
    Map<Id, AttributePicklistValue> ratings = new Map<Id, AttributePicklistValue>([
      SELECT Id, Value FROM AttributePicklistValue WHERE Id IN :ratingIds WITH USER_MODE
    ]);

    Set<String> occupied = new Set<String>();
    for (ProductQuestionRecommendation__c existing : [
      SELECT
        Product__c,
        AssessmentQuestion__c,
        AttributeDefinition__c,
        AttributePicklistValue__c,
        AttributePicklistValue__r.Value,
        QuestionAnswerValue__c,
        Comparison_Mode__c
      FROM ProductQuestionRecommendation__c
      WHERE
        Product__c IN :productIds
        AND AssessmentQuestion__c IN :questionIds
        AND Id NOT IN :updatedIds
    ]) {
      occupied.add(keyFor(existing, existing.AttributePicklistValue__r?.Value));
    }

    for (ProductQuestionRecommendation__c record : toValidate) {
      AttributeDefinition definition = definitions.get(record.AttributeDefinition__c);
      AssessmentQuestion question = questions.get(record.AssessmentQuestion__c);
      AttributePicklistValue value = values.get(record.AttributePicklistValue__c);
      PwEffectiveProductAttributes.Attribute actual = effective.get(record.Product__c)
        ?.get(record.AttributeDefinition__c);
      if (
        record.Product__c == null ||
        question == null ||
        definition == null ||
        !definition.IsActive ||
        actual == null ||
        actual.status != 'Active'
      ) {
        record.addError(
          'Select an accessible question and an active attribute supported by the product.'
        );
        continue;
      }
      String questionType = String.isBlank(question.ActiveVersion?.DataType)
        ? question.DataType
        : question.ActiveVersion.DataType;
      if (record.Comparison_Mode__c == 'Minimum_kW') {
        if (
          definition.DataType != 'Picklist' ||
          !NUMERIC_QUESTIONS.contains(questionType) ||
          record.AttributePicklistValue__c != null ||
          !String.isBlank(record.QuestionAnswerValue__c) ||
          actual.picklistValueIds.isEmpty()
        ) {
          record.addError('Minimum kW requires a numeric question, a supported picklist, and no specific value or answer.');
          continue;
        }
        Boolean validRatings = true;
        for (Id ratingId : actual.picklistValueIds) {
          AttributePicklistValue rating = ratings.get(ratingId);
          if (rating == null) {
            validRatings = false;
            break;
          }
          try {
            PwGuidedProductFilter.parseKilowattRating(rating.Value);
          } catch (AuraHandledException e) {
            validRatings = false;
            break;
          }
        }
        if (!validRatings) {
          record.addError('Every supported power rating must be a number followed by kW.');
          continue;
        }
      } else if (record.Comparison_Mode__c != null && record.Comparison_Mode__c != 'Exact') {
        record.addError('Select a supported comparison mode.');
        continue;
      } else if (definition.DataType == 'Picklist') {
        if (
          value == null ||
          value.Status != 'Active' ||
          value.PicklistId != definition.PicklistId ||
          !actual.picklistValueIds.contains(value.Id)
        ) {
          record.addError(
            'Select an active picklist value supported by this product and attribute.'
          );
          continue;
        }
      } else if (NUMERIC_TYPES.contains(definition.DataType)) {
        if (
          record.AttributePicklistValue__c != null ||
          !String.isBlank(record.QuestionAnswerValue__c) ||
          !NUMERIC_QUESTIONS.contains(questionType)
        ) {
          record.addError(
            'Numeric attributes require a numeric question and no picklist or answer value.'
          );
          continue;
        }
      } else {
        record.addError('Only picklist and numeric attributes are supported.');
        continue;
      }
      String key = keyFor(record, value?.Value);
      if (occupied.contains(key)) {
        record.addError('This product question recommendation already exists.');
        continue;
      }
      occupied.add(key);
      record.MappingKey__c = key;
    }
  }

  private static String keyFor(
    ProductQuestionRecommendation__c record,
    String picklistValue
  ) {
    String answer = String.isBlank(record.QuestionAnswerValue__c)
      ? picklistValue
      : record.QuestionAnswerValue__c;
    List<String> keyParts = new List<String>{
      String.valueOf(record.Product__c),
      String.valueOf(record.AssessmentQuestion__c),
      String.valueOf(record.AttributeDefinition__c),
      String.valueOf(record.AttributePicklistValue__c),
      answer
    };
    if (record.Comparison_Mode__c == 'Minimum_kW') {
      keyParts.add(record.Comparison_Mode__c);
    }
    return EncodingUtil.convertToHex(
      Crypto.generateDigest(
        'SHA-256',
        Blob.valueOf(
          JSON.serialize(keyParts)
        )
      )
    );
  }
}