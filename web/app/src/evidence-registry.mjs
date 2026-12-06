import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const sha=/^[a-f0-9]{64}$/u;
export function evidenceRegistryOps(conn) {
 return {
  async loadRegistry({projectId,draftId}){
   if(!uuid.test(projectId)||!uuid.test(draftId))return null;
   const name=resolve('.local/web/evidence-graphic-facts',projectId,draftId+'.json');
   let file;
   try{
    file=await open(name,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const info=await file.stat();
    if(!info.isFile()||info.size>16384||(info.mode&0o022)!==0||
       (typeof process.getuid==='function'&&info.uid!==process.getuid()))return null;
    const b=Buffer.alloc(16385);
    const {bytesRead}=await file.read(b,0,b.length,0);
    if(bytesRead!==info.size)return null;
    return JSON.parse(b.subarray(0,bytesRead).toString('utf8'));
   }catch(e){if(e.code==='ENOENT'||e.code==='ELOOP'||e instanceof SyntaxError)return null;throw e;}finally{await file?.close();}
  },
  async verifyMaterial({projectId,materialId}){
   if(!uuid.test(projectId)||!uuid.test(materialId))return null;
   const {rows:[m]}=await conn.query('SELECT path,bytes,sha256 FROM materials WHERE project_id=$1 AND id=$2',[projectId,materialId]);
   if(!m||!sha.test(m.sha256)||!Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>128*1024*1024)return null;
   let file;
   try {
    file=await open(m.path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const info=await file.stat();
    if(!info.isFile()||info.size!==m.bytes)return null;
    const sum=createHash('sha256');for await(const chunk of file.createReadStream({autoClose:false,end:m.bytes-1}))sum.update(chunk);
    const after=await file.stat(),out=sum.digest('hex');
    return info.size===after.size&&info.mtimeMs===after.mtimeMs&&out===m.sha256?out:null;
   }catch(e){if(e.code==='ENOENT'||e.code==='ELOOP')return null;throw e;}finally{await file?.close();}
  }
 };
}
