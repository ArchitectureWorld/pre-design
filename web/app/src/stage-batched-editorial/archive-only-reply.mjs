import {createHash} from 'node:crypto'
export function bindArchivedReply(replies,prompt){
 if(!Array.isArray(replies)||replies.length!==1||typeof prompt!=='string'||!prompt)throw bad()
 const [old]=replies
 if(old?.promptHash!==createHash('sha256').update(prompt).digest('hex')||
    !Array.isArray(old.webReads)||old.webReads.length||typeof old.response!=='string'||!old.response||Buffer.byteLength(old.response)>12000)throw bad()
 return {response:old.response,webReads:[],eventCount:0,archived:true}
}
function bad(){return Object.assign(new Error('归档回执与本轮审校提示不一致，未保存。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})}
// This predicate recognizes alternate language for uncertainty, but no form
// authorizes broad assertions about an unseen or unreviewed section.
export function hasScopedUncertainty(text){
 return typeof text==='string'&&!!text&&!/(?:全卷|全册|整份|现有记载(?:均)?未涉及|资料(?:一律|均)?未涉及)/u.test(text)&&
  /(?:未(?:核实|核定|确认|明确)|尚(?:无|未)|未知|无法(?:判定|确认|核实))/u.test(text)
}
