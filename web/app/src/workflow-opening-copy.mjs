export const OPENING_COPY_VERSION='client-cover-v1'

// Covers describe the project, not how the report was assembled. Only omit an
// unambiguously production-only note; never remove a fact or project condition.
const productionNote=/^(?:(?:本次|本轮|本阶段|本报告|本稿)(?:的)?)?(?:(?:写作|汇报|编制|成果|研究)(?:的)?)?(?:资料来源|素材范围|编制依据|依据|资料范围|选材范围|素材来源)\s*(?:仅|只)?\s*(?:限于|限定为|来自|为|[:：])\s*(?:(?:本项目|本次|本轮|本阶段|本稿|本报告)(?:的)?)?(?:(?:本次|初始|上传|原始|既有|已给|已上传|当前|所给|提供)(?:的)?)?(?:(?:[零一二三四五六七八九十百两\d]+)\s*份\s*(?:(?:初始|原始|既有|上传|已上传|提供)(?:的)?)?)?(?:资料|素材|文档|文件|材料)[。．]?$/u
const notes=/（([^（）()]{1,88})）|\(([^（）()]{1,88})\)/gu

export function reportCoverSubtitle({subtitle,scopeNote,version}){
 let visible=subtitle
 if(version===OPENING_COPY_VERSION&&typeof visible==='string'){
  visible=visible.trim()
  if(productionNote.test(visible))visible=''
  else visible=visible.replace(notes,(full,cjk,ascii)=>productionNote.test((cjk??ascii).trim())?'':full).trim()
 }
 return [visible,scopeNote].filter(Boolean).join('｜')
}
