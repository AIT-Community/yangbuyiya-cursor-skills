import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initProject, here, inspect, runtimeInfo } from '../workbench/review/project.mjs'
import { read, act, version } from '../workbench/review/store.mjs'
import { upgradeProject } from '../workbench/review/upgrade.mjs'
import { createReviewServer } from '../workbench/review/service.mjs'

function oldProject(t) {
 const dir=mkdtempSync(join(tmpdir(),'cursor-previous-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}))
 const root=initProject(dir,'旧工程')
 const p=join(root,'project.json')
 const data=JSON.parse(readFileSync(p))
 data.engineVersion=data.history[0].engineVersion=1
 writeFileSync(p,JSON.stringify(data))
 copyFileSync(join(here,'runtime/player-v1.js'),join(root,'runtime/player.js'))
 unlinkSync(join(root,'runtime/manifest.json'))
 return root
}
test('缺少历史脚本时不能静默改用现代引擎，恢复旧库后可切回 V1 内容',t=>{
 const old=oldProject(t)
 const original=readFileSync(join(old,'project.json'))
 const {root}=upgradeProject(old,{apply:true})
 const s=read(root)
 assert.equal(s.version,2)
 const archive=join(root,'runtime/player-v1.js')
 unlinkSync(archive)
 assert.equal(inspect(root,version(root,1)).ok,false)
 const op={type:'restore',target:1,version:s.version,draftRevision:s.draftRevision}
 assert.throws(()=>act(root,op),/旧播放器/)
 assert.equal(read(root).version,2)
 copyFileSync(join(old,'runtime/player.js'),archive)
 const restored=act(root,op)
 assert.equal(restored.engineVersion,1)
 assert.equal(runtimeInfo(root,restored.video).old,true)
 assert.deepEqual(readFileSync(join(old,'project.json')),original)
})
test('旧播放器只允许先保存已有标题草稿，未知接口拒绝开放写入',async t=>{
 const root=oldProject(t)
 const s=read(root)
 const video=structuredClone(s.video)
 video.scenes[0].elements[0].text='已有标题草稿'
 const d=act(root,{type:'draft',video,version:1,draftRevision:0})
 const service=createReviewServer()
 const origin=await service.listen()
 t.after(()=>{service.server.closeAllConnections();service.server.close()})
 const url=service.register(root)
 const post=type=>fetch(url+'action',{method:'POST',headers:{'content-type':'application/json',origin},
  body:JSON.stringify({type,projectId:s.id,version:1,draftRevision:d.draftRevision,video})})
 assert.equal((await post('edit')).status,400)
 assert.equal((await post('save')).status,200)
 assert.equal(read(root).video.scenes[0].elements[0].text,'已有标题草稿')
 const copy=upgradeProject(root,{apply:true})
 assert.equal(read(copy.root).version,3)
 const file=join(root,'runtime/manifest.json')
 writeFileSync(file,JSON.stringify({api:9,mode:'full'}))
 assert.equal((await fetch(url+'runtime')).status,400)
 assert.equal(read(root).version,2)
})
