public with sharing class PwGuidedProductFilter {
  private static final Set<String> NUMERIC_TYPES = new Set<String>{
    'Number', 'Currency', 'Percent'
  };

  public class Filter {
    public Map<Id, Set<String>> answers = new Map<Id, Set<String>>();
    public Map<Id, Map<Id, List<ProductQuestionRecommendation__c>>> mappings =
      new Map<Id, Map<Id, List<ProductQuestionRecommendation__c>>>();

    public Set<Id> candidateIds() {
      Set<Id> ids = new Set<Id>();
      for (Id productId : mappings.keySet()) {
        if (mappings.get(productId).size() == answers.size()) {
          ids.add(productId);
        }
      }
      return ids;
    }

    public Set<Id> matchingIds(List<Product2> products) {
      Set<Id> productIds = new Map<Id, Product2>(products).keySet();
      Map<Id, Map<Id, PwEffectiveProductAttributes.Attribute>> effective = PwEffectiveProductAttributes.getForProducts(
        productIds
      );
      Set<Id> ratingIds = new Set<Id>();
      for (Id productId : productIds) {
        for (List<ProductQuestionRecommendation__c> questionMappings : mappings.get(productId).values()) {
          for (ProductQuestionRecommendation__c mapping : questionMappings) {
            if (mapping.Comparison_Mode__c == 'Minimum_kW') {
              PwEffectiveProductAttributes.Attribute attribute = effective.get(productId).get(mapping.AttributeDefinition__c);
              if (attribute != null && attribute.status == 'Active') {
                ratingIds.addAll(attribute.picklistValueIds);
              }
            }
          }
        }
      }
      Map<Id, Decimal> ratings = new Map<Id, Decimal>();
      if (!ratingIds.isEmpty()) {
        for (AttributePicklistValue rating : [
          SELECT Id, Value FROM AttributePicklistValue WHERE Id IN :ratingIds WITH USER_MODE
        ]) {
          ratings.put(rating.Id, parseKilowattRating(rating.Value));
        }
        if (ratings.size() != ratingIds.size()) {
          throw new AuraHandledException('A supported power rating is unavailable.');
        }
      }
      Set<Id> matches = new Set<Id>();
      for (Id productId : productIds) {
        Boolean productMatches = true;
        for (Id questionId : answers.keySet()) {
          Boolean questionMatches = false;
          for (
            ProductQuestionRecommendation__c mapping : mappings.get(productId)
              .get(questionId)
          ) {
            PwEffectiveProductAttributes.Attribute attribute = effective.get(
                productId
              )
              .get(mapping.AttributeDefinition__c);
            if (matchesMapping(mapping, attribute, answers.get(questionId), ratings)) {
              questionMatches = true;
              break;
            }
          }
          if (!questionMatches) {
            productMatches = false;
            break;
          }
        }
        if (productMatches) {
          matches.add(productId);
        }
      }
      return matches;
    }
  }

  public static Filter fromJson(String answersJson) {
    Filter filter = new Filter();
    if (String.isBlank(answersJson)) {
      return filter;
    }
    Object decoded;
    try {
      decoded = JSON.deserializeUntyped(answersJson);
    } catch (System.JSONException e) {
      throw new AuraHandledException('Guided answers could not be read.');
    }
    if (!(decoded instanceof Map<String, Object>)) {
      throw new AuraHandledException('Guided answers are invalid.');
    }
    Map<String, Object> submitted = (Map<String, Object>) decoded;
    for (String key : submitted.keySet()) {
      Id questionId;
      try {
        questionId = Id.valueOf(key);
      } catch (System.StringException e) {
        throw new AuraHandledException('A guided question ID is invalid.');
      }
      if (questionId.getSObjectType() != AssessmentQuestion.SObjectType) {
        throw new AuraHandledException('A guided question ID is invalid.');
      }
      Object raw = submitted.get(key);
      if (raw == null) {
        continue;
      }
      List<Object> items = raw instanceof List<Object>
        ? (List<Object>) raw
        : new List<Object>{ raw };
      Set<String> answers = new Set<String>();
      for (Object item : items) {
        if (item == null) {
          continue;
        }
        if (
          !(item instanceof String) &&
          !(item instanceof Boolean) &&
          !(item instanceof Decimal) &&
          !(item instanceof Integer)
        ) {
          throw new AuraHandledException('A guided answer is invalid.');
        }
        String text = String.valueOf(item);
        if (!String.isBlank(text)) {
          answers.add(text);
        }
      }
      if (!answers.isEmpty()) {
        filter.answers.put(questionId, answers);
      }
    }
    if (filter.answers.isEmpty()) {
      return filter;
    }
    Set<Id> questionIds = filter.answers.keySet();
    List<AssessmentQuestion> questions = [
      SELECT Id, Do_Not_Filter_Products__c
      FROM AssessmentQuestion
      WHERE Id IN :questionIds AND ActiveVersionId != NULL AND ActiveVersion.IsActive = TRUE
      WITH USER_MODE
    ];
    if (questions.size() != questionIds.size()) {
      throw new AuraHandledException('A guided question is no longer available.');
    }
    for (AssessmentQuestion question : questions) {
      if (question.Do_Not_Filter_Products__c) {
        filter.answers.remove(question.Id);
      }
    }
    if (filter.answers.isEmpty()) {
      return filter;
    }
    questionIds = filter.answers.keySet();
    for (ProductQuestionRecommendation__c mapping : [
      SELECT
        Product__c,
        AssessmentQuestion__c,
        AttributeDefinition__c,
        AttributeDefinition__r.DataType,
        AttributeDefinition__r.IsActive,
        AttributePicklistValue__c,
        AttributePicklistValue__r.Value,
        AttributePicklistValue__r.Status,
        QuestionAnswerValue__c,
        Comparison_Mode__c
      FROM ProductQuestionRecommendation__c
      WHERE
        AssessmentQuestion__c IN :questionIds
        AND IsActive__c = TRUE
        AND Product__c != NULL
      WITH USER_MODE
    ]) {
      String type = mapping.AttributeDefinition__r.DataType;
      Boolean minimumRating = mapping.Comparison_Mode__c == 'Minimum_kW';
      if (minimumRating && type != 'Picklist') {
        throw new AuraHandledException('A minimum kW recommendation must use a picklist attribute.');
      }
      if (minimumRating) {
        for (String answer : filter.answers.get(mapping.AssessmentQuestion__c)) {
          parseMinimumKilowatts(answer);
        }
      }
      if (mapping.Comparison_Mode__c != null && mapping.Comparison_Mode__c != 'Exact' && !minimumRating) {
        throw new AuraHandledException('A recommendation has an unsupported comparison mode.');
      }
      if (
        !mapping.AttributeDefinition__r.IsActive ||
        (type == 'Picklist' && !minimumRating && mapping.AttributePicklistValue__r?.Status != 'Active')
      ) {
        continue;
      }
      String expected = String.isBlank(mapping.QuestionAnswerValue__c)
        ? mapping.AttributePicklistValue__r?.Value
        : mapping.QuestionAnswerValue__c;
      if (
        !minimumRating && !NUMERIC_TYPES.contains(type) &&
        !filter.answers.get(mapping.AssessmentQuestion__c).contains(expected)
      ) {
        continue;
      }
      if (!filter.mappings.containsKey(mapping.Product__c)) {
        filter.mappings.put(
          mapping.Product__c,
          new Map<Id, List<ProductQuestionRecommendation__c>>()
        );
      }
      Map<Id, List<ProductQuestionRecommendation__c>> byQuestion = filter.mappings.get(
        mapping.Product__c
      );
      if (!byQuestion.containsKey(mapping.AssessmentQuestion__c)) {
        byQuestion.put(
          mapping.AssessmentQuestion__c,
          new List<ProductQuestionRecommendation__c>()
        );
      }
      byQuestion.get(mapping.AssessmentQuestion__c).add(mapping);
    }
    return filter;
  }

  private static Boolean matchesMapping(
    ProductQuestionRecommendation__c mapping,
    PwEffectiveProductAttributes.Attribute attribute,
    Set<String> answers,
    Map<Id, Decimal> ratings
  ) {
    if (attribute == null || attribute.status != 'Active') {
      return false;
    }
    String type = mapping.AttributeDefinition__r.DataType;
    if (mapping.Comparison_Mode__c == 'Minimum_kW') {
      for (String answer : answers) {
        Decimal minimum = parseMinimumKilowatts(answer);
        for (Id ratingId : attribute.picklistValueIds) {
          if (ratings.get(ratingId) >= minimum) {
            return true;
          }
        }
      }
      return false;
    }
    if (type == 'Picklist') {
      return attribute.picklistValueIds.contains(mapping.AttributePicklistValue__c);
    }
    if (!NUMERIC_TYPES.contains(type)) {
      return false;
    }
    Decimal minimum = parseBound(attribute.minimumValue);
    Decimal maximum = parseBound(attribute.maximumValue);
    if (minimum != null && maximum != null && minimum > maximum) {
      throw new AuraHandledException('A product attribute has an invalid numeric range.');
    }
    for (String answer : answers) {
      Decimal numericAnswer;
      try {
        numericAnswer = Decimal.valueOf(answer);
      } catch (System.TypeException e) {
        throw new AuraHandledException('Enter a valid numeric answer.');
      }
      if ((minimum == null || numericAnswer >= minimum) && (maximum == null || numericAnswer <= maximum)) {
        return true;
      }
    }
    return false;
  }

  @TestVisible
  private static Decimal parseMinimumKilowatts(String answer) {
    Decimal minimum;
    try {
      minimum = Decimal.valueOf(answer);
    } catch (System.TypeException e) {
      throw new AuraHandledException('Enter a valid minimum kW output.');
    }
    if (minimum < 0) {
      throw new AuraHandledException('Enter a non-negative minimum kW output.');
    }
    return minimum;
  }

  public static Decimal parseKilowattRating(String value) {
    Matcher match = Pattern.compile('(?i)^\\s*(\\d+(?:\\.\\d+)?)\\s*kw\\s*$')
      .matcher(value == null ? '' : value);
    if (!match.matches()) {
      throw new AuraHandledException('A supported power rating must be a number followed by kW.');
    }
    try {
      return Decimal.valueOf(match.group(1));
    } catch (System.TypeException e) {
      throw new AuraHandledException('A supported power rating is invalid.');
    }
  }

  private static Decimal parseBound(String value) {
    if (String.isBlank(value)) {
      return null;
    }
    try {
      return Decimal.valueOf(value);
    } catch (System.TypeException e) {
      throw new AuraHandledException('A product attribute has an invalid numeric limit.');
    }
  }
}