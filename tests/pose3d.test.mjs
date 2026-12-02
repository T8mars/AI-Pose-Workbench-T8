import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {armature,major} from '../public/assets/pose3d/rig.mjs'
import {inspectGLB} from '../public/assets/pose3d/import.mjs'
const body=JSON.parse(fs.readFileSync(new URL('../public/assets/pose3d/default-human.json',import.meta.url),'utf8'))
function packet(fn=()=>{}){
 const d=structuredClone(body),bytes=Buffer.from(d.buffers[0].uri.split(',')[1],'base64');delete d.buffers[0].uri;fn(d)
 const json=Buffer.from(JSON.stringify(d)),jlen=Math.ceil(json.length/4)*4,len=28+jlen+bytes.length
 const out=Buffer.alloc(len,32);for(const [off,val] of [[0,0x46546c67],[4,2],[8,len],[12,jlen],[16,0x4e4f534a],[20+jlen,bytes.length],[24+jlen,0x004e4942]])out.writeUInt32LE(val,off)
 json.copy(out,20);bytes.copy(out,28+jlen);return out.buffer.slice(out.byteOffset,out.byteOffset+out.byteLength)
}
test('complete embedded body, 53 bones, both hands 3 joints per finger, weighted mesh intact',()=>{
 assert.equal(body.skins[0].joints.length,53)
 const nodes=body.nodes,lookup=Object.fromEntries(nodes.map(n=>[n.name,{parent:nodes.find(p=>p.children?.includes(nodes.indexOf(n)))}]))
 assert.ok(armature(lookup));assert.equal(major.length,7)
 for(const side of ['r','l'])for(const f of ['thumb','index','middle','ring','pinky'])for(const joint of ['01','02','03'])assert.ok(lookup[[f,joint,side].join('_')])
 const prim=body.meshes[0].primitives[0];assert.equal(body.accessors[prim.attributes.POSITION].count,13886)
 assert.equal(body.accessors[prim.indices].count/3,27676);assert.equal(inspectGLB(packet()).skins.length,1)
 const w=body.accessors[prim.attributes.WEIGHTS_0],v=body.bufferViews[w.bufferView],bytes=Buffer.from(body.buffers[0].uri.split(',')[1],'base64')
 for(let i=0;i<w.count;i++){let sum=0;for(let j=0;j<4;j++)sum+=bytes.readFloatLE(v.byteOffset+i*16+j*4);assert.ok(Math.abs(sum-1)<.00001)}
})
test('model import rejects external resources, oversized accessors, malformed topology and unsupported decoding',()=>{
 for(const change of [d=>d.images=[{uri:'https://example.invalid/texture.png'}],d=>d.extensionsRequired=['other'],d=>d.nodes[1].children=[1],d=>d.accessors[0].count=500001,d=>d.bufferViews[0].byteOffset=-1])assert.throws(()=>inspectGLB(packet(change)))
 assert.throws(()=>inspectGLB(new ArrayBuffer(32)));assert.throws(()=>inspectGLB(packet().slice(0,120)))
})
