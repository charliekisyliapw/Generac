trigger PwProductQuestionRecommendation on ProductQuestionRecommendation__c (before insert, before update) {
  PwRecommendationValidator.validate(Trigger.new, Trigger.oldMap);
}
