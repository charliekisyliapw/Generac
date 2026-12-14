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
      questions.add(new GuidedQuestion(question));
    }
    return questions;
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
  public static Map<String, Object> getConfiguratorContext(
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

    List<PricebookEntry> entries = Database.queryWithBinds(
      'SELECT Id, UnitPrice, ProductSellingModelId, ProductSellingModel.SellingModelType' +
        ' FROM PricebookEntry WHERE Product2Id = :productId' +
        ' AND Pricebook2Id = :pricebookId AND IsActive = TRUE' +
        (multiCurrency ? ' AND CurrencyIsoCode = :currencyCode' : '') +
        ' ORDER BY ProductSellingModelId NULLS LAST, Id LIMIT 1',
      new Map<String, Object>{
        'productId' => productId,
        'pricebookId' => pricebookId,
        'currencyCode' => currencyCode
      },
      AccessLevel.USER_MODE
    );
    if (entries.isEmpty()) {
      throw new AuraHandledException(
        'This product has no active price in the quote\'s price book' +
          (multiCurrency ? ' for ' + currencyCode : '') +
          '.'
      );
    }
    PricebookEntry entry = entries[0];

    String refId = 'ref_' + UUID.randomUUID().toString().replace('-', '_');
    Map<String, Object> node = new Map<String, Object>{
      'id' => refId,
      'businessObjectType' => 'QuoteLineItem',
      'salesTransactionItemSource' => refId,
      'product' => product.Id,
      'productName' => product.Name,
      'productCode' => product.ProductCode,
      'productBasedOn' => product.BasedOnId,
      'pricebookEntry' => entry.Id,
      'productSellingModel' => entry.ProductSellingModelId,
      'sellingModelType' => entry.ProductSellingModel?.SellingModelType,
      'unitPrice' => entry.UnitPrice,
      'quantity' => 1
    };
    return new Map<String, Object>{
      'transactionId' => quoteId,
      'transactionLineId' => refId,
      'addedNodes' => new List<Object>{ node }
    };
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
