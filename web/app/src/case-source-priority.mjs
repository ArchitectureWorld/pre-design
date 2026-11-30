export const preferredCaseSites=Object.freeze([
 {name:'ArchDaily',hosts:['archdaily.com','archdaily.cn']},
 {name:'gooood',hosts:['gooood.cn']},
 {name:'Dezeen',hosts:['dezeen.com']},
])
export const supplementaryCaseHosts=Object.freeze([
 'gov.cn','landscapeperformance.org','archiposition.com','designboom.com',
 'assemblestudio.co.uk','granby4streetsclt.co.uk',
 'news.cn','people.com.cn','cctv.com','bjd.com.cn','cnhubei.com','news.hubeidaily.net','cjrb.cjn.cn','ctdsb.net',
])
export const preferredCaseHosts=Object.freeze(preferredCaseSites.flatMap(site=>site.hosts))
export const casePublicationHosts=Object.freeze([...preferredCaseHosts,...supplementaryCaseHosts])
const inHosts=(hostname,hosts)=>hosts.some(host=>hostname===host||hostname.endsWith('.'+host))

export function casePublicationTier(value){
 try{
  const url=new URL(value)
  if(url.protocol!=='https:'||url.username||url.password||url.port)return null
  if(inHosts(url.hostname,preferredCaseHosts))return 'design'
  return inHosts(url.hostname,supplementaryCaseHosts)?'supplementary':null
 }catch{return null}
}
