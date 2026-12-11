@IsTest
private class PwPLPControllerTest {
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
      PwPLPController.getProducts(catalog.Id, root.Id, 'Inactive', null, null)
        .size()
    );
    System.assertEquals(
      0,
      PwPLPController.getProducts(catalog.Id, root.Id, 'Foreign', null, null)
        .size()
    );
    System.assertEquals(
      25,
      PwPLPController.getProducts(catalog.Id, child.Id, 'Match', null, null)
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
      first[23].Id
    );
    System.assertEquals(3, nextPage.size());
    System.assertEquals(first[24].Id, nextPage[0].Id);

    try {
      PwPLPController.getProducts(catalog.Id, other.Id, '', null, null);
      System.assert(false, 'A category from another catalog must be rejected.');
    } catch (AuraHandledException expected) {
      System.assertNotEquals(null, expected);
    }
  }

  @IsTest
  static void buildsConfiguratorContextFromQuotePricing() {
    Product2 bundle = [SELECT Id FROM Product2 WHERE Name = 'Match 00'];
    Id pricebookId = Test.getStandardPricebookId();
    PricebookEntry entry = new PricebookEntry(
      Pricebook2Id = pricebookId,
      Product2Id = bundle.Id,
      UnitPrice = 125,
      IsActive = true
    );
    insert entry;
    Account account = new Account(Name = 'Configurator Account');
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

    Map<String, Object> context = PwPLPController.getConfiguratorContext(
      quote.Id,
      bundle.Id
    );
    String lineId = (String) context.get('transactionLineId');
    System.assertEquals(quote.Id, context.get('transactionId'));
    System.assert(lineId.startsWith('ref_'), 'A new root line uses a ref id.');
    List<Object> nodes = (List<Object>) context.get('addedNodes');
    System.assertEquals(1, nodes.size());
    Map<String, Object> node = (Map<String, Object>) nodes[0];
    System.assertEquals(lineId, node.get('id'));
    System.assertEquals(bundle.Id, node.get('product'));
    System.assertEquals(entry.Id, node.get('pricebookEntry'));
    System.assertEquals('QuoteLineItem', node.get('businessObjectType'));
    System.assertEquals(1, node.get('quantity'));
    System.assertEquals(
      0,
      [SELECT COUNT() FROM QuoteLineItem WHERE QuoteId = :quote.Id],
      'Launching the configurator must not create quote lines.'
    );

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
  }
}
