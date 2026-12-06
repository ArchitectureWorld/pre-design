import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createBinaryRasterIndexer as create,VERIFIED_RASTER_MAX as MAX} from '../src/binary-raster-index.mjs'
const bytes=21*1024*1024
test('inspects the same on-disk 21 MiB original with normal decoder instead of metadata-only discard',async()=>{
 const f=create(async(path,name)=>{assert.equal(path,'/project/original');assert.equal(name,'site.JPG');return {width:4962,height:7019,format:'jpeg'}})
 assert.deepEqual(await f({bytes,path:'/project/original'},'site.JPG'),{width:4962,height:7019,format:'jpeg'})
})
test('no decoding on non-raster or over-cap uploads',async()=>{
 const f=create(async()=>assert.fail('unexpected decode'))
 for(const [size,file] of [[MAX+1,'huge.jpg'],[bytes,'plan.pdf'],[0,'empty.png'],[Infinity,'large.png']])
 assert.equal(await f({bytes:size,path:'uploaded'},file),null)
})
test('a corrupt raster cannot become eligible',async()=>{
 const f=create(async()=>{throw Error('truncated')})
 assert.equal(await f({bytes,path:'bad'},'bad.jpg'),null)
 assert.equal(await f({bytes:40,path:'bad-small'},'bad.jpg'),null)
})
test('serializes expensive images with explicit busy; never silently accepts overflow',async()=>{
 const running=[],unblock=[]
 const f=create(async(p)=>{running.push(p);return new Promise(r=>unblock.push(r))},{maxLargePending:2})
 const a=f({bytes,path:'a'},'site.jpg'),b=f({bytes,path:'b'},'other.jpg')
 await assert.rejects(f({bytes,path:'c'},'third.jpg'),e=>e.code==='MATERIAL_RASTER_QUEUE_BUSY'&&e.statusCode===503)
 assert.deepEqual(running,['a']);unblock[0]({format:'jpeg'});await a;
 await new Promise(r=>setImmediate(r));assert.deepEqual(running,['a','b']);unblock[1]({format:'jpeg'});await b
})
