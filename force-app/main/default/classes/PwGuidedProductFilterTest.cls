@IsTest
private class PwGuidedProductFilterTest {
  private class Fixture {
    Id catalogId;
    Id categoryId;
    Id fuelQuestionId;
    Id loadQuestionId;
    Id fuelAttributeId;
    Id loadAttributeId;
    Id dieselValueId;
    Id gasValueId;
    Id dieselProductId;
    Id gasProductId;
  }

  private static Fixture createFixture() {
    AttributePicklist choices = new AttributePicklist(
      Name = 'Test fuel choices', DataType = 'Text', Status = 'Active'
    );
    insert choices;
    List<AttributePicklistValue> values = new List<AttributePicklistValue>{
      new AttributePicklistValue(Name = 'DIESEL', Code = 'TEST_DIESEL', Value = 'DIESEL', Status = 'Active', PicklistId = choices.Id),
      new AttributePicklistValue(Name = 'GAS', Code = 'TEST_GAS', Value = 'GAS', Status = 'Active', PicklistId = choices.Id)
    };
    insert values;
    List<AttributeDefinition> attributes = new List<AttributeDefinition>{
      new AttributeDefinition(Name = 'Test fuel', Label = 'Test fuel', DeveloperName = 'Test_Fuel', DataType = 'Picklist', IsActive = true, PicklistId = choices.Id),
      new AttributeDefinition(Name = 'Test load', Label = 'Test load', DeveloperName = 'Test_Load', DataType = 'Number', IsActive = true)
    };
    insert attributes;
    ProductClassification classification = new ProductClassification(
      Name = 'Test generator', Code = 'TEST_GENERATOR', Status = 'Active'
    );
    insert classification;
    List<ProductClassificationAttr> inherited = new List<ProductClassificationAttr>{
      new ProductClassificationAttr(Name = 'Test fuel', ProductClassificationId = classification.Id, AttributeDefinitionId = attributes[0].Id, Status = 'Active'),
      new ProductClassificationAttr(Name = 'Test load', ProductClassificationId = classification.Id, AttributeDefinitionId = attributes[1].Id, Status = 'Active')
    };
    insert inherited;
    List<Product2> products = new List<Product2>{
      new Product2(Name = 'A diesel', IsActive = true, BasedOnId = classification.Id),
      new Product2(Name = 'B gas', IsActive = true, BasedOnId = classification.Id)
    };
    insert products;
    List<ProductAttributeDefinition> overrides = new List<ProductAttributeDefinition>{
      new ProductAttributeDefinition(Name = 'Diesel fuel', Product2Id = products[0].Id, AttributeDefinitionId = attributes[0].Id, ProductClassificationAttributeId = inherited[0].Id, Status = 'Active'),
      new ProductAttributeDefinition(Name = 'Gas fuel', Product2Id = products[1].Id, AttributeDefinitionId = attributes[0].Id, ProductClassificationAttributeId = inherited[0].Id, Status = 'Active'),
      new ProductAttributeDefinition(Name = 'Diesel load', Product2Id = products[0].Id, AttributeDefinitionId = attributes[1].Id, ProductClassificationAttributeId = inherited[1].Id, Status = 'Active', DefaultValue = '150', MinimumValue = '100', MaximumValue = '200'),
      new ProductAttributeDefinition(Name = 'Gas load', Product2Id = products[1].Id, AttributeDefinitionId = attributes[1].Id, ProductClassificationAttributeId = inherited[1].Id, Status = 'Active', DefaultValue = '250', MinimumValue = '200', MaximumValue = '400')
    };
    insert overrides;
    insert new List<AttrPicklistExcludedValue>{
      new AttrPicklistExcludedValue(Name = 'Gas excluded', AttributeId = overrides[0].Id, AttributePicklistValueId = values[1].Id),
      new AttrPicklistExcludedValue(Name = 'Diesel excluded', AttributeId = overrides[1].Id, AttributePicklistValueId = values[0].Id)
    };
    List<AssessmentQuestion> questions = new List<AssessmentQuestion>{
      new AssessmentQuestion(Name = 'Fuel question', DeveloperName = 'Test_Fuel_Question', DataType = 'Select', QuestionCategory = 'Demographic'),
      new AssessmentQuestion(Name = 'Load question', DeveloperName = 'Test_Load_Question', DataType = 'Decimal', QuestionCategory = 'Demographic')
    };
    insert questions;
    insert new List<AssessmentQuestionVersion>{
      new AssessmentQuestionVersion(Name = 'Fuel version', AssessmentQuestionId = questions[0].Id, QuestionText = 'Fuel?', ResponseValues = 'Diesel\nRenewable diesel\nGas', IsActive = true),
      new AssessmentQuestionVersion(Name = 'Load version', AssessmentQuestionId = questions[1].Id, QuestionText = 'Load?', IsActive = true)
    };
    ProductCatalog catalog = new ProductCatalog(Name = 'Guided test catalog', CatalogType = 'Sales');
    insert catalog;
    ProductCategory category = new ProductCategory(Name = 'Guided test category', CatalogId = catalog.Id);
    insert category;
    insert new List<ProductCategoryProduct>{
      new ProductCategoryProduct(ProductCategoryId = category.Id, ProductId = products[0].Id),
      new ProductCategoryProduct(ProductCategoryId = category.Id, ProductId = products[1].Id)
    };
    Fixture fixture = new Fixture();
    fixture.catalogId = catalog.Id;
    fixture.categoryId = category.Id;
    fixture.fuelQuestionId = questions[0].Id;
    fixture.loadQuestionId = questions[1].Id;
    fixture.fuelAttributeId = attributes[0].Id;
    fixture.loadAttributeId = attributes[1].Id;
    fixture.dieselValueId = values[0].Id;
    fixture.gasValueId = values[1].Id;
    fixture.dieselProductId = products[0].Id;
    fixture.gasProductId = products[1].Id;
    return fixture;
  }

  private static ProductQuestionRecommendation__c mapping(
    Id questionId, Id productId, Id attributeId, Id valueId, String answer
  ) {
    return new ProductQuestionRecommendation__c(
      AssessmentQuestion__c = questionId,
      Product__c = productId,
      AttributeDefinition__c = attributeId,
      AttributePicklistValue__c = valueId,
      QuestionAnswerValue__c = answer,
      IsActive__c = true
    );
  }

  private static List<PwPLPController.ProductCard> products(
    Fixture fixture, Map<String, Object> answers
  ) {
    return PwPLPController.getProducts(
      fixture.catalogId, fixture.categoryId, '', null, null, JSON.serialize(answers)
    );
  }

  @IsTest
  static void filtersAcrossQuestionsAndClearingAnswers() {
    Fixture f = createFixture();
    List<ProductQuestionRecommendation__c> mappings = new List<ProductQuestionRecommendation__c>{
      mapping(f.fuelQuestionId, f.dieselProductId, f.fuelAttributeId, f.dieselValueId, 'Diesel'),
      mapping(f.fuelQuestionId, f.dieselProductId, f.fuelAttributeId, f.dieselValueId, 'Renewable diesel'),
      mapping(f.fuelQuestionId, f.gasProductId, f.fuelAttributeId, f.gasValueId, 'Gas'),
      mapping(f.loadQuestionId, f.dieselProductId, f.loadAttributeId, null, null),
      mapping(f.loadQuestionId, f.gasProductId, f.loadAttributeId, null, null)
    };
    insert mappings;
    Test.startTest();
    Map<String, Object> answers = new Map<String, Object>{ String.valueOf(f.fuelQuestionId) => 'Diesel' };
    System.assertEquals(f.dieselProductId, products(f, answers)[0].Id);
    answers.put(String.valueOf(f.fuelQuestionId), new List<String>{ 'Gas', 'Renewable diesel' });
    System.assertEquals(2, products(f, answers).size());
    answers.put(String.valueOf(f.fuelQuestionId), 'Diesel');
    answers.put(String.valueOf(f.loadQuestionId), '150');
    System.assertEquals(f.dieselProductId, products(f, answers)[0].Id);
    answers.put(String.valueOf(f.loadQuestionId), '250');
    System.assertEquals(0, products(f, answers).size());
    answers.put(String.valueOf(f.fuelQuestionId), 'Gas');
    System.assertEquals(f.gasProductId, products(f, answers)[0].Id);
    mappings[2].IsActive__c = false;
    update mappings[2];
    System.assertEquals(0, products(f, answers).size());
    System.assertEquals(2, products(f, new Map<String, Object>()).size());
    Test.stopTest();
  }

  @IsTest
  static void filtersMinimumKilowattsUsingEffectivePicklistValues() {
    Fixture f = createFixture();
    Product2 diesel = [SELECT BasedOnId FROM Product2 WHERE Id = :f.dieselProductId];
    AttributePicklist choices = new AttributePicklist(
      Name = 'Test ratings', DataType = 'Text', Status = 'Active'
    );
    insert choices;
    List<AttributePicklistValue> values = new List<AttributePicklistValue>();
    for (String rating : new List<String>{ '10', '30', '150', '300' }) {
      values.add(new AttributePicklistValue(
        Name = rating + ' KW', Code = 'KW_' + rating, Value = rating + ' KW',
        Status = 'Active', PicklistId = choices.Id
      ));
    }
    insert values;
    AttributeDefinition ratingAttribute = new AttributeDefinition(
      Name = 'Test rating', Label = 'Test rating', DeveloperName = 'Test_Rating',
      DataType = 'Picklist', IsActive = true, PicklistId = choices.Id
    );
    insert ratingAttribute;
    ProductClassificationAttr inherited = new ProductClassificationAttr(
      Name = 'Test rating', ProductClassificationId = diesel.BasedOnId,
      AttributeDefinitionId = ratingAttribute.Id, Status = 'Active'
    );
    insert inherited;
    List<ProductAttributeDefinition> overrides = new List<ProductAttributeDefinition>{
      new ProductAttributeDefinition(
        Name = 'Diesel rating', Product2Id = f.dieselProductId, AttributeDefinitionId = ratingAttribute.Id,
        ProductClassificationAttributeId = inherited.Id, Status = 'Active'
      ),
      new ProductAttributeDefinition(
        Name = 'Gas rating', Product2Id = f.gasProductId, AttributeDefinitionId = ratingAttribute.Id,
        ProductClassificationAttributeId = inherited.Id, Status = 'Active'
      )
    };
    insert overrides;
    insert new List<AttrPicklistExcludedValue>{
      new AttrPicklistExcludedValue(Name = 'Diesel excludes 150', AttributeId = overrides[0].Id, AttributePicklistValueId = values[2].Id),
      new AttrPicklistExcludedValue(Name = 'Diesel excludes 300', AttributeId = overrides[0].Id, AttributePicklistValueId = values[3].Id),
      new AttrPicklistExcludedValue(Name = 'Gas excludes 10', AttributeId = overrides[1].Id, AttributePicklistValueId = values[0].Id),
      new AttrPicklistExcludedValue(Name = 'Gas excludes 30', AttributeId = overrides[1].Id, AttributePicklistValueId = values[1].Id)
    };
    ProductQuestionRecommendation__c dieselMapping = mapping(f.loadQuestionId, f.dieselProductId, ratingAttribute.Id, null, null);
    dieselMapping.Comparison_Mode__c = 'Minimum_kW';
    ProductQuestionRecommendation__c gasMapping = mapping(f.loadQuestionId, f.gasProductId, ratingAttribute.Id, null, null);
    gasMapping.Comparison_Mode__c = 'Minimum_kW';
    insert new List<ProductQuestionRecommendation__c>{ dieselMapping, gasMapping };
    Database.SaveResult duplicate = Database.insert(dieselMapping.clone(false), false);
    System.assertEquals(false, duplicate.isSuccess());
    ProductQuestionRecommendation__c invalid = mapping(f.fuelQuestionId, f.dieselProductId, ratingAttribute.Id, null, null);
    invalid.Comparison_Mode__c = 'Minimum_kW';
    System.assertEquals(false, Database.insert(invalid, false).isSuccess());

    Test.startTest();
    Map<String, Object> answers = new Map<String, Object>{ String.valueOf(f.loadQuestionId) => '30' };
    System.assertEquals(2, products(f, answers).size(), 'An equal rating meets the minimum.');
    answers.put(String.valueOf(f.loadQuestionId), '100');
    List<PwPLPController.ProductCard> found = products(f, answers);
    System.assertEquals(1, found.size());
    System.assertEquals(f.gasProductId, found[0].Id);
    answers.put(String.valueOf(f.loadQuestionId), '301');
    System.assertEquals(0, products(f, answers).size());
    insert new AttrPicklistExcludedValue(
      Name = 'Gas excludes 300 later', AttributeId = overrides[1].Id, AttributePicklistValueId = values[3].Id
    );
    answers.put(String.valueOf(f.loadQuestionId), '200');
    System.assertEquals(0, products(f, answers).size(), 'A later exclusion changes the supported ratings.');
    Test.stopTest();
  }

  @IsTest
  static void rejectsInvalidKilowattValues() {
    System.assertEquals(12.5, PwGuidedProductFilter.parseKilowattRating('12.5 kW'));
    try {
      PwGuidedProductFilter.parseKilowattRating('150 kVA');
      System.assert(false, 'Other units must not be interpreted as kW.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
    try {
      PwGuidedProductFilter.parseMinimumKilowatts('-1');
      System.assert(false, 'A negative requirement must be rejected.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void inheritedAttributesAndOpenNumericBounds() {
    Fixture f = createFixture();
    Product2 source = [SELECT BasedOnId FROM Product2 WHERE Id = :f.dieselProductId];
    ProductClassification child = new ProductClassification(
      Name = 'Test child', Code = 'TEST_CHILD', Status = 'Active',
      ParentProductClassificationId = source.BasedOnId
    );
    insert child;
    Product2 product = new Product2(Name = 'C inherited', IsActive = true, BasedOnId = child.Id);
    insert product;
    insert new ProductCategoryProduct(ProductCategoryId = f.categoryId, ProductId = product.Id);
    insert new List<ProductQuestionRecommendation__c>{
      mapping(f.fuelQuestionId, product.Id, f.fuelAttributeId, f.dieselValueId, 'Diesel'),
      mapping(f.loadQuestionId, product.Id, f.loadAttributeId, null, null)
    };
    Test.startTest();
    List<PwPLPController.ProductCard> found = products(f, new Map<String, Object>{
      String.valueOf(f.fuelQuestionId) => 'Diesel',
      String.valueOf(f.loadQuestionId) => '100000'
    });
    Test.stopTest();
    System.assertEquals(1, found.size());
    System.assertEquals(product.Id, found[0].Id);
  }

  @IsTest
  static void pagesAfterApplyingMappings() {
    Fixture f = createFixture();
    Product2 source = [SELECT BasedOnId FROM Product2 WHERE Id = :f.dieselProductId];
    List<Product2> products = new List<Product2>();
    for (Integer i = 0; i < 27; i++) {
      products.add(new Product2(
        Name = 'Mapped ' + String.valueOf(i).leftPad(2, '0'),
        IsActive = true, BasedOnId = source.BasedOnId
      ));
    }
    insert products;
    List<ProductCategoryProduct> links = new List<ProductCategoryProduct>();
    List<ProductQuestionRecommendation__c> mappings = new List<ProductQuestionRecommendation__c>();
    for (Product2 product : products) {
      links.add(new ProductCategoryProduct(ProductCategoryId = f.categoryId, ProductId = product.Id));
      mappings.add(mapping(f.fuelQuestionId, product.Id, f.fuelAttributeId, f.dieselValueId, 'Diesel'));
    }
    insert links;
    insert mappings;
    String answers = JSON.serialize(new Map<String, Object>{ String.valueOf(f.fuelQuestionId) => 'Diesel' });
    Test.startTest();
    List<PwPLPController.ProductCard> first = PwPLPController.getProducts(
      f.catalogId, f.categoryId, 'Mapped', null, null, answers
    );
    List<PwPLPController.ProductCard> nextPage = PwPLPController.getProducts(
      f.catalogId, f.categoryId, 'Mapped', first[23].Name, first[23].Id, answers
    );
    Test.stopTest();
    System.assertEquals(25, first.size());
    System.assertEquals(3, nextPage.size());
    System.assertEquals(first[24].Id, nextPage[0].Id);
  }

  @IsTest
  static void scansPastMappingsWhoseValuesAreNoLongerSupported() {
    Fixture f = createFixture();
    Product2 source = [SELECT BasedOnId FROM Product2 WHERE Id = :f.dieselProductId];
    ProductClassificationAttr inherited = [
      SELECT Id FROM ProductClassificationAttr
      WHERE ProductClassificationId = :source.BasedOnId
      AND AttributeDefinitionId = :f.fuelAttributeId
      LIMIT 1
    ];
    List<Product2> products = new List<Product2>();
    for (Integer i = 0; i < 26; i++) {
      products.add(new Product2(
        Name = 'A stale ' + String.valueOf(i).leftPad(2, '0'),
        IsActive = true, BasedOnId = source.BasedOnId
      ));
    }
    products.add(new Product2(Name = 'Z valid', IsActive = true, BasedOnId = source.BasedOnId));
    insert products;
    List<ProductCategoryProduct> links = new List<ProductCategoryProduct>();
    List<ProductQuestionRecommendation__c> mappings = new List<ProductQuestionRecommendation__c>();
    for (Product2 product : products) {
      links.add(new ProductCategoryProduct(ProductCategoryId = f.categoryId, ProductId = product.Id));
      mappings.add(mapping(f.fuelQuestionId, product.Id, f.fuelAttributeId, f.dieselValueId, 'Diesel'));
    }
    insert links;
    insert mappings;
    List<ProductAttributeDefinition> overrides = new List<ProductAttributeDefinition>();
    for (Integer i = 0; i < 26; i++) {
      overrides.add(new ProductAttributeDefinition(
        Name = 'Changed fuel', Product2Id = products[i].Id,
        AttributeDefinitionId = f.fuelAttributeId,
        ProductClassificationAttributeId = inherited.Id, Status = 'Active'
      ));
    }
    insert overrides;
    List<AttrPicklistExcludedValue> exclusions = new List<AttrPicklistExcludedValue>();
    for (ProductAttributeDefinition overrideRecord : overrides) {
      exclusions.add(new AttrPicklistExcludedValue(
        Name = 'Diesel excluded', AttributeId = overrideRecord.Id,
        AttributePicklistValueId = f.dieselValueId
      ));
    }
    insert exclusions;
    Test.startTest();
    List<PwPLPController.ProductCard> found = products(f, new Map<String, Object>{
      String.valueOf(f.fuelQuestionId) => 'Diesel'
    });
    Test.stopTest();
    System.assertEquals(1, found.size());
    System.assertEquals(products[26].Id, found[0].Id);
  }

  @IsTest
  static void rejectsValuesExcludedAfterMapping() {
    Fixture f = createFixture();
    ProductQuestionRecommendation__c recommendation = mapping(
      f.fuelQuestionId, f.dieselProductId, f.fuelAttributeId, f.dieselValueId, 'Diesel'
    );
    insert recommendation;
    ProductAttributeDefinition overrideRecord = [
      SELECT Id FROM ProductAttributeDefinition
      WHERE Product2Id = :f.dieselProductId AND AttributeDefinitionId = :f.fuelAttributeId
      LIMIT 1
    ];
    insert new AttrPicklistExcludedValue(
      Name = 'Diesel excluded later',
      AttributeId = overrideRecord.Id,
      AttributePicklistValueId = f.dieselValueId
    );
    Test.startTest();
    System.assertEquals(0, products(f, new Map<String, Object>{
      String.valueOf(f.fuelQuestionId) => 'Diesel'
    }).size());
    recommendation.IsActive__c = false;
    update recommendation;
    Test.stopTest();
  }

  @IsTest
  static void rejectsUnavailableProductDetails() {
    System.assertEquals(0, PwEffectiveProductAttributes.getForProducts(new Set<Id>()).size());
    try {
      PwEffectiveProductAttributes.getForProducts(new Set<Id>{ '01t000000000001AAA' });
      System.assert(false, 'An unavailable product must not be accepted.');
    } catch (PwEffectiveProductAttributes.AttributeResolutionException expected) {
      System.assertEquals('A product is unavailable.', expected.getMessage());
    }
  }

  @IsTest
  static void rejectsUnsupportedAndDuplicateMappings() {
    Fixture f = createFixture();
    ProductQuestionRecommendation__c valid = mapping(
      f.fuelQuestionId, f.dieselProductId, f.fuelAttributeId, f.dieselValueId, 'Diesel'
    );
    insert valid;
    Test.startTest();
    Database.SaveResult duplicate = Database.insert(valid.clone(false), false);
    System.assertEquals(false, duplicate.isSuccess());
    System.assert(duplicate.getErrors()[0].getMessage().contains('already exists'));
    Database.SaveResult excluded = Database.insert(
      mapping(f.fuelQuestionId, f.dieselProductId, f.fuelAttributeId, f.gasValueId, 'Gas'),
      false
    );
    System.assertEquals(false, excluded.isSuccess());
    System.assert(excluded.getErrors()[0].getMessage().contains('supported'));
    Database.SaveResult wrongAttribute = Database.insert(
      mapping(f.fuelQuestionId, f.dieselProductId, f.loadAttributeId, f.dieselValueId, 'Diesel'),
      false
    );
    System.assertEquals(false, wrongAttribute.isSuccess());
    Test.stopTest();
  }
}