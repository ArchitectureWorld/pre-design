import {constants} from 'node:fs'
import {lstat,open} from 'node:fs/promises'
import {join} from 'node:path'
import {auditBoundCoverage} from './bound-coverage.mjs'

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(x)
const limit=128*1024
function denial(result){
 const error=Object.assign(new Error('该预览未通过已配置的清单承接检查，原预览保留。'),{statusCode:409,code:'REPORT_COVERAGE'})
 if(result?.results)error.coverageFailures=result.results.filter(r=>!r.ok).map(({pageId,missing,issues})=>({pageId,missing,issues}))
 return error
}
export async function readCoveragePreviewSpec(root,projectId){
 if(!uuid(projectId))throw denial()
 const path=join(root,'.report-coverage-checks'),file=join(path,projectId+'.json')
 let handle
 try{
  const dir=await lstat(path)
  if(!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o077)!==0)throw denial()
  handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  const stat=await handle.stat()
  if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077)!==0||stat.size<2||stat.size>limit)throw denial()
  const data=Buffer.alloc(stat.size+1)
  const {bytesRead}=await handle.read(data,0,data.length,0)
  if(bytesRead!==stat.size)throw denial()
  const spec=JSON.parse(data.subarray(0,bytesRead).toString('utf8'))
  if(!spec||typeof spec!=='object'||Array.isArray(spec))throw denial()
  return spec
 }catch(e){if(e?.code==='ENOENT')return null;throw denial()}
 finally{await handle?.close()}
}
export async function verifyCoveragePreview({project,row,loadSpec,loadSource}){
 if(!uuid(project?.id))throw denial()
 let spec
 try{spec=await loadSpec(project.id)}catch{throw denial()}
 if(spec===null)return {skipped:true}
 const pin=spec?.pin,d=row?.document
 if(!pin||!d||row.projectId!==project.id||pin.projectId!==project.id||row.id!==pin.draftId||
    !pin.ownerId||pin.ownerId!==project.owner_id||row.jobStatus!=='completed'||
    !uuid(d.sourceOnlyResearchJobId)||pin.sourceJobId!==d.sourceOnlyResearchJobId||
    !Array.isArray(d.blocks)||d.blocks.some(b=>!Array.isArray(b?.items)))throw denial()
 let source
 try{source=await loadSource(project,pin)}catch{throw denial()}
 const draft={projectId:project.id,id:row.id,version:row.version,inputHash:d.inputHash,sourceJobId:d.sourceOnlyResearchJobId,
  pages:d.blocks.flatMap(b=>b.items)}
 const checked=auditBoundCoverage({projectId:project.id,pin,draft,source,mappingByPage:spec.mappingByPage})
 if(!checked.ok)throw denial(checked)
 return {digest:checked.digest}
}
