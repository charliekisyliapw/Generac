# Generac

## Product Catalog tab

The `Browse Catalogs 2` quote action opens the Product Catalog tab. Its Standard
view retains the existing embedded Salesforce Discover Products flow; the Custom
view is a custom product listing. Switching views keeps the flow mounted so
an in-progress interview is not intentionally restarted.
The quote action resolves the accessible `Generac Base` catalog by name and
adds its ID as `c__defaultCatalogId`; both views use it as their initial
catalog. The action reports an error if that catalog is missing or ambiguous.
The custom catalog's View Quote Lines panel lists top-level products, quantities,
and the quote's net amount. It refreshes when opened and after leaving the
configurator. The panel is read-only and does not remove quote lines. Go to Quote
opens the current quote record.

The custom view lists active products assigned to categories in an accessible
catalog. Selecting a category includes its descendants. It searches product names
and does not apply quote price book, eligibility, or qualification rules. Images use `Product2.DisplayUrl`, which contains
image URLs in the RCA test sandbox. Missing or unavailable images use a
placeholder. External image hosts may require Salesforce CSP Trusted URL
configuration. Category selection stays in the product toolbar independently of
the collapsible Guided Selling panel.

Guided Selling currently shows all accessible assessment questions whose current
version is active, regardless of question-set assignment. Questions are grouped
by category and ordered by `AssessmentQuestion.Sequence__c` within each category.
Blank sequences appear last; ties are ordered by question name.

The panel displays checkbox, text, textarea, numeric, date/time, email,
telephone, URL, select, radio, and multiselect questions. Other types and
choice questions without response values show an unsupported message. Answers
remain in component memory and can be cleared. When a configurator opens with
answered questions, the launcher also creates a completed Assessment and one
Assessment Question Response per answer, linked to the active question version.
Responses are stored as text; multiselect answers are stored as a JSON array.
Each launch creates a separate assessment, including launches later cancelled.
Tracking failures show a warning but do not prevent configuration. The records
are not linked to the quote, and reopening the catalog does not reload answers.
Catalog users need create access to Assessment and Assessment Question Response,
and read and edit access to ResponseText.

`GuidedAnswerHelp__c` stores help text separately for an assessment question
version and its exact response value. The Guided Answer Help Manager permission
set provides access to its records and tab. A new question version needs its own
help records. Multiselect answers show a help icon next to responses with help
text; other question types do not yet display per-answer help. Response values
must match exactly, and duplicate help for the same response is reported as an
error. Catalog users need read access through Product Catalog Tab Access.

Active `ProductQuestionRecommendation__c` records filter products. Matching
answers for one question are ORed, and answered questions are ANDed. An
unanswered question imposes no restriction. Questions with
`AssessmentQuestion.Do_Not_Filter_Products__c` checked remain visible but their
answers do not filter products. Other answered questions exclude
products without a matching active mapping. Picklist mappings reference a
supported attribute value. Enter Question Answer Value when the answer differs
from the attribute's stored value; otherwise leave it blank. Numeric questions
can map to number, currency, or percent attributes: the answer is compared with
the product's effective inclusive minimum and maximum, with missing bounds
treated as open-ended. Other attribute types cannot currently be mapped.

For a minimum kW question, set Comparison Mode to **Minimum kW rating** on one
recommendation per product and select its power-rating picklist attribute. Leave
the picklist value and answer value blank. A product matches when any active,
effective rating is greater than or equal to the answer. Values must be numeric
and expressed in kW (for example `150 KW`); malformed values cause an error.
This filters products, but does not choose a rating in the configurator.
Unmapped products are excluded when the question is answered. Enable filtering
on the question only after the code and mappings are ready.

Mappings are checked for duplicates and against Salesforce's effective product
attributes, including inherited attributes, overrides, and excluded picklist
values. Effective values are also checked when filtering, so later metadata
changes can make an existing mapping stop matching. The Product Question
Recommendation Manager permission set grants access to the object and tab.
Salesforce clears the product lookup if a referenced product is deleted; the
validation rule requires a product when a recommendation is saved.

Configurable products show **Configure**. A product is configurable when
`ConfigureDuringSale` is not `NotAllowed` and it is a `Bundle` or has
`ProductAttributeDefinition` records. Configure opens the
`Cfg_Custom_Configurator_Flow` in place of the catalog with a
`ProductConfig.ConfiguratorContext` for a new root line: the quote, a temporary
`ref_` line ID, and one added node with the product, the quote price book's active
entry in the quote currency, its selling model, and list price. The product's
active default selling model is used when configured; without a default,
multiple matching prices are reported as ambiguous. No quote line is
created before launch. On Data Manager's save event, the launcher submits the
live context through Place Sales Transaction, then checks the new line and its
root attributes before reporting success and returning to the catalog. Numeric
attribute values are compared numerically to allow equivalent decimal formats.
Repeated save events in the same session are ignored. If a save cannot be confirmed, check the quote before
starting another session; refreshing or reopening is not an idempotency guard.
Back to catalog returns with its filters, search, and loaded products intact.

Guided attribute defaulting uses active `ProductQuestionRecommendation__c`
records with **Assign answer to attribute** (`Assign_Answer_To_Attribute__c`)
checked. The checkbox defaults to false, so existing recommendations remain
filtering-only. Configure resolves answers by question ID for the selected
product, independently of **Do Not Filter Products**, and passes the resolved
defaults through the Flow's `GuidedSellingResponses` text input. No question,
attribute developer name, or org ID is hardcoded in the handoff.

For voltage, create an active PQR for each supported answer on each applicable
product: choose **What is the required voltage?**, the product's voltage
attribute, and its corresponding **Attribute Picklist Value**; enter the exact
guided answer label in **Question Answer Value** and check **Assign answer to
attribute**. For example, map `120/240 V, three-phase` to the choice with stored
value `120/240_3PH`. Use **Exact**, not **Minimum kW**. Numeric mappings assign
the numeric answer directly. Multiselect questions use the first selected value
in the control's returned array. Unanswered questions leave initial defaults
unchanged. Answers without a matching assignment also leave the product's normal
attribute defaults unchanged and do not prevent configuration or other matched
assignments. Conflicting or invalid mappings still report errors.

The configurator waits for the matching new root and runtime attribute choices,
then sends the real picklist value ID or numeric value once through the same
`AttributeField` LMS path as manual edits. Manual edits, including those made
before initialization finishes, and existing quote-line selections are preserved.
Only actionable errors are displayed; troubleshooting logs and technical success
notes have been removed. Save retains its normal validation/loading behavior.
This does not publish answer fields to STI or require a custom context field.

Deploy the new PQR checkbox and validation rule, updated controller and tests,
both LWC bundles, Flow input mapping, PQR layout, and both permission sets
(`Product_Catalog_Tab_Access` and `Product_Question_Recommendation_Manager`)
together. Standard metadata field access remains required for user-mode queries.
Then create/check the applicable mappings; the previous voltage-specific
defaulting is replaced and will not run without them. Local LWC tests cover
defaulting and the existing save path. The complete feature was deployed to
`generac-rcatest`; the unmatched-answer fallback passed 15 Apex tests with
76.03% controller coverage. Read-only checks on the 2.2L Diesel product verified
that an unmapped single-phase answer returns no overrides and the mapped
three-phase answer still assigns its stored picklist value. A live check of the
displayed attribute, saved line attribute, and reopening is still required.

Deploy `PwPLPController`, `pwPLPContainer`, and the updated
`pwFullScreenCatalog` bundle and Product Catalog Tab Access permission set
together. Users need Apex class access and read access to ProductCatalog,
ProductCategory, ProductCategoryProduct, Product2, ProductAttributeDefinition, AttributeDefinition,
Quote, QuoteLineItem, QuoteLineItemAttribute, PricebookEntry, ProductSellingModel,
ProductSellingModelOption, the fields queried by the controller, quote update access,
and access to run the configurator flow. Guided Selling additionally requires
read access to AssessmentQuestion, AssessmentQuestionVersion, and their queried fields,
including the custom `AssessmentQuestion.Sequence__c` and
`AssessmentQuestion.Do_Not_Filter_Products__c` fields.
Filtering also requires access to the recommendation object and fields,
AttributeDefinition, AttributePicklistValue, ProductClassification,
ProductClassificationAttr, AttrPicklistExcludedValue, and the fields checked by
`PwEffectiveProductAttributes`. Product Catalog Tab Access grants read access
to recommendation records and their optional fields; access to the standard
product metadata is managed separately. The effective-attribute resolver uses
Salesforce's Get Multiple Product Details action (API 65.0) with pricing and
qualification disabled. Queries run in user mode and respect sharing and
field access.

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
