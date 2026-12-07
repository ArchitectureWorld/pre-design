import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {createLayoutAssetResolver} from '../src/layout-library/assets.mjs'

test('实际核验原件之后仍能从文件起点读取图像，绑定项目与哈希且不接受越权图片',async t=>{
 const workspace=await mkdtemp(join(tmpdir(),'layout-asset-'));t.after(()=>rm(workspace,{recursive:true,force:true}))
 await mkdir(join(workspace,'原始资料'));const id=randomUUID(),path=join(workspace,'原始资料','test.png')
 const image=await sharp({create:{width:96,height:64,channels:3,background:'#446688'}}).png().toBuffer();await writeFile(path,image)
 const file={id,path,filename:'test.png',bytes:image.length,sha256:createHash('sha256').update(image).digest('hex'),image:{width:96,height:64}}
 const resolver=createLayoutAssetResolver({query:async(_q,args)=>({rows:args[0]==='own'&&args[1]===id?[file]:[]})})
 const page={id:'one',item:{figure:{materialId:id,caption:'样例原件'}}}
 const [rendered]=await resolver([page],{id:'own',workspace});assert.match(rendered.nativeAssets.image.dataUrl,/^data:image\/webp;base64,/);assert.equal(rendered.nativeAssets.image.sourceHash,file.sha256)
 assert.equal((await sharp(Buffer.from(rendered.nativeAssets.image.dataUrl.split(',')[1],'base64')).metadata()).width,96)
 await assert.rejects(resolver([page],{id:'other',workspace}),/不存在/)
 await writeFile(path,Buffer.from('changed'));await assert.rejects(resolver([page],{id:'own',workspace}),/校验失败/)
})

test('已登记的大尺寸现场原图可降采样用于汇报，其他项目和不一致登记继续拒绝',async t=>{
 const workspace=await mkdtemp(join(tmpdir(),'layout-big-asset-'));t.after(()=>rm(workspace,{recursive:true,force:true}))
 await mkdir(join(workspace,'原始资料'))
 const id=randomUUID(),path=join(workspace,'原始资料','survey.png'),width=3000,height=2200
 const raw=Buffer.alloc(width*height*3)
 let x=37
 for(let i=0;i<raw.length;i++){x^=x<<13;x^=x>>>17;x^=x<<5;raw[i]=x&255}
 const original=await sharp(raw,{raw:{width,height,channels:3}}).png({compressionLevel:0}).toBuffer()
 assert.ok(original.length>16*1024*1024&&original.length<32*1024*1024)
 await writeFile(path,original)
 const digest=createHash('sha256').update(original).digest('hex')
 const known={id,path,filename:'survey.png',bytes:original.length,sha256:digest,image:{format:'png',width,height}}
 let registered=known
 const resolve=createLayoutAssetResolver({query:async(_query,[owner,requested])=>({rows:owner==='own'&&requested===id?[registered]:[]})})
 const request=[{id:'survey-page',item:{figure:{materialId:id,caption:'场地现状'}}}]
 const source={id:'own',workspace}
 const [{nativeAssets:{image}}]=await resolve(request,source)
 assert.equal(image.sourceHash,digest)
 assert.equal(image.source,'project')
 assert.equal(image.materialId,id)
 assert.deepEqual(image.provenance,{source:'project',materialId:id,sourceHash:digest})
 assert.ok(image.width<=1800&&image.height<=1200)
 assert.ok(image.dataUrl.length<original.length)
 assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),digest)
 await assert.rejects(resolve(request,{id:'other',workspace}),/不存在/)
 for(const file of [{...known,image:null},{...known,image:{...known.image,format:'webp'}},
  {...known,image:{...known.image,width:9000,height:9000}},{...known,bytes:33*1024*1024}]){
  registered=file;await assert.rejects(resolve(request,source),/容量/)
 }
 registered={...known,image:{...known.image,width:width-1}}
 await assert.rejects(resolve(request,source),/尺寸/)
 registered={...known,bytes:known.bytes-1}
 await assert.rejects(resolve(request,source),/大小/)
 registered={...known,sha256:'a'.repeat(64)}
 await assert.rejects(resolve(request,source),/校验失败/)
})
