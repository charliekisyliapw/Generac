@IsTest
private class PwPLPControllerTest {
  private static ProductQuestionRecommendation__c assignment(String questionId, String attributeId, String answer, String valueId, String value) {
    return (ProductQuestionRecommendation__c) JSON.deserialize(JSON.serialize(new Map<String, Object>{
      'AssessmentQuestion__c' => questionId,
      'AssessmentQuestion__r' => new Map<String, Object>{
        'ActiveVersionId' => '0lF000000000001AAA', 'DataType' => 'Multiselect',
        'ActiveVersion' => new Map<String, Object>{ 'IsActive' => true, 'DataType' => 'Multiselect' }
      },
      'AttributeDefinition__c' => attributeId,
      'AttributeDefinition__r' => new Map<String, Object>{
        'Name' => 'Voltage', 'DataType' => 'Picklist', 'IsActive' => true, 'PicklistId' => '0v5000000000001AAA'
      },
      'AttributePicklistValue__c' => valueId,
      'AttributePicklistValue__r' => new Map<String, Object>{
        'Value' => value, 'Status' => 'Active', 'PicklistId' => '0v5000000000001AAA'
      },
      'QuestionAnswerValue__c' => answer
    }), ProductQuestionRecommendation__c.class);
  }

  private static ProductQuestionRecommendation__c numericAssignment(String questionId, String questionType) {
    ProductQuestionRecommendation__c numeric = assignment(questionId, '0tj000000000001AAA', null, null, null);
    numeric.AttributeDefinition__r.DataType = 'Number';
    numeric.AssessmentQuestion__r = (AssessmentQuestion) JSON.deserialize(JSON.serialize(new Map<String, Object>{
      'ActiveVersionId' => '0lF000000000001AAA',
      'ActiveVersion' => new Map<String, Object>{ 'DataType' => questionType, 'IsActive' => true }
    }), AssessmentQuestion.class);
    return numeric;
  }

  private static void assertAssignmentRejected(ProductQuestionRecommendation__c mapping, Object answer) {
    try {
      PwPLPController.resolveGuidedAttributeDefaults(
        new List<ProductQuestionRecommendation__c>{ mapping },
        new Map<String, Object>{ String.valueOf(mapping.AssessmentQuestion__c) => answer }
      );
      System.assert(false, 'Invalid assignments must not produce defaults.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void validatesDefaultRequestsAndLeavesUnmappedProductsUnchanged() {
    Id productId = [SELECT Id FROM Product2 LIMIT 1].Id;
    for (String answers : new List<String>{ null, '{}', '{"unmapped":"Yes"}' }) {
      System.assertEquals(0, PwPLPController.getGuidedAttributeDefaults(productId, answers).size());
    }
    for (String invalid : new List<String>{ '{', '[]', 'null' }) {
      try {
        PwPLPController.getGuidedAttributeDefaults(productId, invalid);
        System.assert(false, 'Invalid answer payloads must be rejected.');
      } catch (AuraHandledException expected) {
        System.assertNotEquals(null, expected);
      }
    }
    try {
      PwPLPController.getGuidedAttributeDefaults(null, '{}');
      System.assert(false, 'A product is required.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void rejectsUnavailableAndUnsupportedAttributeMappings() {
    String questionId = String.valueOf((Id) '0U4000000000001');
    ProductQuestionRecommendation__c mapping = assignment(questionId, '0tj000000000001AAA', 'Three phase', '0v6000000000001AAA', '3PH');
    assertAssignmentRejected(mapping, new Map<String, Object>{ 'invalid' => true });
    mapping.AttributeDefinition__r.IsActive = false;
    assertAssignmentRejected(mapping, 'Three phase');
    mapping.AttributeDefinition__r.IsActive = true;
    mapping.AttributePicklistValue__r.Status = 'Inactive';
    assertAssignmentRejected(mapping, 'Three phase');
    mapping.AttributeDefinition__r.DataType = 'Text';
    assertAssignmentRejected(mapping, 'Three phase');
    mapping.AttributeDefinition__r.DataType = 'Picklist';
    mapping.Comparison_Mode__c = 'Minimum_kW';
    assertAssignmentRejected(mapping, 'Three phase');
    mapping.Comparison_Mode__c = 'Exact';
    mapping.QuestionAnswerValue__c = null;
    mapping.AttributePicklistValue__r.Status = 'Active';
    System.assertEquals('3PH', PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ mapping }, new Map<String, Object>{ questionId => '3PH' }
    )[0].value, 'An omitted answer label falls back to the stored picklist value.');
    System.assertEquals(0, PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ mapping }, new Map<String, Object>{ questionId => new List<Object>() }
    ).size(), 'An unanswered multiselect must not assign a value.');
  }

  @IsTest
  static void rejectsInvalidNumericAssignments() {
    String questionId = String.valueOf((Id) '0U4000000000001');
    assertAssignmentRejected(numericAssignment(questionId, 'Select'), '12');
    assertAssignmentRejected(numericAssignment(questionId, 'Decimal'), 'not a number');
    assertAssignmentRejected(numericAssignment(questionId, 'Integer'), '12.5');
    List<PwPLPController.GuidedAttributeDefault> defaults = PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ numericAssignment(questionId, 'Integer') },
      new Map<String, Object>{ questionId => 12 }
    );
    System.assertEquals(Decimal.valueOf('12'), defaults[0].value);
  }

  @IsTest
  static void resolvesFirstAnswerToStoredPicklistId() {
    String questionId = String.valueOf((Id) '0U4000000000001');
    ProductQuestionRecommendation__c first = assignment(questionId, '0tj000000000001AAA', 'Three phase', '0v6000000000001AAA', '3PH');
    ProductQuestionRecommendation__c second = assignment(questionId, '0tj000000000001AAA', 'Single phase', '0v6000000000002AAA', '1PH');
    Map<String, Object> answers = (Map<String, Object>) JSON.deserializeUntyped(
      JSON.serialize(new Map<String, Object>{ questionId => new List<String>{ 'Three phase', 'Single phase' } })
    );
    List<PwPLPController.GuidedAttributeDefault> defaults = PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ first, second }, answers
    );
    System.assertEquals(1, defaults.size());
    System.assertEquals(first.AttributePicklistValue__c, defaults[0].picklistValueId);
    System.assertEquals('3PH', defaults[0].value);
    answers.clear();
    System.assertEquals(0, PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ first }, answers
    ).size());
  }

  @IsTest
  static void leavesUnmappedAttributesAtProductDefaults() {
    String questionId = String.valueOf((Id) '0U4000000000001');
    ProductQuestionRecommendation__c mapping = assignment(questionId, '0tj000000000001AAA', 'Three phase', '0v6000000000001AAA', '3PH');
    Map<String, Object> answers = (Map<String, Object>) JSON.deserializeUntyped(
      JSON.serialize(new Map<String, Object>{ questionId => new List<String>{ 'Unmapped voltage', 'Three phase' } })
    );
    System.assertEquals(0, PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ mapping }, answers
    ).size(), 'An unmapped first answer must leave the product default unchanged, not use a later answer.');
    String numericQuestionId = String.valueOf((Id) '0U4000000000002');
    answers.put(numericQuestionId, '12.5');
    List<PwPLPController.GuidedAttributeDefault> defaults = PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{
        mapping, numericAssignment(numericQuestionId, 'Decimal')
      }, answers
    );
    System.assertEquals(1, defaults.size(), 'An unmapped answer must not prevent other matched assignments.');
    System.assertEquals(null, defaults[0].picklistValueId);
    System.assertEquals(Decimal.valueOf('12.5'), defaults[0].value);
  }

  @IsTest
  static void rejectsConflictingAssignments() {
    String questionId = String.valueOf((Id) '0U4000000000001');
    ProductQuestionRecommendation__c first = assignment(questionId, '0tj000000000001AAA', 'Three phase', '0v6000000000001AAA', '3PH');
    ProductQuestionRecommendation__c conflict = assignment(questionId, '0tj000000000001AAA', 'Three phase', '0v6000000000002AAA', '1PH');
    try {
      PwPLPController.resolveGuidedAttributeDefaults(
        new List<ProductQuestionRecommendation__c>{ first, conflict },
        new Map<String, Object>{ questionId => 'Three phase' }
      );
      System.assert(false, 'Conflicting assignments must be reported.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void assignsNumericAnswersWithoutStringCoercion() {
    String questionId = String.valueOf((Id) '0U4000000000001');
    ProductQuestionRecommendation__c numeric = numericAssignment(questionId, 'Decimal');
    List<PwPLPController.GuidedAttributeDefault> defaults = PwPLPController.resolveGuidedAttributeDefaults(
      new List<ProductQuestionRecommendation__c>{ numeric }, new Map<String, Object>{ questionId => '12.5' }
    );
    System.assertEquals(Decimal.valueOf('12.5'), defaults[0].value);
    System.assertEquals(null, defaults[0].picklistValueId);
  }

  @TestSetup
  static void setupData() {
    ProductCatalog catalog = new ProductCatalog(
      Name = 'Test Catalog',
      CatalogType = 'Sales'
    );
    ProductCatalog otherCatalog = new ProductCatalog(
      Name = 'Other Catalog',
      CatalogType = 'Sales'
    );
    insert new List<ProductCatalog>{ catalog, otherCatalog };

    ProductCategory root = new ProductCategory(
      Name = 'Root',
      CatalogId = catalog.Id
    );
    ProductCategory other = new ProductCategory(
      Name = 'Other',
      CatalogId = otherCatalog.Id
    );
    insert new List<ProductCategory>{ root, other };
    ProductCategory child = new ProductCategory(
      Name = 'Child',
      CatalogId = catalog.Id,
      ParentCategoryId = root.Id
    );
    insert child;

    List<Product2> products = new List<Product2>();
    for (Integer i = 0; i < 27; i++) {
      products.add(
        new Product2(
          Name = 'Match ' + String.valueOf(i).leftPad(2, '0'),
          IsActive = true
        )
      );
    }
    products[0].Type = 'Bundle';
    products.add(
      new Product2(
        Name = '100% Generator',
        Description = 'Test description',
        IsActive = true,
        Type = 'Bundle',
        ConfigureDuringSale = 'NotAllowed'
      )
    );
    products.add(new Product2(Name = 'Inactive', IsActive = false));
    products.add(new Product2(Name = 'Foreign', IsActive = true));
    insert products;

    List<ProductCategoryProduct> links = new List<ProductCategoryProduct>();
    for (Integer i = 0; i < 27; i++) {
      links.add(
        new ProductCategoryProduct(
          ProductCategoryId = child.Id,
          ProductId = products[i].Id
        )
      );
    }
    links.add(
      new ProductCategoryProduct(
        ProductCategoryId = root.Id,
        ProductId = products[0].Id
      )
    );
    links.add(
      new ProductCategoryProduct(
        ProductCategoryId = root.Id,
        ProductId = products[27].Id
      )
    );
    links.add(
      new ProductCategoryProduct(
        ProductCategoryId = root.Id,
        ProductId = products[28].Id
      )
    );
    links.add(
      new ProductCategoryProduct(
        ProductCategoryId = other.Id,
        ProductId = products[29].Id
      )
    );
    insert links;
  }

  @IsTest
  static void flaggedQuestionsRemainVisibleWithoutFilteringProducts() {
    ProductCatalog catalog = [SELECT Id FROM ProductCatalog WHERE Name = 'Test Catalog' LIMIT 1];
    AssessmentQuestion flagged = new AssessmentQuestion(
      Name = 'Informational question',
      DeveloperName = 'Informational_Question',
      DataType = 'Select',
      QuestionCategory = 'Demographic',
      Do_Not_Filter_Products__c = true
    );
    AssessmentQuestion filtering = new AssessmentQuestion(
      Name = 'Filtering question',
      DeveloperName = 'Filtering_Question',
      DataType = 'Select',
      QuestionCategory = 'Demographic'
    );
    insert new List<AssessmentQuestion>{ flagged, filtering };
    insert new List<AssessmentQuestionVersion>{
      new AssessmentQuestionVersion(
        Name = 'Informational version',
        AssessmentQuestionId = flagged.Id,
        QuestionText = 'Informational?',
        ResponseValues = 'Yes',
        IsActive = true
      ),
      new AssessmentQuestionVersion(
        Name = 'Filtering version',
        AssessmentQuestionId = filtering.Id,
        QuestionText = 'Filtering?',
        ResponseValues = 'Yes',
        IsActive = true
      )
    };
    Map<String, Object> answers = new Map<String, Object>{
      String.valueOf(flagged.Id) => 'Yes'
    };
    Test.startTest();
    Set<Id> visibleQuestionIds = new Set<Id>();
    for (PwPLPController.GuidedQuestion question : PwPLPController.getGuidedQuestions()) {
      visibleQuestionIds.add(question.id);
    }
    System.assert(visibleQuestionIds.contains(flagged.Id), 'Flagged questions must remain visible');
    System.assertEquals(1, PwPLPController.getProducts(
      catalog.Id, null, '100%', null, null, JSON.serialize(answers)
    ).size(), 'A flagged answer must not restrict products');
    answers.put(String.valueOf(filtering.Id), 'Yes');
    System.assertEquals(0, PwPLPController.getProducts(
      catalog.Id, null, '100%', null, null, JSON.serialize(answers)
    ).size(), 'Unflagged answers must still filter');
    answers.remove(String.valueOf(filtering.Id));
    flagged.Do_Not_Filter_Products__c = false;
    update flagged;
    System.assertEquals(0, PwPLPController.getProducts(
      catalog.Id, null, '100%', null, null, JSON.serialize(answers)
    ).size(), 'Unflagging must restore filtering');
    Test.stopTest();
  }

  @IsTest
  static void filtersProductsAndIncludesDescendants() {
    ProductCatalog catalog = [
      SELECT Id
      FROM ProductCatalog
      WHERE Name = 'Test Catalog'
      LIMIT 1
    ];
    ProductCategory root = [
      SELECT Id
      FROM ProductCategory
      WHERE Name = 'Root'
      LIMIT 1
    ];
    ProductCategory child = [
      SELECT Id
      FROM ProductCategory
      WHERE Name = 'Child'
      LIMIT 1
    ];
    System.assertEquals(2, PwPLPController.getCatalogs().size());
    System.assertEquals(2, PwPLPController.getCategories(catalog.Id).size());

    List<PwPLPController.ProductCard> products = PwPLPController.getProducts(
      catalog.Id,
      root.Id,
      '100%',
      null,
      null,
      null
    );
    System.assertEquals(1, products.size());
    System.assertEquals('100% Generator', products[0].Name);
    System.assertEquals('Test description', products[0].Description);
    System.assertEquals(
      false,
      products[0].IsConfigurable,
      'Bundles that do not allow configuration during sale are not configurable.'
    );
    System.assertEquals(
      0,
      PwPLPController.getProducts(catalog.Id, root.Id, 'Inactive', null, null, null)
        .size()
    );
    System.assertEquals(
      0,
      PwPLPController.getProducts(catalog.Id, root.Id, 'Foreign', null, null, null)
        .size()
    );
    System.assertEquals(
      25,
      PwPLPController.getProducts(catalog.Id, child.Id, 'Match', null, null, null)
        .size()
    );
  }

  @IsTest
  static void pagesWithoutDuplicatesAndRejectsOtherCatalogCategory() {
    ProductCatalog catalog = [
      SELECT Id
      FROM ProductCatalog
      WHERE Name = 'Test Catalog'
      LIMIT 1
    ];
    ProductCategory root = [
      SELECT Id
      FROM ProductCategory
      WHERE Name = 'Root'
      LIMIT 1
    ];
    ProductCategory other = [
      SELECT Id
      FROM ProductCategory
      WHERE Name = 'Other'
      LIMIT 1
    ];
    List<PwPLPController.ProductCard> first = PwPLPController.getProducts(
      catalog.Id,
      root.Id,
      'Match',
      null,
      null,
      null
    );
    System.assertEquals(25, first.size());
    System.assertEquals('Match 00', first[0].Name);
    System.assertEquals(true, first[0].IsConfigurable);
    System.assertEquals(false, first[1].IsConfigurable);
    List<PwPLPController.ProductCard> nextPage = PwPLPController.getProducts(
      catalog.Id,
      root.Id,
      'Match',
      first[23].Name,
      first[23].Id,
      null
    );
    System.assertEquals(3, nextPage.size());
    System.assertEquals(first[24].Id, nextPage[0].Id);

    try {
      PwPLPController.getProducts(catalog.Id, other.Id, '', null, null, null);
      System.assert(false, 'A category from another catalog must be rejected.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void buildsConfiguratorContextFromQuotePricing() {
    Product2 bundle = [SELECT Id, Name FROM Product2 WHERE Name = 'Match 00'];
    Id pricebookId = Test.getStandardPricebookId();
    PricebookEntry entry = new PricebookEntry(
      Pricebook2Id = pricebookId,
      Product2Id = bundle.Id,
      UnitPrice = 125,
      IsActive = true
    );
    insert entry;
    Account account = new Account(
      Name = 'Configurator Account',
      Phone = '2625550100',
      BillingStreet = '1 Test Way',
      BillingCity = 'Waukesha',
      BillingStateCode = 'WI',
      BillingPostalCode = '53186',
      BillingCountryCode = 'US'
    );
    insert account;
    Opportunity opportunity = new Opportunity(
      Name = 'Configurator Opportunity',
      AccountId = account.Id,
      StageName = 'Prospecting',
      CloseDate = Date.today().addDays(30),
      Pricebook2Id = pricebookId
    );
    insert opportunity;
    Quote quote = new Quote(
      Name = 'Configurator Quote',
      OpportunityId = opportunity.Id,
      Pricebook2Id = pricebookId
    );
    insert quote;

    ProductConfig.ConfiguratorContext context = PwPLPController.getConfiguratorContext(
      quote.Id,
      bundle.Id
    );
    String lineId = context.transactionLineId;
    System.assertEquals(String.valueOf(quote.Id), context.transactionId);
    System.assert(lineId.startsWith('ref_'), 'A new root line uses a ref id.');
    System.assertEquals(lineId, context.currentTransactionLineId);
    System.assertEquals('Quote', context.parentName);
    System.assertEquals('Quote', context.origin);
    System.assertEquals(false, context.explainabilityEnabled);
    System.assertEquals(null, context.contextId);
    System.assertEquals(null, context.transactionLineGroupId);
    Map<String, Object> serializedContext = (Map<String, Object>) JSON.deserializeUntyped(JSON.serialize(context));
    System.assertEquals(null, serializedContext.get('userContext'));
    List<ProductConfig.SalesTransactionItem> nodes = context.addedNodes;
    System.assertEquals(1, nodes.size());
    ProductConfig.SalesTransactionItem node = nodes[0];
    System.assertEquals(lineId, node.id);
    System.assertEquals(lineId, node.salesTransactionItemSource);
    System.assertEquals(String.valueOf(bundle.Id), node.product);
    System.assertEquals(String.valueOf(entry.Id), node.pricebookEntry);
    System.assertEquals('QuoteLineItem', node.businessObjectType);
    System.assertEquals(1, node.quantity);
    System.assertEquals(125, node.unitPrice);
    System.assertEquals(
      0,
      [SELECT COUNT() FROM QuoteLineItem WHERE QuoteId = :quote.Id],
      'Launching the configurator must not create quote lines.'
    );

    PwPLPController.QuoteLinesSummary emptySummary = PwPLPController.getQuoteLines(quote.Id);
    System.assertEquals(0, emptySummary.lines.size());
    Quote otherQuote = new Quote(
      Name = 'Other Quote',
      OpportunityId = opportunity.Id,
      Pricebook2Id = pricebookId
    );
    insert otherQuote;
    insert new List<QuoteLineItem>{
      new QuoteLineItem(QuoteId = quote.Id, PricebookEntryId = entry.Id, Quantity = 2, UnitPrice = 125),
      new QuoteLineItem(QuoteId = otherQuote.Id, PricebookEntryId = entry.Id, Quantity = 1, UnitPrice = 125)
    };
    PwPLPController.QuoteLinesSummary summary = PwPLPController.getQuoteLines(quote.Id);
    System.assertEquals(1, summary.lines.size(), 'Only lines belonging to the selected quote are returned.');
    System.assertEquals(bundle.Name, summary.lines[0].Product2.Name);
    System.assertEquals(2, summary.lines[0].Quantity);
    System.assertNotEquals(null, summary.currencyCode);

    ProductSellingModel defaultModel = new ProductSellingModel(
      Name = 'Default model', SellingModelType = 'OneTime', Status = 'Active'
    );
    insert defaultModel;
    ProductSellingModelOption defaultOption = new ProductSellingModelOption(
      Product2Id = bundle.Id, ProductSellingModelId = defaultModel.Id, IsDefault = true
    );
    insert defaultOption;
    PricebookEntry defaultEntry = new PricebookEntry(
      Pricebook2Id = pricebookId, Product2Id = bundle.Id, ProductSellingModelId = defaultModel.Id,
      UnitPrice = 240, IsActive = true
    );
    insert defaultEntry;
    context = PwPLPController.getConfiguratorContext(quote.Id, bundle.Id);
    System.assertEquals(String.valueOf(defaultEntry.Id), context.addedNodes[0].pricebookEntry);
    System.assertEquals(String.valueOf(defaultModel.Id), context.addedNodes[0].productSellingModel);
    System.assertEquals('OneTime', context.addedNodes[0].sellingModelType);
    System.assertEquals(240, context.addedNodes[0].unitPrice);

    defaultOption.IsDefault = false;
    update defaultOption;
    try {
      PwPLPController.getConfiguratorContext(quote.Id, bundle.Id);
      System.assert(false, 'Ambiguous prices must not be selected arbitrarily.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }

    Product2 simple = [SELECT Id FROM Product2 WHERE Name = 'Match 01'];
    try {
      PwPLPController.getConfiguratorContext(quote.Id, simple.Id);
      System.assert(false, 'A non-configurable product must be rejected.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    try {
      PwPLPController.getConfiguratorContext(bundle.Id, bundle.Id);
      System.assert(false, 'A non-quote transaction must be rejected.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    defaultOption.IsDefault = true;
    update defaultOption;
    defaultEntry.IsActive = false;
    update defaultEntry;
    System.assertEquals(0, PwPLPController.getGuidedAttributeDefaults(
      bundle.Id, '{"unmapped":"Yes"}'
    ).size(), 'An unmapped guided answer must not change configuration prerequisites.');
    try {
      PwPLPController.getConfiguratorContext(quote.Id, bundle.Id);
      System.assert(false, 'Guided answers must not allow configuration without an active price.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void rejectsInvalidConfiguratorSaveSessions() {
    try {
      PwPLPController.getQuoteLines(Test.getStandardPricebookId());
      System.assert(false, 'Quote lines require a quote.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    try {
      PwPLPController.saveConfiguration(null, 'context', 'ref_1');
      System.assert(false, 'A quote is required.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    try {
      PwPLPController.saveConfiguration(Test.getStandardPricebookId(), 'context', 'ref_1');
      System.assert(false, 'The transaction must be a quote.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    try {
      PwPLPController.saveConfiguration((Id) '0Q0000000000001', 'context', 'ref_1');
      System.assert(false, 'A configuration still requires an existing quote.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void comparesSavedNumericAttributesByValue() {
    System.assertEquals(true, PwPLPController.savedAttributeMatches('10', '10.0', 'Number'));
    System.assertEquals(true, PwPLPController.savedAttributeMatches('10.00', '10', 'Currency'));
    System.assertEquals(true, PwPLPController.savedAttributeMatches('1.50', '1.5', 'Percent'));
    System.assertEquals(false, PwPLPController.savedAttributeMatches('10', '11.0', 'Number'));
    System.assertEquals(false, PwPLPController.savedAttributeMatches('1', '1.0', 'Picklist'));
    System.assertEquals(false, PwPLPController.savedAttributeMatches('10', null, 'Number'));
    System.assertEquals(false, PwPLPController.savedAttributeMatches('invalid', '10.0', 'Number'));
  }

  @IsTest
  static void savesGuidedResponsesWithActiveVersions() {
    AssessmentQuestion choices = new AssessmentQuestion(
      Name = 'Voltage',
      DeveloperName = 'Save_Voltage',
      DataType = 'Multiselect',
      QuestionCategory = 'Demographic'
    );
    AssessmentQuestion checkbox = new AssessmentQuestion(
      Name = 'Existing generator',
      DeveloperName = 'Save_Existing_Generator',
      DataType = 'Checkbox',
      QuestionCategory = 'Demographic'
    );
    AssessmentQuestion text = new AssessmentQuestion(
      Name = 'Application',
      DeveloperName = 'Save_Application',
      DataType = 'Text',
      QuestionCategory = 'Demographic'
    );
    insert new List<AssessmentQuestion>{ choices, checkbox, text };
    AssessmentQuestionVersion choicesVersion = new AssessmentQuestionVersion(
      Name = 'Voltage Version', AssessmentQuestionId = choices.Id,
      QuestionText = 'Voltage?', ResponseValues = '120 V\n240 V', IsActive = true
    );
    AssessmentQuestionVersion checkboxVersion = new AssessmentQuestionVersion(
      Name = 'Generator Version', AssessmentQuestionId = checkbox.Id,
      QuestionText = 'Existing generator?', IsActive = true
    );
    AssessmentQuestionVersion textVersion = new AssessmentQuestionVersion(
      Name = 'Application Version', AssessmentQuestionId = text.Id,
      QuestionText = 'Application?', IsActive = true
    );
    insert new List<AssessmentQuestionVersion>{ choicesVersion, checkboxVersion, textVersion };

    Test.startTest();
    PwPLPController.saveGuidedSellingResponses(JSON.serialize(new Map<String, Object>{
      String.valueOf(choices.Id) => new List<String>{ '120 V', '240 V' },
      String.valueOf(checkbox.Id) => false,
      String.valueOf(text.Id) => 'Standby'
    }));
    Test.stopTest();

    Assessment assessment = [SELECT Id, AssessmentStatus FROM Assessment LIMIT 1];
    System.assertEquals('Completed', assessment.AssessmentStatus);
    Map<Id, String> responses = new Map<Id, String>();
    for (AssessmentQuestionResponse response : [
      SELECT AssessmentId, AssessmentQuestionId, ResponseText
      FROM AssessmentQuestionResponse
      WHERE AssessmentId = :assessment.Id
    ]) {
      responses.put(response.AssessmentQuestionId, response.ResponseText);
    }
    System.assertEquals(3, responses.size());
    System.assertEquals('["120 V","240 V"]', responses.get(choicesVersion.Id));
    System.assertEquals('false', responses.get(checkboxVersion.Id));
    System.assertEquals('Standby', responses.get(textVersion.Id));
  }

  @IsTest
  static void skipsEmptyGuidedResponses() {
    PwPLPController.saveGuidedSellingResponses('{}');
    System.assertEquals(0, [SELECT count() FROM Assessment]);
  }

  @IsTest
  static void rejectsInactiveGuidedQuestionsWithoutCreatingAssessment() {
    AssessmentQuestion question = new AssessmentQuestion(
      Name = 'Inactive', DeveloperName = 'Save_Inactive',
      DataType = 'Text', QuestionCategory = 'Demographic'
    );
    insert question;
    try {
      PwPLPController.saveGuidedSellingResponses(
        JSON.serialize(new Map<String, Object>{ String.valueOf(question.Id) => 'Answer' })
      );
      System.assert(false, 'An inactive question must be rejected.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    System.assertEquals(0, [SELECT count() FROM Assessment]);
  }

  @IsTest
  static void retrievesActiveGuidedQuestions() {
    AssessmentQuestion active = new AssessmentQuestion(
      Name = 'Fuel Type',
      DeveloperName = 'Fuel_Type',
      DataType = 'Select',
      QuestionCategory = 'Demographic'
    );
    AssessmentQuestion inactive = new AssessmentQuestion(
      Name = 'Inactive',
      DeveloperName = 'Inactive_Question',
      DataType = 'Text',
      QuestionCategory = 'Demographic'
    );
    AssessmentQuestion anotherActive = new AssessmentQuestion(
      Name = 'Other Active',
      DeveloperName = 'Other_Active_Question',
      DataType = 'Text',
      QuestionCategory = 'Financial'
    );
    AssessmentQuestion unversioned = new AssessmentQuestion(
      Name = 'Unversioned',
      DeveloperName = 'Unversioned_Question',
      DataType = 'Text',
      QuestionCategory = 'Demographic'
    );
    insert new List<AssessmentQuestion>{
      active,
      inactive,
      anotherActive,
      unversioned
    };
    AssessmentQuestionVersion activeVersion = new AssessmentQuestionVersion(
      Name = 'Fuel Type Version',
      AssessmentQuestionId = active.Id,
      QuestionText = 'Which fuel?',
      ResponseValues = ' Diesel \n\n Gas\r\n  ',
      HelpText = 'Select fuel.',
      IsActive = true
    );
    AssessmentQuestionVersion inactiveVersion = new AssessmentQuestionVersion(
      Name = 'Inactive Version',
      AssessmentQuestionId = inactive.Id,
      QuestionText = 'Inactive?',
      IsActive = false
    );
    insert new List<AssessmentQuestionVersion>{
      activeVersion,
      inactiveVersion,
      new AssessmentQuestionVersion(
        Name = 'Other Active Version',
        AssessmentQuestionId = anotherActive.Id,
        QuestionText = 'Other?',
        IsActive = true
      )
    };
    insert new List<GuidedAnswerHelp__c>{
      new GuidedAnswerHelp__c(
        QuestionVersion__c = activeVersion.Id,
        ResponseValue__c = 'Diesel',
        HelpText__c = 'Diesel help'
      ),
      new GuidedAnswerHelp__c(
        QuestionVersion__c = activeVersion.Id,
        ResponseValue__c = 'Gas',
        HelpText__c = ' '
      ),
      new GuidedAnswerHelp__c(
        QuestionVersion__c = activeVersion.Id,
        ResponseValue__c = 'Removed response',
        HelpText__c = 'Stale help'
      ),
      new GuidedAnswerHelp__c(
        QuestionVersion__c = inactiveVersion.Id,
        ResponseValue__c = 'Diesel',
        HelpText__c = 'Inactive help'
      )
    };
    List<PwPLPController.GuidedQuestion> questions = PwPLPController.getGuidedQuestions();
    System.assertEquals(2, questions.size());
    Map<Id, PwPLPController.GuidedQuestion> byId = new Map<Id, PwPLPController.GuidedQuestion>();
    for (PwPLPController.GuidedQuestion question : questions) {
      byId.put(question.id, question);
    }
    System.assert(byId.containsKey(anotherActive.Id));
    PwPLPController.GuidedQuestion result = byId.get(active.Id);
    System.assertNotEquals(null, result);
    System.assertEquals(activeVersion.Id, result.activeVersionId);
    System.assertEquals('Fuel_Type', result.developerName);
    System.assertEquals('Which fuel?', result.label);
    System.assertEquals('Select', result.dataType);
    System.assertEquals('Demographic', result.category);
    System.assertEquals('Select fuel.', result.helpText);
    System.assertEquals(new List<String>{ 'Diesel', 'Gas' }, result.options);
    System.assertEquals(new Map<String, String>{ 'Diesel' => 'Diesel help' }, result.answerHelp);
    System.assertEquals(0, byId.get(anotherActive.Id).answerHelp.size());
  }

  @IsTest
  static void rejectsDuplicateAnswerHelp() {
    AssessmentQuestion question = new AssessmentQuestion(
      Name = 'Duplicate Help',
      DeveloperName = 'Duplicate_Help',
      DataType = 'Multiselect',
      QuestionCategory = 'Demographic'
    );
    insert question;
    AssessmentQuestionVersion version = new AssessmentQuestionVersion(
      Name = 'Duplicate Help Version',
      AssessmentQuestionId = question.Id,
      QuestionText = 'Choose?',
      ResponseValues = 'One',
      IsActive = true
    );
    insert version;
    insert new List<GuidedAnswerHelp__c>{
      new GuidedAnswerHelp__c(QuestionVersion__c = version.Id, ResponseValue__c = 'One', HelpText__c = 'First'),
      new GuidedAnswerHelp__c(QuestionVersion__c = version.Id, ResponseValue__c = 'One', HelpText__c = 'Second')
    };
    Boolean rejected = false;
    try {
      PwPLPController.getGuidedQuestions();
    } catch (AuraHandledException e) {
      rejected = true;
    }
    System.assertEquals(true, rejected, 'Duplicate answer help must be reported.');
  }

  @IsTest
  static void ordersGuidedQuestionsBySequenceWithinCategory() {
    List<AssessmentQuestion> questions = new List<AssessmentQuestion>{
      new AssessmentQuestion(
        Name = 'A blank',
        DeveloperName = 'Sequence_Blank',
        DataType = 'Text',
        QuestionCategory = 'Demographic'
      ),
      new AssessmentQuestion(
        Name = 'Z first',
        DeveloperName = 'Sequence_First',
        DataType = 'Text',
        QuestionCategory = 'Demographic',
        Sequence__c = 1
      ),
      new AssessmentQuestion(
        Name = 'C tied',
        DeveloperName = 'Sequence_Tie_C',
        DataType = 'Text',
        QuestionCategory = 'Demographic',
        Sequence__c = 2
      ),
      new AssessmentQuestion(
        Name = 'B tied',
        DeveloperName = 'Sequence_Tie_B',
        DataType = 'Text',
        QuestionCategory = 'Demographic',
        Sequence__c = 2
      )
    };
    insert questions;
    List<AssessmentQuestionVersion> versions = new List<AssessmentQuestionVersion>();
    for (AssessmentQuestion question : questions) {
      versions.add(
        new AssessmentQuestionVersion(
          Name = question.Name + ' Version',
          AssessmentQuestionId = question.Id,
          QuestionText = question.Name,
          IsActive = true
        )
      );
    }
    insert versions;

    List<PwPLPController.GuidedQuestion> result = PwPLPController.getGuidedQuestions();
    System.assertEquals(4, result.size());
    System.assertEquals(questions[1].Id, result[0].id);
    System.assertEquals(questions[3].Id, result[1].id);
    System.assertEquals(questions[2].Id, result[2].id);
    System.assertEquals(questions[0].Id, result[3].id);
  }
}