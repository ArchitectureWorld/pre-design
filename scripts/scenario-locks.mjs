import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {open,readFile,rm,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

async function withLock(path,scope,runId,waitMs,action){
  const deadline=Date.now()+waitMs
  const owner=JSON.stringify({format:'pre-design-acceptance-lock-v2',scope,runId,pid:process.pid,token:randomUUID()})+'\n'
  let handle,reported=false,emptySince
  while(!handle){
    try{handle=await open(path,'wx',0o600)}
    catch(error){
      if(error.code!=='EEXIST')throw error
      let mark
      try{mark=(await readFile(path,'utf8')).trim()}catch(readError){if(readError.code==='ENOENT')continue;throw readError}
      if(!mark){
        emptySince??=Date.now()
        if(Date.now()-emptySince<1500){await delay(30);continue}
      }
      let holder
      if(/^\d+$/.test(mark))holder={pid:Number(mark),runId:'旧版运行器'}
      else{
        try{holder=JSON.parse(mark)}catch{/* Preserve an unrecognized lock. */}
        assert(holder?.format==='pre-design-acceptance-lock-v2'&&holder.scope===scope&&holder.token&&holder.runId,
          '保留无法识别的锁，请核对其来源：'+path)
      }
      assert(Number.isSafeInteger(holder.pid)&&holder.pid>0,'保留不明进程的锁：'+path)
      const description=scope+' 正被 '+holder.runId+'（PID '+holder.pid+'）占用：'+path
      if(!waitMs||Date.now()>=deadline)throw Error(description)
      try{process.kill(holder.pid,0)}catch(probe){
        if(probe.code==='ESRCH')throw Error('锁的记录进程已退出，保留文件待核对：'+path)
        if(probe.code!=='EPERM')throw probe
      }
      if(!reported){console.log('等待现有进程释放',description);reported=true}
      await delay(200)
    }
  }
  try{
    await handle.writeFile(owner)
    return await action()
  }finally{
    try{
      const [held,current]=await Promise.all([handle.stat(),stat(path)])
      assert(held.dev===current.dev&&held.ino===current.ino&&await readFile(path,'utf8')===owner,'锁已由外部替换，保留现场：'+path)
      await rm(path)
    }finally{await handle.close()}
  }
}

export function withLedgerLock(root,runId,waitMinutes,action){
  return withLock(join(root,'active-scenario-run.lock'),'全局清单',runId,waitMinutes*60_000,action)
}
export function withScenarioLock(root,code,runId,action){
  assert(/^S(?:0[1-9]|1[0-8])$/.test(code),'未知场景锁')
  return withLock(join(root,'active-'+code+'.lock'),code,runId,0,action)
}
