/**
 * One answer option for a guided-selection question.
 * Used by a Collection Choice Set in the Generac product selection flow.
 */
public class GeneratorChoice {
    @AuraEnabled public String label;
    @AuraEnabled public String value;

    public GeneratorChoice() {
    }

    public GeneratorChoice(String label, String value) {
        this.label = label;
        this.value = value;
    }
}