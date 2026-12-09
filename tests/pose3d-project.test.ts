import assert from 'node:assert/strict'
import {test} from 'node:test'
import {unzipSync,zipSync} from 'fflate'
import {exportPoseProject,inspectPoseProject,poseProjectFilename,poseSha} from '../src/lib/pose3dProject'
import type {ScenePose} from '../src/lib/pose3dSession'

const snapshotUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a92UAAAAASUVORK5CYII='
const modelSha='b'.repeat(64)
const view={p:[2,3,4],t:[0,1,0],zoom:1}
const scene:ScenePose={source:'builtin',v:1,supportVersion:2,q:{head:[0,0,0,1]},position:[0,0,0],rotation:[0,0,0,1],locks:{},poles:{},
 stage:.3,shot:view,camera:{...view,p:[-2,3,4]},outputSettings:{frame:'2:3',fit:false},
 support:{kind:'chair',v:1,x:0,z:-.14,height:.46,railHeight:.205,side:'l',contacts:['hand_l','seat']}}
const settings={mode:'pose',joint:'head',output:'depth'} as const
const input={scene,modelBlob:null,modelSha,includeModel:false,title:'可移植工程',settings,snapshotUrl}
const blob=(raw:Uint8Array)=>new Blob([new Uint8Array(raw)])
const file=(files:Record<string,Uint8Array>)=>blob(zipSync(files,{level:0}))
const decode=(x:Uint8Array)=>JSON.parse(new TextDecoder('utf-8').decode(x))
const encode=(x:unknown)=>new TextEncoder().encode(JSON.stringify(x))

test('editable 3D ZIP round trip retains selected joint, support, separate cameras and output settings without unrelated state',async()=>{
 const zip=await exportPoseProject({...input,scene:{...scene,apiKey:'should-not-exist',prompt:'not-a-project-field'}})
 const entries=unzipSync(zip)
 assert.deepEqual(Object.keys(entries).sort(),['manifest.json','scene.json','snapshot.png'])
 const read=await inspectPoseProject(blob(zip))
 assert.equal(read.title,input.title)
 assert.equal(read.snapshotSha,await poseSha(await read.snapshot.arrayBuffer()))
 assert.deepEqual(read.editor,{scene,controls:settings,model:{kind:'builtin',sha256:modelSha},embedded:null})
 assert.equal(poseProjectFilename('A/B'),'T8-3D-A_B-可编辑工程.zip')
})
test('unknown format or model kind only returns the verified snapshot',async()=>{
 const entries=unzipSync(await exportPoseProject(input))
 const m=decode(entries['manifest.json'])
 for(const manifest of [{...m,schema:31},{...m,model:{kind:'future',sha256:modelSha}}]){
  const read=await inspectPoseProject(file({...entries,'manifest.json':encode(manifest)}))
  assert.equal(read.editor,undefined)
  assert.match(read.reason??'',/快照/)
  assert.equal(read.width,1)
  assert.equal(read.snapshotSha,m.snapshot.sha256)
 }
})
test('embedded assets are explicit, reference-only exports omit bytes, and edited bytes are rejected',async()=>{
 const raw=Uint8Array.of(103,108,84,70,2,0,0,0,28,0,0,0,...Array(16).fill(0))
 const sha=await poseSha(raw)
 const args={...input,scene:{...scene,source:sha},modelSha:sha,modelBlob:blob(raw)}
 const reference=await inspectPoseProject(blob(await exportPoseProject(args)))
 assert.equal(reference.editor?.model.kind,'local')
 assert.equal(reference.editor?.embedded,null)
 const embedded=unzipSync(await exportPoseProject({...args,includeModel:true}))
 const open=await inspectPoseProject(file(embedded))
 assert.equal(open.editor?.model.kind,'embedded')
 assert.equal(await poseSha(await open.editor!.embedded!.arrayBuffer()),sha)
 raw[16]=42
 await assert.rejects(inspectPoseProject(file({...embedded,'model.glb':raw})),/模型指纹/)
})
test('reject malformed project state, wrong archive type and tampered snapshot rather than replacing a scene',async()=>{
 const entries=unzipSync(await exportPoseProject(input))
 entries['snapshot.png'][30]^=1
 await assert.rejects(inspectPoseProject(file(entries)),/SHA-256/)
 await assert.rejects(inspectPoseProject(file({'ordinary.png':new Uint8Array([1])})),/未知/)
 await assert.rejects(inspectPoseProject(blob(zipSync({'scene.json':encode(scene)},{level:6}))),/限制/)
 await assert.rejects(exportPoseProject({...input,scene:{...scene,camera:{p:[0,1,0],t:[0,1,0],zoom:1}}}),/相机/)
 await assert.rejects(exportPoseProject({...input,settings:{output:'skeleton',joint:null,mode:'camera'}}),/编辑器设置/)
})
