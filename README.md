# Generac

## Product Catalog tab

The `Browse Catalogs 2` quote action opens the Product Catalog tab. Its Standard
view retains the existing embedded Salesforce Discover Products flow; the Custom
view is a custom product listing. Switching views keeps the flow mounted so
an in-progress interview is not intentionally restarted.

The custom view lists active products assigned to categories in an accessible
catalog. Selecting a category includes its descendants. It searches product names
and does not apply quote price book, eligibility, or qualification rules. Images use `Product2.DisplayUrl`, which contains
image URLs in the RCA test sandbox. Missing or unavailable images use a
placeholder. External image hosts may require Salesforce CSP Trusted URL
configuration. Category selection stays in the product toolbar independently of
the collapsible Guided Selling panel, which is a placeholder without questions.

Configurable products show **Configure**. A product is configurable when
`ConfigureDuringSale` is not `NotAllowed` and it is a `Bundle` or has
`ProductAttributeDefinition` records. Configure opens the
`Cfg_Custom_Configurator_Flow` in place of the catalog with a
`ProductConfig.ConfiguratorContext` for a new root line: the quote, a temporary
`ref_` line ID, and one added node with the product, the quote price book's active
entry in the quote currency, its selling model, and list price. No quote line is
created before launch; the configurator's Data Manager owns saving. Back to
catalog, or flow completion, returns to the catalog with its filters, search, and
loaded products intact.

Deploy `PwPLPController`, `pwPLPContainer`, and the updated
`pwFullScreenCatalog` bundle and Product Catalog Tab Access permission set
together. Users need Apex class access and read access to ProductCatalog,
ProductCategory, ProductCategoryProduct, Product2, ProductAttributeDefinition,
Quote, PricebookEntry, ProductSellingModel, the fields queried by the controller,
and access to run the configurator flow. The queries run in user mode and respect sharing and field access.

## Salesforce DX Project: Next Steps

Now that you’ve created a Salesforce DX project, what’s next? Here are some documentation resources to get you started.

## How Do You Plan to Deploy Your Changes?

Do you want to deploy a set of changes, or create a self-contained application? Choose a [development model](https://developer.salesforce.com/tools/vscode/en/user-guide/development-models).

## Configure Your Salesforce DX Project

The `sfdx-project.json` file contains useful configuration information for your project. See [Salesforce DX Project Configuration](https://developer.salesforce.com/docs/atlas.en-us.sfdx_dev.meta/sfdx_dev/sfdx_dev_ws_config.htm) in the _Salesforce DX Developer Guide_ for details about this file.

## Read All About It

- [Salesforce Extensions Documentation](https://developer.salesforce.com/tools/vscode/)
- [Salesforce CLI Setup Guide](https://developer.salesforce.com/docs/atlas.en-us.sfdx_setup.meta/sfdx_setup/sfdx_setup_intro.htm)
- [Salesforce DX Developer Guide](https://developer.salesforce.com/docs/atlas.en-us.sfdx_dev.meta/sfdx_dev/sfdx_dev_intro.htm)
- [Salesforce CLI Command Reference](https://developer.salesforce.com/docs/atlas.en-us.sfdx_cli_reference.meta/sfdx_cli_reference/cli_reference.htm)
