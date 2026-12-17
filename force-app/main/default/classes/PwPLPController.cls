public with sharing class PwPLPController {
  private static final Integer PAGE_SIZE = 24;

  @AuraEnabled(cacheable=true)
  public static List<ProductCatalog> getCatalogs() {
    return [
      SELECT Id, Name
      FROM ProductCatalog
      WITH USER_MODE
      ORDER BY Name, Id
    ];
  }

  @AuraEnabled(cacheable=true)
  public static List<ProductCategory> getCategories(Id catalogId) {
    requireCatalog(catalogId);
    return [
      SELECT Id, Name, ParentCategoryId, SortOrder
      FROM ProductCategory
      WHERE CatalogId = :catalogId
      WITH USER_MODE
      ORDER BY SortOrder NULLS LAST, Name, Id
    ];
  }

  public class GuidedQuestion {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Id activeVersionId;
    @AuraEnabled
    public String developerName;
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String dataType;
    @AuraEnabled
    public String category;
    @AuraEnabled
    public String helpText;
    @AuraEnabled
    public List<String> options;
    @AuraEnabled
    public Map<String, String> answerHelp;

    GuidedQuestion(AssessmentQuestion question) {
      id = question.Id;
      activeVersionId = question.ActiveVersionId;
      developerName = question.DeveloperName;
      label = String.isBlank(question.ActiveVersion.QuestionText)
        ? question.Name
        : question.ActiveVersion.QuestionText;
      dataType = String.isBlank(question.ActiveVersion.DataType)
        ? question.DataType
        : question.ActiveVersion.DataType;
      category = question.QuestionCategory;
      helpText = question.ActiveVersion.HelpText;
      options = new List<String>();
      answerHelp = new Map<String, String>();
      if (question.ActiveVersion.ResponseValues != null) {
        for (
          String value : question.ActiveVersion.ResponseValues.split('\\r?\\n')
        ) {
          if (!String.isBlank(value)) {
            options.add(value.trim());
          }
        }
      }
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<GuidedQuestion> getGuidedQuestions() {
    List<GuidedQuestion> questions = new List<GuidedQuestion>();
    Map<Id, GuidedQuestion> questionsByVersion = new Map<Id, GuidedQuestion>();
    for (AssessmentQuestion question : [
      SELECT
        Id,
        Name,
        DeveloperName,
        DataType,
        QuestionCategory,
        Sequence__c,
        ActiveVersionId,
        ActiveVersion.QuestionText,
        ActiveVersion.DataType,
        ActiveVersion.ResponseValues,
        ActiveVersion.HelpText
      FROM AssessmentQuestion
      WHERE ActiveVersionId != NULL AND ActiveVersion.IsActive = TRUE
      WITH USER_MODE
      ORDER BY QuestionCategory, Sequence__c ASC NULLS LAST, Name, Id
    ]) {
      GuidedQuestion guidedQuestion = new GuidedQuestion(question);
      questions.add(guidedQuestion);
      questionsByVersion.put(question.ActiveVersionId, guidedQuestion);
    }
    if (!questionsByVersion.isEmpty()) {
      for (GuidedAnswerHelp__c answerHelp : [
        SELECT QuestionVersion__c, ResponseValue__c, HelpText__c
        FROM GuidedAnswerHelp__c
        WHERE QuestionVersion__c IN :questionsByVersion.keySet()
        WITH USER_MODE
      ]) {
        GuidedQuestion question = questionsByVersion.get(answerHelp.QuestionVersion__c);
        if (String.isBlank(answerHelp.HelpText__c) ||
            !question.options.contains(answerHelp.ResponseValue__c)) {
          continue;
        }
        if (question.answerHelp.containsKey(answerHelp.ResponseValue__c)) {
          throw new AuraHandledException('Duplicate guided answer help exists for a response. Contact your administrator.');
        }
        question.answerHelp.put(answerHelp.ResponseValue__c, answerHelp.HelpText__c);
      }
    }
    return questions;
  }

  @AuraEnabled
  public static void saveGuidedSellingResponses(String answersJson) {
    if (String.isBlank(answersJson)) {
      return;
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
    Map<String, Object> answers = (Map<String, Object>) decoded;
    Map<String, String> responseValues = new Map<String, String>();
    for (String questionId : answers.keySet()) {
      Object answer = answers.get(questionId);
      if (answer == null) {
        continue;
      }
      if (answer instanceof List<Object>) {
        List<Object> selected = (List<Object>) answer;
        if (selected.isEmpty()) {
          continue;
        }
        for (Object value : selected) {
          if (!(value instanceof String) || String.isBlank((String) value)) {
            throw new AuraHandledException('A guided answer is invalid.');
          }
        }
        responseValues.put(questionId, JSON.serialize(selected));
      } else if (answer instanceof String) {
        if (!String.isBlank((String) answer)) {
          responseValues.put(questionId, (String) answer);
        }
      } else if (answer instanceof Boolean || answer instanceof Decimal || answer instanceof Integer) {
        responseValues.put(questionId, String.valueOf(answer));
      } else {
        throw new AuraHandledException('A guided answer is invalid.');
      }
    }
    if (responseValues.isEmpty()) {
      return;
    }

    List<AssessmentQuestion> questions = [
      SELECT Id, Name, ActiveVersionId
      FROM AssessmentQuestion
      WHERE Id IN :responseValues.keySet()
        AND ActiveVersionId != NULL AND ActiveVersion.IsActive = TRUE
      WITH USER_MODE
    ];
    if (questions.size() != responseValues.size()) {
      throw new AuraHandledException('A guided question is unavailable or no longer active.');
    }
    Assessment assessment = new Assessment(
      Name = 'Guided Selling',
      AssessmentStatus = 'Completed'
    );
    insert as user assessment;
    List<AssessmentQuestionResponse> responses = new List<AssessmentQuestionResponse>();
    for (AssessmentQuestion question : questions) {
      responses.add(new AssessmentQuestionResponse(
        Name = question.Name,
        AssessmentId = assessment.Id,
        AssessmentQuestionId = question.ActiveVersionId,
        ResponseText = responseValues.get(String.valueOf(question.Id))
      ));
    }
    insert as user responses;
  }

  public class QuoteLinesSummary {
    @AuraEnabled public Decimal totalPrice;
    @AuraEnabled public String currencyCode;
    @AuraEnabled public List<QuoteLineItem> lines;
  }

  public class GuidedAttributeDefault {
    @AuraEnabled public Id attributeId;
    @AuraEnabled public String label;
    @AuraEnabled public Object value;
    @AuraEnabled public Id picklistValueId;
  }

  @AuraEnabled(cacheable=true)
  public static List<GuidedAttributeDefault> getGuidedAttributeDefaults(Id productId, String answersJson) {
    if (productId == null || productId.getSObjectType() != Product2.SObjectType) {
      throw new AuraHandledException('Select a valid product.');
    }
    if (String.isBlank(answersJson)) {
      return new List<GuidedAttributeDefault>();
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
    Map<String, Object> answers = (Map<String, Object>) decoded;
    if (answers.isEmpty()) {
      return new List<GuidedAttributeDefault>();
    }
    List<ProductQuestionRecommendation__c> mappings = [
      SELECT AssessmentQuestion__c, AssessmentQuestion__r.ActiveVersionId,
        AssessmentQuestion__r.ActiveVersion.IsActive,
        AssessmentQuestion__r.ActiveVersion.DataType,
        AssessmentQuestion__r.DataType,
        AttributeDefinition__c, AttributeDefinition__r.Name,
        AttributeDefinition__r.DataType, AttributeDefinition__r.IsActive,
        AttributeDefinition__r.PicklistId,
        AttributePicklistValue__c, AttributePicklistValue__r.Value,
        AttributePicklistValue__r.Status, AttributePicklistValue__r.PicklistId,
        QuestionAnswerValue__c, Comparison_Mode__c
      FROM ProductQuestionRecommendation__c
      WHERE Product__c = :productId AND IsActive__c = TRUE
        AND Assign_Answer_To_Attribute__c = TRUE
      WITH USER_MODE
      ORDER BY Id
    ];
    return resolveGuidedAttributeDefaults(mappings, answers);
  }

  @TestVisible
  private static List<GuidedAttributeDefault> resolveGuidedAttributeDefaults(
    List<ProductQuestionRecommendation__c> mappings, Map<String, Object> answers
  ) {
    Map<Id, GuidedAttributeDefault> defaults = new Map<Id, GuidedAttributeDefault>();
    for (ProductQuestionRecommendation__c mapping : mappings) {
      Object answer = answers.get(String.valueOf(mapping.AssessmentQuestion__c));
      if (answer instanceof List<Object>) {
        List<Object> selected = (List<Object>) answer;
        answer = selected.isEmpty() ? null : selected[0];
      }
      if (answer == null || (answer instanceof String && String.isBlank((String) answer))) {
        continue;
      }
      if (!(answer instanceof String) && !(answer instanceof Boolean) &&
          !(answer instanceof Decimal) && !(answer instanceof Integer)) {
        throw new AuraHandledException('A guided answer is invalid.');
      }
      if (mapping.AssessmentQuestion__r.ActiveVersionId == null ||
          !mapping.AssessmentQuestion__r.ActiveVersion.IsActive ||
          !mapping.AttributeDefinition__r.IsActive ||
          (mapping.Comparison_Mode__c != null && mapping.Comparison_Mode__c != 'Exact')) {
        throw new AuraHandledException('A guided answer assignment is no longer valid. Contact your administrator.');
      }
      GuidedAttributeDefault item = new GuidedAttributeDefault();
      item.attributeId = mapping.AttributeDefinition__c;
      item.label = mapping.AttributeDefinition__r.Name;
      String type = mapping.AttributeDefinition__r.DataType;
      if (type == 'Picklist') {
        String expected = String.isBlank(mapping.QuestionAnswerValue__c)
          ? mapping.AttributePicklistValue__r?.Value : mapping.QuestionAnswerValue__c;
        if (expected == null || !expected.equals(String.valueOf(answer))) {
          continue;
        }
        if (mapping.AttributePicklistValue__c == null ||
            mapping.AttributePicklistValue__r.Status != 'Active' ||
            mapping.AttributePicklistValue__r.PicklistId != mapping.AttributeDefinition__r.PicklistId) {
          throw new AuraHandledException('An assigned picklist value is unavailable. Contact your administrator.');
        }
        item.picklistValueId = mapping.AttributePicklistValue__c;
        item.value = mapping.AttributePicklistValue__r.Value;
      } else if (new Set<String>{ 'Number', 'Currency', 'Percent' }.contains(type)) {
        String questionType = String.isBlank(mapping.AssessmentQuestion__r.ActiveVersion.DataType)
          ? mapping.AssessmentQuestion__r.DataType : mapping.AssessmentQuestion__r.ActiveVersion.DataType;
        if (!new Set<String>{ 'Integer', 'Decimal', 'Currency' }.contains(questionType) ||
            answer instanceof Boolean || mapping.AttributePicklistValue__c != null) {
          throw new AuraHandledException('A numeric attribute assignment requires a numeric answer.');
        }
        try {
          item.value = Decimal.valueOf(String.valueOf(answer));
        } catch (System.TypeException e) {
          throw new AuraHandledException('A guided numeric answer is invalid.');
        }
        if (questionType == 'Integer' && (Decimal) item.value != ((Decimal) item.value).setScale(0)) {
          throw new AuraHandledException('A guided integer answer must be a whole number.');
        }
      } else {
        throw new AuraHandledException('Only picklist and numeric attribute assignments are supported.');
      }
      GuidedAttributeDefault existing = defaults.get(item.attributeId);
      if (existing != null && (existing.picklistValueId != item.picklistValueId ||
          !String.valueOf(existing.value).equals(String.valueOf(item.value)))) {
        throw new AuraHandledException('Guided answers assign conflicting values to the same attribute. Contact your administrator.');
      }
      defaults.put(item.attributeId, item);
    }
    return defaults.values();
  }

  @AuraEnabled
  public static QuoteLinesSummary getQuoteLines(Id quoteId) {
    if (quoteId == null || quoteId.getSObjectType() != Quote.SObjectType) {
      throw new AuraHandledException('Open the catalog from a valid quote.');
    }
    Boolean multiCurrency = UserInfo.isMultiCurrencyOrganization();
    List<SObject> quotes = Database.queryWithBinds(
      'SELECT Id, TotalPrice' + (multiCurrency ? ', CurrencyIsoCode' : '') +
        ' FROM Quote WHERE Id = :quoteId LIMIT 1',
      new Map<String, Object>{ 'quoteId' => quoteId },
      AccessLevel.USER_MODE
    );
    if (quotes.isEmpty()) {
      throw new AuraHandledException('The quote is unavailable.');
    }
    QuoteLinesSummary summary = new QuoteLinesSummary();
    summary.totalPrice = (Decimal) quotes[0].get('TotalPrice');
    summary.currencyCode = multiCurrency
      ? (String) quotes[0].get('CurrencyIsoCode')
      : UserInfo.getDefaultCurrency();
    summary.lines = [
      SELECT Id, Product2.Name, Quantity
      FROM QuoteLineItem
      WHERE QuoteId = :quoteId AND ParentQuoteLineItemId = NULL
      WITH USER_MODE
      ORDER BY CreatedDate, Id
    ];
    return summary;
  }

  public class ProductCard {
    @AuraEnabled
    public Id Id;
    @AuraEnabled
    public String Name;
    @AuraEnabled
    public String Description;
    @AuraEnabled
    public String DisplayUrl;
    @AuraEnabled
    public Boolean IsConfigurable;

    ProductCard(Product2 product, Boolean configurable) {
      this.Id = product.Id;
      this.Name = product.Name;
      this.Description = product.Description;
      this.DisplayUrl = product.DisplayUrl;
      this.IsConfigurable = configurable;
    }
  }

  @AuraEnabled
  public static List<ProductCard> getProducts(
    Id catalogId,
    Id categoryId,
    String searchTerm,
    String afterName,
    Id afterId,
    String answersJson
  ) {
    if ((afterName == null) != (afterId == null)) {
      throw new AuraHandledException('The product page cursor is invalid.');
    }
    String term = String.isBlank(searchTerm) ? '' : searchTerm.trim();
    if (term.length() > 100) {
      throw new AuraHandledException('Search must be 100 characters or fewer.');
    }

    List<ProductCategory> categories = getCategories(catalogId);
    Set<Id> categoryIds = new Set<Id>();
    if (categoryId == null) {
      for (ProductCategory category : categories) {
        categoryIds.add(category.Id);
      }
    } else {
      Boolean found = false;
      for (ProductCategory category : categories) {
        if (category.Id == categoryId) {
          found = true;
          break;
        }
      }
      if (!found) {
        throw new AuraHandledException(
          'The selected category is unavailable in this catalog.'
        );
      }
      categoryIds.add(categoryId);
      Boolean added = true;
      while (added) {
        added = false;
        for (ProductCategory category : categories) {
          if (
            category.ParentCategoryId != null &&
            categoryIds.contains(category.ParentCategoryId) &&
            !categoryIds.contains(category.Id)
          ) {
            categoryIds.add(category.Id);
            added = true;
          }
        }
      }
    }
    if (categoryIds.isEmpty()) {
      return new List<ProductCard>();
    }

    String pattern =
      '%' +
      term.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') +
      '%';
    Integer fetchLimit = PAGE_SIZE + 1;
    PwGuidedProductFilter.Filter filter = PwGuidedProductFilter.fromJson(
      answersJson
    );
    Boolean filtering = !filter.answers.isEmpty();
    Set<Id> candidates = filter.candidateIds();
    if (filtering && candidates.isEmpty()) {
      return new List<ProductCard>();
    }
    List<Product2> products = new List<Product2>();
    String cursorName = afterName;
    Id cursorId = afterId;
    while (products.size() < fetchLimit) {
      String query =
        'SELECT Id, Name, Description, DisplayUrl, Type, ConfigureDuringSale' +
        ' FROM Product2 WHERE IsActive = TRUE AND Name LIKE :pattern' +
        ' AND Id IN (SELECT ProductId FROM ProductCategoryProduct' +
        ' WHERE CatalogId = :catalogId AND ProductCategoryId IN :categoryIds)' +
        (filtering ? ' AND Id IN :candidates' : '') +
        (cursorId == null ? '' : ' AND (Name > :cursorName OR (Name = :cursorName AND Id > :cursorId))') +
        ' ORDER BY Name, Id LIMIT :fetchLimit';
      List<Product2> batch = Database.queryWithBinds(
        query,
        new Map<String, Object>{
          'pattern' => pattern,
          'catalogId' => catalogId,
          'categoryIds' => categoryIds,
          'candidates' => candidates,
          'cursorName' => cursorName,
          'cursorId' => cursorId,
          'fetchLimit' => fetchLimit
        },
        AccessLevel.USER_MODE
      );
      if (batch.isEmpty()) {
        break;
      }
      Set<Id> matchedIds = filtering ? filter.matchingIds(batch) : null;
      for (Product2 product : batch) {
        if (!filtering || matchedIds.contains(product.Id)) {
          products.add(product);
          if (products.size() == fetchLimit) {
            break;
          }
        }
      }
      if (!filtering || batch.size() < fetchLimit) {
        break;
      }
      Product2 last = batch[batch.size() - 1];
      cursorName = last.Name;
      cursorId = last.Id;
    }
    Set<Id> configurable = configurableIds(products);
    List<ProductCard> cards = new List<ProductCard>();
    for (Product2 product : products) {
      cards.add(new ProductCard(product, configurable.contains(product.Id)));
    }
    return cards;
  }

  /**
   * Builds the ProductConfig.ConfiguratorContext payload for a new root line, matching the shape
   * Revenue Cloud uses when a product is added from the catalog: a temporary "ref_" line that the
   * configurator's Data Manager creates on the quote only when the user saves.
   */
  @AuraEnabled
  public static ProductConfig.ConfiguratorContext getConfiguratorContext(
    Id quoteId,
    Id productId
  ) {
    if (quoteId == null || quoteId.getSObjectType() != Quote.SObjectType) {
      throw new AuraHandledException('Open the catalog from a valid quote.');
    }
    if (
      productId == null ||
      productId.getSObjectType() != Product2.SObjectType
    ) {
      throw new AuraHandledException('Select a valid product.');
    }
    List<Product2> products = [
      SELECT Id, Name, ProductCode, BasedOnId, Type, ConfigureDuringSale
      FROM Product2
      WHERE Id = :productId AND IsActive = TRUE
      WITH USER_MODE
      LIMIT 1
    ];
    if (products.isEmpty() || configurableIds(products).isEmpty()) {
      throw new AuraHandledException('This product is not configurable.');
    }
    Product2 product = products[0];

    Boolean multiCurrency = UserInfo.isMultiCurrencyOrganization();
    List<SObject> quotes = Database.queryWithBinds(
      'SELECT Id, Pricebook2Id' +
        (multiCurrency ? ', CurrencyIsoCode' : '') +
        ' FROM Quote WHERE Id = :quoteId LIMIT 1',
      new Map<String, Object>{ 'quoteId' => quoteId },
      AccessLevel.USER_MODE
    );
    if (quotes.isEmpty()) {
      throw new AuraHandledException('The quote is unavailable.');
    }
    Id pricebookId = (Id) quotes[0].get('Pricebook2Id');
    if (pricebookId == null) {
      throw new AuraHandledException(
        'Select a price book on the quote before configuring products.'
      );
    }
    String currencyCode = multiCurrency
      ? (String) quotes[0].get('CurrencyIsoCode')
      : null;

    List<ProductSellingModelOption> defaultModels = [
      SELECT ProductSellingModelId, ProductSellingModel.Status
      FROM ProductSellingModelOption
      WHERE Product2Id = :productId AND IsDefault = TRUE
      WITH USER_MODE
      LIMIT 2
    ];
    if (defaultModels.size() > 1) {
      throw new AuraHandledException('This product has multiple default selling models.');
    }
    Id defaultModelId = defaultModels.isEmpty()
      ? null
      : defaultModels[0].ProductSellingModelId;
    if (!defaultModels.isEmpty() && defaultModels[0].ProductSellingModel.Status != 'Active') {
      throw new AuraHandledException('This product\'s default selling model is not active.');
    }
    List<PricebookEntry> entries = Database.queryWithBinds(
      'SELECT Id, UnitPrice, ProductSellingModelId, ProductSellingModel.Status,' +
        ' ProductSellingModel.SellingModelType, ProductSellingModel.PricingTermUnit' +
        ' FROM PricebookEntry WHERE Product2Id = :productId' +
        ' AND Pricebook2Id = :pricebookId AND IsActive = TRUE' +
        (multiCurrency ? ' AND CurrencyIsoCode = :currencyCode' : '') +
        (defaultModelId == null ? '' : ' AND ProductSellingModelId = :defaultModelId') +
        ' ORDER BY Id LIMIT 2',
      new Map<String, Object>{
        'productId' => productId,
        'pricebookId' => pricebookId,
        'currencyCode' => currencyCode,
        'defaultModelId' => defaultModelId
      },
      AccessLevel.USER_MODE
    );
    if (entries.isEmpty()) {
      throw new AuraHandledException(
        'This product has no active price' +
          (defaultModelId == null ? '' : ' for its default selling model') +
          ' in the quote\'s price book' +
          (multiCurrency ? ' for ' + currencyCode : '') +
          '.'
      );
    }
    if (entries.size() > 1) {
      throw new AuraHandledException(
        'This product has multiple matching prices. Review its selling model and price book.'
      );
    }
    PricebookEntry entry = entries[0];
    if (entry.ProductSellingModelId != null && entry.ProductSellingModel.Status != 'Active') {
      throw new AuraHandledException('This product\'s selling model is not active.');
    }

    String refId = 'ref_' + UUID.randomUUID().toString().replace('-', '_');
    ProductConfig.SalesTransactionItem node = new ProductConfig.SalesTransactionItem();
    node.id = refId;
    node.businessObjectType = 'QuoteLineItem';
    node.salesTransactionItemSource = refId;
    node.product = product.Id;
    node.productName = product.Name;
    node.productCode = product.ProductCode;
    node.productBasedOn = product.BasedOnId;
    node.pricebookEntry = entry.Id;
    node.productSellingModel = entry.ProductSellingModelId;
    node.sellingModelType = entry.ProductSellingModel?.SellingModelType;
    node.pricingTermUnit = entry.ProductSellingModel?.PricingTermUnit;
    node.unitPrice = entry.UnitPrice;
    node.quantity = 1;

    ProductConfig.ConfiguratorContext context = new ProductConfig.ConfiguratorContext();
    context.transactionId = quoteId;
    context.transactionLineId = refId;
    context.currentTransactionLineId = refId;
    context.parentName = 'Quote';
    context.origin = 'Quote';
    context.addedNodes = new List<ProductConfig.SalesTransactionItem>{ node };
    context.contextId = null;
    context.transactionLineGroupId = null;
    context.explainabilityEnabled = false;
    return context;
  }

  @AuraEnabled
  public static String saveConfiguration(Id quoteId, String contextId, String rootReference) {
    if (quoteId == null || quoteId.getSObjectType() != Quote.SObjectType ||
        String.isBlank(contextId) || String.isBlank(rootReference) ||
        !rootReference.startsWith('ref_')) {
      throw new AuraHandledException('The configuration session is invalid.');
    }
    List<Quote> quotes = [SELECT Id FROM Quote WHERE Id = :quoteId WITH USER_MODE LIMIT 1];
    if (quotes.isEmpty() || !Quote.SObjectType.getDescribe().isUpdateable()) {
      throw new AuraHandledException('The quote is unavailable or cannot be updated.');
    }

    Map<String, Object> input = new Map<String, Object>{
      'contextId' => contextId,
      'queryPaths' => new List<Object>{
        new Map<String, Object>{
          'dataPath' => new List<String>{ String.valueOf(quoteId), rootReference }
        }
      }
    };
    Map<String, Object> contextResult = new Context.IndustriesContext()
      .queryContextRecordsAndChildren(input);
    if (contextResult.get('isSuccess') != true) {
      throw new AuraHandledException('The configuration session could not be verified.');
    }
    List<Object> paths = (List<Object>) contextResult.get('queryResults');
    if (paths == null || paths.size() != 1) {
      throw new AuraHandledException('The configuration does not belong to this quote.');
    }
    Map<String, Object> path = (Map<String, Object>) paths[0];
    Map<String, Object> representation = (Map<String, Object>) path.get('queryResultLeanerRepresentation');
    List<Object> roots = representation == null ? null : (List<Object>) representation.get('queryRecords');
    if (roots == null || roots.size() != 1) {
      throw new AuraHandledException('The configured root line could not be verified.');
    }
    Map<String, Object> root = (Map<String, Object>) roots[0];
    Map<String, Object> record = (Map<String, Object>) root.get('record');
    if (record == null || record.get('contextDataRecordId') != rootReference ||
        record.get('businessObjectType') != 'QuoteLineItem') {
      throw new AuraHandledException('The configured root line could not be verified.');
    }
    Map<String, Object> values = (Map<String, Object>) record.get('attributesAndValues');
    Id productId = (Id) values.get('Product');
    Map<Id, String> expectedAttributes = new Map<Id, String>();
    for (Object childValue : (List<Object>) root.get('childQueryRecords')) {
      Map<String, Object> child = (Map<String, Object>) childValue;
      Map<String, Object> childRecord = (Map<String, Object>) child.get('record');
      if (childRecord.get('businessObjectType') == 'QuoteLineItemAttribute') {
        Map<String, Object> attribute = (Map<String, Object>) childRecord.get('attributesAndValues');
        Id definitionId = (Id) attribute.get('AttributeKey');
        if (definitionId == null || expectedAttributes.containsKey(definitionId)) {
          throw new AuraHandledException('The configured attributes could not be verified.');
        }
        Object attributeValue = attribute.get('AttributeValue');
        expectedAttributes.put(definitionId, attributeValue == null ? null : String.valueOf(attributeValue));
      }
    }

    Set<Id> previousIds = new Map<Id, QuoteLineItem>([
      SELECT Id FROM QuoteLineItem
      WHERE QuoteId = :quoteId AND Product2Id = :productId
      WITH USER_MODE
    ]).keySet();
    RevSalesTrxn.RecordResource quoteRecord = new RevSalesTrxn.RecordResource(
      Quote.SObjectType, 'PATCH', quoteId
    );
    RevSalesTrxn.GraphRequest graph = new RevSalesTrxn.GraphRequest(
      'updateQuote',
      new List<RevSalesTrxn.RecordWithReferenceRequest>{
        new RevSalesTrxn.RecordWithReferenceRequest('refQuote', quoteRecord)
      }
    );
    RevSalesTrxn.ConfigurationOptionsInput options = new RevSalesTrxn.ConfigurationOptionsInput();
    options.validateProductCatalog = true;
    options.validateAmendRenewCancel = true;
    options.executeConfigurationRules = true;
    options.addDefaultConfiguration = false;
    RevSalesTrxn.PlaceSalesTransactionResponse response = RevSalesTrxn.PlaceSalesTransactionExecutor.execute(
      graph, RevSalesTrxn.PricingPreferenceEnum.SYSTEM,
      RevSalesTrxn.ConfigurationExecutionEnum.FORCE, options, contextId
    );
    if (response == null || response.isSuccess != true ||
        response.salesTransactionId != String.valueOf(quoteId) ||
        String.isNotBlank(response.statusUrl)) {
      return 'The save could not be confirmed. Check the quote before trying again. ' +
        (response == null ? '' : JSON.serialize(response.errorResponse));
    }

    List<QuoteLineItem> newLines = [
      SELECT Id FROM QuoteLineItem
      WHERE QuoteId = :quoteId AND Product2Id = :productId AND Id NOT IN :previousIds
      WITH USER_MODE
    ];
    if (newLines.size() != 1) {
      return 'The save was submitted, but the new quote line could not be verified. Check the quote before trying again.';
    }
    Id savedLineId = newLines[0].Id;
    Map<Id, QuoteLineItemAttribute> savedAttributes = new Map<Id, QuoteLineItemAttribute>();
    for (QuoteLineItemAttribute attribute : [
      SELECT AttributeDefinitionId, AttributeDefinition.DataType, AttributeValue FROM QuoteLineItemAttribute
      WHERE QuoteLineItemId = :savedLineId WITH USER_MODE
    ]) {
      savedAttributes.put(attribute.AttributeDefinitionId, attribute);
    }
    for (Id definitionId : expectedAttributes.keySet()) {
      if (!savedAttributes.containsKey(definitionId) ||
          !savedAttributeMatches(
            expectedAttributes.get(definitionId),
            savedAttributes.get(definitionId).AttributeValue,
            savedAttributes.get(definitionId).AttributeDefinition.DataType
          )) {
        return 'The quote line was created, but its attributes could not be verified. Check the quote before trying again.';
      }
    }
    return null;
  }

  @TestVisible
  private static Boolean savedAttributeMatches(String expected, String actual, String dataType) {
    if (expected == actual) {
      return true;
    }
    if (expected == null || actual == null ||
        !new Set<String>{ 'Number', 'Currency', 'Percent' }.contains(dataType)) {
      return false;
    }
    try {
      return Decimal.valueOf(expected) == Decimal.valueOf(actual);
    } catch (System.TypeException e) {
      return false;
    }
  }

  // Mirrors the standard discovery rule: products that allow configuration during sale and are
  // bundles or have attributes.
  private static Set<Id> configurableIds(List<Product2> products) {
    Set<Id> result = new Set<Id>();
    Set<Id> candidates = new Set<Id>();
    for (Product2 product : products) {
      if (product.ConfigureDuringSale == 'NotAllowed') {
        continue;
      }
      if (product.Type == 'Bundle') {
        result.add(product.Id);
      } else {
        candidates.add(product.Id);
      }
    }
    if (
      !candidates.isEmpty() &&
      Schema.SObjectType.ProductAttributeDefinition.isAccessible()
    ) {
      for (AggregateResult row : [
        SELECT Product2Id
        FROM ProductAttributeDefinition
        WHERE Product2Id IN :candidates
        WITH USER_MODE
        GROUP BY Product2Id
      ]) {
        result.add((Id) row.get('Product2Id'));
      }
    }
    return result;
  }

  private static void requireCatalog(Id catalogId) {
    if (
      catalogId == null ||
      catalogId.getSObjectType() != ProductCatalog.SObjectType
    ) {
      throw new AuraHandledException('Select a valid product catalog.');
    }
    List<ProductCatalog> catalogs = [
      SELECT Id
      FROM ProductCatalog
      WHERE Id = :catalogId
      WITH USER_MODE
      LIMIT 1
    ];
    if (catalogs.isEmpty()) {
      throw new AuraHandledException('The selected catalog is unavailable.');
    }
  }
}