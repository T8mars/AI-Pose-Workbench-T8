// Offline single-file GLB intake. Reject unsupported data before GPU allocation.
export const MAX_GLB=48*1024*1024
export function inspectGLB(buf){
 if(!(buf instanceof ArrayBuffer)||buf.byteLength<24||buf.byteLength>MAX_GLB)throw Error('请选择不超过 48 MiB 的 GLB 2.0 单文件')
 const v=new DataView(buf)
 if(v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==buf.byteLength||v.getUint32(16,true)!==0x4e4f534a)throw Error('文件不是完整的 GLB 2.0')
 const n=v.getUint32(12,true)
 if(n>4*1024*1024||n+28>buf.byteLength)throw Error('GLB 描述或二进制段无效')
 const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buf,20,n)).trim())
 const binLen=v.getUint32(20+n,true)
 if(v.getUint32(24+n,true)!==0x004e4942||28+n+binLen!==buf.byteLength||d.asset?.version!=='2.0'||d.buffers?.length!==1||Object.hasOwn(d.buffers[0],'uri')||!Number.isSafeInteger(d.buffers[0].byteLength)||d.buffers[0].byteLength<1||d.buffers[0].byteLength>binLen)throw Error('请重新导出为自包含 GLB（嵌入缓冲区和贴图）')
 if(d.extensionsRequired?.some(e=>!['VRM','VRMC_vrm'].includes(e))||d.extensionsUsed?.some(e=>/draco|meshopt|basisu|instancing/i.test(e)))throw Error('首版不支持必需扩展或压缩网格／纹理；请导出无压缩 GLB')
 if(!d.meshes?.length||d.meshes.length>256||!d.nodes?.length||d.nodes.length>1024||(d.skins?.length??0)>32||(d.images?.length??0)>16)throw Error('没有网格或模型复杂度超过本机编辑上限')
 const acc=d.accessors??[]
 if(acc.length>12000||acc.some(a=>!Number.isSafeInteger(a.count)||a.count<0||a.count>3000000||a.sparse))throw Error('不支持此几何数据规模或稀疏访问器')
 if(acc.reduce((s,a)=>s+a.count*({SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type]??16)*4,0)>192*1024*1024)throw Error('解码后的几何数据过大')
 if(d.meshes.flatMap(m=>m.primitives||[]).reduce((s,x)=>s+(acc[x.attributes?.POSITION]?.count??0),0)>500000)throw Error('顶点超过 50 万，请先减面')
 const views=d.bufferViews??[]
 for(const b of views)if(b.buffer!==0||!Number.isSafeInteger(b.byteLength)||b.byteLength<0||!Number.isSafeInteger(b.byteOffset??0)||(b.byteOffset??0)<0||(b.byteOffset??0)+b.byteLength>d.buffers[0].byteLength)throw Error('几何数据超出文件范围')
 let pixels=0
 for(const im of d.images??[]){
  const b=views[im.bufferView]
  if(im.uri||!b||!['image/jpeg','image/png'].includes(im.mimeType))throw Error('只支持内嵌 PNG/JPEG 贴图；不会访问外部网址')
  const a=new DataView(buf,28+n+(b.byteOffset||0),b.byteLength);let w=0,h=0
  if(im.mimeType==='image/png'&&a.byteLength>=24&&a.getUint32(0)===0x89504e47){w=a.getUint32(16);h=a.getUint32(20)}
  else if(a.byteLength>8&&a.getUint16(0)===0xffd8){for(let j=2;j+9<a.byteLength;){if(a.getUint8(j)!==255)break;const m=a.getUint8(j+1),len=a.getUint16(j+2);if([192,193,194].includes(m)){h=a.getUint16(j+5);w=a.getUint16(j+7);break}if(len<2)break;j+=len+2}}
  pixels+=w*h;if(!w||!h||w>4096||h>4096||pixels>24000000)throw Error('贴图无法识别或解码大小超限')
 }
 const parents=new Set(),seen=new Set(),path=new Set()
 function walk(i){if(!Number.isInteger(i)||!d.nodes[i]||path.has(i))throw Error('骨架或场景层级无效');if(seen.has(i))return;path.add(i);for(const j of d.nodes[i].children??[]){if(parents.has(j))throw Error('场景节点重复挂接');parents.add(j);walk(j)}path.delete(i);seen.add(i)}
 d.nodes.forEach((_,i)=>walk(i))
 return d
}

// Validate original bytes, before GLTFLoader normalizes weights (including a zero vector).
// A rejected skin is removed from a disposable GLB copy; the file/stored original stays intact.
function reader(d, bin, index, type, allowed) {
 const a=d.accessors?.[index], v=d.bufferViews?.[a?.bufferView]
 const dims={VEC4:4,MAT4:16}[type], bytes={5121:1,5123:2,5126:4}[a?.componentType]
 if(!a||!v||!bytes||!allowed.includes(a.componentType)||a.type!==type) throw Error('权重、关节或绑定矩阵格式无效')
 const start=a.byteOffset??0,stride=v.byteStride??(dims*bytes)
 if(!Number.isSafeInteger(start)||start<0||start%bytes||!Number.isSafeInteger(stride)||stride<dims*bytes||stride%bytes||a.count<1||start+(a.count-1)*stride+dims*bytes>v.byteLength) throw Error('蒙皮数据超出有效缓冲区')
 const offset=(v.byteOffset??0)+start
 return {a,get(i,c){const o=offset+i*stride+c*bytes;return bytes===1?bin.getUint8(o):bytes===2?bin.getUint16(o,true):bin.getFloat32(o,true)}}
}
function verifySkin(d,bin){
 const influenced=new Set(), checked=new Map(), graph=new Set(),scene=d.scenes?.[d.scene??0]
 function visit(id){if(graph.has(id)||!d.nodes[id])return;graph.add(id);for(const child of d.nodes[id].children??[])visit(child)}
 for(const id of scene?.nodes??[])visit(id)
 for(const [nodeId,node] of d.nodes.entries()){
  if(node.skin==null)continue
  const skin=d.skins?.[node.skin],joints=skin?.joints,mesh=d.meshes?.[node.mesh]
  if(!Array.isArray(joints)||!joints.length||new Set(joints).size!==joints.length||joints.some(j=>!Number.isInteger(j)||!d.nodes[j])||!mesh?.primitives?.length)throw Error('蒙皮未正确绑定到网格／关节')
  const key=node.skin+':'+node.mesh
  if(!checked.has(key)){
   const used=new Set();checked.set(key,used)
   if(skin.inverseBindMatrices!=null){
    const mat=reader(d,bin,skin.inverseBindMatrices,'MAT4',[5126])
    if(mat.a.count!==joints.length)throw Error('逆绑定矩阵数量与骨架不一致')
    for(let i=0;i<mat.a.count;i++){
     const m=Array.from({length:16},(_,c)=>mat.get(i,c))
     const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5])
     if(!m.every(Number.isFinite)||!Number.isFinite(det)||det===0||m[3]!==0||m[7]!==0||m[11]!==0||Math.abs(m[15]-1)>.00001)throw Error('逆绑定矩阵无效或退化')
    }
   }
   for(const prim of mesh.primitives){
    const attr=prim.attributes??{}, pos=d.accessors?.[attr.POSITION], ix=reader(d,bin,attr.JOINTS_0,'VEC4',[5121,5123]),w=reader(d,bin,attr.WEIGHTS_0,'VEC4',[5121,5123,5126])
    if(Object.keys(attr).some(k=>/^(?:WEIGHTS|JOINTS)_[1-9]/.test(k)))throw Error('超过四路蒙皮影响，当前不能安全编辑')
    if(!pos||ix.a.count!==pos.count||w.a.count!==pos.count||ix.a.normalized||(w.a.componentType!==5126)!==!!w.a.normalized)throw Error('顶点、权重与关节格式或数量不匹配')
    const factor={5121:255,5123:65535,5126:1}[w.a.componentType]
    for(let i=0;i<pos.count;i++){
     let sum=0
     for(let c=0;c<4;c++){
      const j=ix.get(i,c),weight=w.get(i,c)/factor
      if(j>=joints.length||!Number.isFinite(weight)||weight<0||weight>1.00001)throw Error('顶点权重或关节下标无效')
      sum+=weight;if(weight>0.000001)used.add(joints[j])
     }
     if(Math.abs(sum-1)>.02)throw Error('存在全零或未归一的原始顶点权重')
    }
   }
  }
  if(graph.has(nodeId))for(const id of checked.get(key))influenced.add(id)
 }
 return influenced
}
function repack(d,buf,n){
 const json=new TextEncoder().encode(JSON.stringify(d)), jlen=Math.ceil(json.length/4)*4
 const bin=new Uint8Array(buf,20+n+8), out=new Uint8Array(28+jlen+bin.length),v=new DataView(out.buffer)
 for(const [off,value] of [[0,0x46546c67],[4,2],[8,out.length],[12,jlen],[16,0x4e4f534a],[20+jlen,bin.length],[24+jlen,0x004e4942]])v.setUint32(off,value,true)
 out.fill(32,20,20+jlen);out.set(json,20);out.set(bin,28+jlen);return out.buffer
}
export function prepareGLB(buf){
 const document=inspectGLB(buf),n=new DataView(buf).getUint32(12,true)
 const declared=!!(document.skins?.length||document.nodes.some(node=>node.skin!=null)||document.meshes.some(m=>m.primitives?.some(p=>p.attributes?.JOINTS_0!=null||p.attributes?.WEIGHTS_0!=null)))
 let influenced=new Set(),error=''
 if(declared){
  try{influenced=verifySkin(document,new DataView(buf,28+n));if(!influenced.size)throw Error('当前场景没有实际绑定的加权网格')}
  catch(e){error=e.message}
 }
 let data=buf
 if(error||document.extensionsRequired?.length){
  const copy=structuredClone(document)
  // The two accepted VRM extensions provide humanoid metadata here, not rendering/simulation.
  delete copy.extensionsRequired
  if(error){delete copy.skins;for(const node of copy.nodes)delete node.skin
   for(const m of copy.meshes)for(const p of m.primitives??[])for(const k of Object.keys(p.attributes??{}))if(/^(JOINTS|WEIGHTS)_/.test(k))delete p.attributes[k]}
  data=repack(copy,buf,n)
 }
 return {data,document,declared,influenced,error}
}
