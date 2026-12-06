import {createHash} from 'node:crypto';
export const expected={
 contract:'6982b7faf1a06e3ae55bd306ef9c1d714158b58e2034f08ef0a3ae3a18f8692e',
 copy:'9ee0473fd1c2354015e83337f5db5532671cfe61729ddbca6b55241e844de3e8',
};
const studio="const producerOnly=/^(?:[\\s>•*-]*)(?:任务指令|分析提纲|写稿要求|制作说明|排版要求|配图要求|生图提示词|AI绘图提示词|内部讨论|设计备注|演讲备注|汇报脚本指令)(?:\\s*[：:]|\\s*[。！？]?\\s*$)|(?:^|[。；\\n])\\s*(?:请|需要|下一步(?:要|请))\\s*(?:在(?:本页|左栏|右栏|页脚|PPT)|把(?:这页|这段|这些文字)|用(?:PPT|图片生成模型|AI生成))[^。；\\n]{0,32}(?:添加|插入|替换|配图|排版|呈现|改成|生成|缩短)/imu\nconst producerOnlyIssue={\n category:'制作者口吻',\n direction:'把工作指令、提纲、制作说明、内部讨论或设计备注留到内部；公开正文只写已有支持的事实、分析判断、策略和实质约束，未核实的事实保持未知。',\n}\n";
const anchor="直接写面向委托方的项目结论。";
const guidance="PPT 正文是对汇报对象陈述的正式成果，不能当作制作日志、会议纪要或页面提纲。每张正式内容页先说一个有对象、有判断的主张，正文用完整语义说明其依据、因果、条件或取舍。例：不要写「空间潜力／交通衔接／分期运营」并列标签；在有证据时，写清哪个位置承担哪类使用、为什么优先，以及什么条件会改变这个选择。图例、表头和图中节点允许简洁名词；它们不能代替页面主张和完整正文。任务指令、分析提纲、制作说明、内部讨论、设计备注进入 internalNotes 或制作文档，不能换词后留在正文。影响方案取舍或真实性的客观限制要保留；拟议策略标清是建议及条件，不能为凑结论、页数或配图编造事实。";
const digest=s=>createHash('sha256').update(s).digest('hex');
function replaceUnique(s,a,b){if(s.includes(b)||s.split(a).length!==2)throw Error('Unexpected release or ambiguous hunk');return s.replace(a,b);}
export function patchContract(s,{exact=true}={}){if(exact&&digest(s)!==expected.contract)throw Error('Contract baseline mismatch');return replaceUnique(s,anchor,anchor+guidance);}
export function patchCopy(s,{exact=true}={}){if(exact&&digest(s)!==expected.copy)throw Error('Copy baseline mismatch');
 const a='const editorialRules=['; const b=" if(inputRole.test(text))return inputRoleIssue";
 return replaceUnique(replaceUnique(s,a,studio+'\n'+a),b,b+'\n if(producerOnly.test(text))return producerOnlyIssue');
}
