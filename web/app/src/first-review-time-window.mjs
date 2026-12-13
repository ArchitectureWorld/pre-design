const marker='\n任务数据：';
const timeAudit='时段核查：先逐条检查本节实际使用的事实，按「对象、指标、统计时段」对照已编号原文。报告成文或发布日期不等于记录时段；多年汇总值不是其中某一年的值。历史记录和现状可以并列，但分别说明时点。缺少对应时段时标明待核，不猜日期；明确标注、未冒充事实的条件情景不退回。发现多处实质问题，在现有 issues 中一次列齐，沿用原句和证据编号。';
export function firstOrdinaryReview(role,task,run){
 return role==='review'&&task?.revision===0&&task.review_count===0&&!!task.spec&&
        !task.spec.publishedSection&&!task.spec.independentSourceRule&&run?.resume_from===null;
}
export function addTimeWindowReviewInstructions(prompt,claim,payload){
 if(typeof prompt!=='string'||claim?.role!=='review'||claim.initialIndependentReview!==true||
    !Array.isArray(claim.feedback)||claim.feedback.length||!claim.spec||
    claim.spec.publishedSection||claim.spec.independentSourceRule||claim.replayOnly||
    claim.outputLimitReview||claim.verifiedQuoteReview||claim.technicalReviewRetry||
    claim.scopeReviewSource||claim.reviewReplaySource||!payload||
    payload.sectionRecovery!=null||payload.scopedResearch!=null||payload.publishedReview||payload.resumeSectionRunJobId)return prompt;
 const i=prompt.indexOf(marker);
 if(i<0||i!==prompt.lastIndexOf(marker))return prompt;
 return prompt.slice(0,i)+'\n'+timeAudit+prompt.slice(i);
}
