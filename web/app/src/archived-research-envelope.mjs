export function extractArchivedResearchCard(raw,taskId){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>240000||!/^outline-(?:0[1-9]|1[01])-\d+$/.test(taskId))return null
 let attempts=0, eligible
 // A recovered envelope is a document, not a prose-inline example or nested string.
 const starts=raw.matchAll(/(?:^|\r?\n)[ \t]*(\{)(?=\s*"(?:finding|materials|policySources|externalSources)"\s*:)/g)
 for(const capture of starts){
  if(++attempts>32)return null
  const start=capture.index+capture[0].lastIndexOf('{')
  let pos=start, stack=[], end, duplicate=false
  for(;pos<raw.length;pos++){
   const ch=raw[pos]
   if(ch==='"'){
    const begin=pos
    for(pos++;pos<raw.length;pos++){
     if(raw[pos]==='\\')pos++
     else if(raw[pos]==='"')break
    }
    if(pos>=raw.length)break
    const top=stack.at(-1)
    let next=pos+1
    while(next<raw.length&&/\s/u.test(raw[next]))next++
    if(top?.ch==='{'&&raw[next]===':'){
     let key
     try{key=JSON.parse(raw.slice(begin,pos+1))}catch{break}
     if(top.keys.has(key)){duplicate=true;break}
     top.keys.add(key)
    }
   }else if(ch==='{'||ch==='['){
    if(stack.length>=128)break
    stack.push({ch,keys:new Set()})
   }else if(ch==='}'||ch===']'){
    const last=stack.pop()
    if(!last||last.ch!==(ch==='}'?'{':'['))break
    if(!stack.length){end=pos+1;break}
   }
  }
  if(duplicate||end===undefined)continue
  const text=raw.slice(start,end)
  let card
  try{card=JSON.parse(text)}catch{continue}
  if(!card?.finding||typeof card.finding!=='object'||Array.isArray(card.finding)||card.finding.taskId!==taskId||
    Object.keys(card).sort().join(',')!=='externalSources,finding,materials,policySources'||
    !['materials','policySources','externalSources'].every(k=>Array.isArray(card[k])))continue
  if(eligible)return null
  eligible={text,start,end}
 }
 if(!eligible)return null
 const before=raw.slice(0,eligible.start),after=raw.slice(eligible.end)
 if(!/(?:^|\r?\n)[ \t]*\x60{3}json[ \t]*\r?\n[ \t]*$/iu.test(before)||!(/^[ \t]*\r?\n[ \t]*\x60{3}[ \t]*(?:\r?\n|$)/u.test(after)))return null
 return eligible
}
