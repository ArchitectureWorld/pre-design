// Two portraits per professional role. The ordinal is persisted by the project scheduler.
const pair={project:0,research:2,design:4,report:6,image:8,layout:10,review:12}
export function configureAgentPortrait(element,role,ordinal=1,instanceId){
 const n=Number.isSafeInteger(ordinal)&&ordinal>0?ordinal:1
 const cell=(Object.hasOwn(pair,role)?pair[role]:14)+(n-1)%2
 element.classList.add('agent-portrait')
 element.dataset.role=role
 element.dataset.ordinal=String(n)
 if(instanceId)element.dataset.instanceId=instanceId
 else delete element.dataset.instanceId
 element.style.setProperty('--portrait-x',(cell%4)*100/3+'%')
 element.style.setProperty('--portrait-y',Math.floor(cell/4)*100/3+'%')
 element.setAttribute('aria-hidden','true')
 return element
}
