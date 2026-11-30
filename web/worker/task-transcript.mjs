import {createHash} from 'node:crypto'
import {readFile,readdir,realpath,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {zstdDecompressSync} from 'node:zlib'

const totalLimit=32*1024*1024

export async function readSessionArchive(root,sessionId,signal,reject){
  const files=[]
  for(const folder of await readdir(root,{withFileTypes:true})){
    if(!folder.isDirectory())continue
    const file=join(root,folder.name,sessionId,'session.v4.jsonl.zstd')
    const resolved=await realpath(file).catch(error=>{if(error.code==='ENOENT')return null;throw error})
    if(resolved&&resolved!==file)reject('原作业会话路径已变化。')
    if(resolved)files.push(file)
  }
  if(files.length!==1||(await stat(files[0])).size>8*1024*1024)reject('未找到唯一且可读取的原作业会话。')
  const source=await readFile(files[0],{signal}),parts=[]
  if(source.length>8*1024*1024)reject('原作业会话超过可核验范围。')
  let offset=0,decoded=0
  // Node 22 reports only the first zstd frame. DSH appends independent frames.
  while(offset<source.length){
    signal?.throwIfAborted()
    if(decoded>=totalLimit)reject('原作业会话超过可核验范围。')
    const {buffer,engine}=zstdDecompressSync(source.subarray(offset),{info:true,maxOutputLength:totalLimit-decoded})
    if(!engine.bytesWritten)reject('原作业会话包含不完整的压缩帧。')
    offset+=engine.bytesWritten;decoded+=buffer.length;parts.push(buffer)
  }
  return {events:Buffer.concat(parts,decoded).toString('utf8').trim().split('\n').map(JSON.parse),
    transcriptHash:createHash('sha256').update(source).digest('hex')}
}
