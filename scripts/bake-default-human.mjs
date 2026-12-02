// Generate the shipping skinned neutral body, using the original CC0 rig and exact weights.
// Usage: node bake-default-human.mjs <verified upstream binary> <MIT morph runtime> <output.gltf.json>
import fs from 'node:fs'
import crypto from 'node:crypto'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const [input, runtime, output]=process.argv.slice(2)
const raw=fs.readFileSync(input), hash=crypto.createHash('sha256').update(raw).digest('hex')
if(hash!=='b93d95b0d74f9afcc039540a81b72b5c1ffaf59fd704f556ca2be8e8da415eaa')throw Error('Unexpected MakeHuman input')
const {parseMorphPack,buildStaticModelData,solveMorph}=await import(pathToFileURL(path.resolve(runtime)))
const mesh=parseMorphPack(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength))
const shape=solveMorph(mesh,{age:25,gender:.5,weight:.5,muscle:.5,height:.5,breast_size:0,firmness:.5,show_genitals:false})
const {indices,skinIndices,skinWeights,bones}=buildStaticModelData(mesh,false)
const source=[...new Set(indices)],ids=new Map(source.map((v,i)=>[v,i]))
const pos=new Float32Array(source.length*3),joints=new Uint16Array(source.length*4),weights=new Float32Array(source.length*4)
for(const [i,v] of source.entries()){
 pos.set(shape.vertices.subarray(v*3,v*3+3),i*3)
 joints.set(skinIndices.subarray(v*4,v*4+4),i*4)
 weights.set(skinWeights.subarray(v*4,v*4+4),i*4)
 const total=weights.slice(i*4,i*4+4).reduce((s,v)=>s+v,0)
 if(!total){weights[i*4]=1;joints[i*4]=0}else{for(let j=0;j<4;j++)weights[i*4+j]/=total}
}
const doc={asset:{version:'2.0',generator:'T8 fixed neutral pose rig',copyright:'MakeHuman body CC0-1.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Default mannequin',children:[1],mesh:0,skin:0}],skins:[],meshes:[],buffers:[],bufferViews:[],accessors:[]}
const chunks=[];let offset=0
function acc(array,componentType,type,n,meta={}){
 const bytes=Buffer.from(array.buffer,array.byteOffset,array.byteLength)
 const i=doc.bufferViews.length;doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length})
 chunks.push(bytes);offset+=bytes.length;const pad=(4-offset%4)%4;chunks.push(Buffer.alloc(pad));offset+=pad
 doc.accessors.push({bufferView:i,componentType,type,count:array.length/n,...meta});return i
}
const head=i=>Array.from(shape.bonePositions.subarray(i*6,i*6+3))
const inv=[]
for(const [i,b] of bones.entries()){
 const h=head(i),j=bones.findIndex(o=>o.name===b.parent),p=j<0?[0,0,0]:head(j)
 doc.nodes.push({name:b.name,translation:h.map((v,k)=>v-p[k]),children:bones.flatMap((o,k)=>o.parent===b.name?[k+1]:[])})
 if(!doc.nodes.at(-1).children.length)delete doc.nodes.at(-1).children
 inv.push(1,0,0,0,0,1,0,0,0,0,1,0,-h[0],-h[1],-h[2],1)
}
const min=[Infinity,Infinity,Infinity],max=min.map(x=>-x)
pos.forEach((v,i)=>{min[i%3]=Math.min(min[i%3],v);max[i%3]=Math.max(max[i%3],v)})
const attributes={POSITION:acc(pos,5126,'VEC3',3,{min,max}),JOINTS_0:acc(joints,5123,'VEC4',4),WEIGHTS_0:acc(weights,5126,'VEC4',4)}
doc.meshes.push({primitives:[{attributes,indices:acc(Uint16Array.from(indices,v=>ids.get(v)),5123,'SCALAR',1)}]})
doc.skins.push({joints:bones.map((_,i)=>i+1),inverseBindMatrices:acc(Float32Array.from(inv),5126,'MAT4',16),skeleton:1})
const bin=Buffer.concat(chunks)
doc.buffers.push({byteLength:bin.length,uri:'data:application/octet-stream;base64,'+bin.toString('base64')})
fs.writeFileSync(output,JSON.stringify(doc))
console.log(JSON.stringify({sourceSha256:hash,sourceVertices:mesh.vertexCount,visibleVertices:source.length,bones:bones.length,triangles:indices.length/3,poseReadyBytes:fs.statSync(output).size,box:{min,max}}))
