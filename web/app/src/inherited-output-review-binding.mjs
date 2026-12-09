import {isDeepStrictEqual as equal} from 'node:util'
export function bindInheritedOutputReview(row,source){
 const t=row?.headTask,b=source?.binding
 if(!row?.id||!row.originJobId||!row.originChild||row.id===row.originJobId||row.originJobId===row.originChild||
  !t||!equal(t,row.originTask)||t.state!=='blocked'||t.block_reason!=='review_failed'||t.review_id||
  row.originJobId!==source?.id||!equal(row.policySnapshot,source.policySnapshot)||row.revision!==row.policySnapshot?.revision||
  !b?.attemptId||b.sourceOnly!==true||b.variant||b.publishedSingle||b.candidateId!==t.candidate_id||b.revision!==t.revision||
  b.reviewCount!==t.review_count||!/^[a-f0-9]{64}$/u.test(b.candidateHash??''))return null
 return {id:row.id,payload:row.payload,policySnapshot:row.policySnapshot,revision:row.revision,
  binding:{...b,originJobId:row.originJobId,originChild:row.originChild}}
}
