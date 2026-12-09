import { checkInpaintDimensions } from './localInpaintRaster'

const pngMagic = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const crcTable = Uint32Array.from({length:256}, (_, n) => {
  for (let i=0;i<8;i++) n = n&1 ? 0xedb88320^(n>>>1) : n>>>1
  return n>>>0
})
function crc32(data:Uint8Array) {
  let crc=0xffffffff
  for (const value of data) crc=crcTable[(crc^value)&255]^(crc>>>8)
  return (crc^0xffffffff)>>>0
}
function chunk(kind:string,body:Uint8Array){
  const out=new Uint8Array(body.length+12)
  const dv=new DataView(out.buffer)
  dv.setUint32(0,body.length)
  for(let i=0;i<4;i++)out[4+i]=kind.charCodeAt(i)
  out.set(body,8)
  dv.setUint32(out.length-4,crc32(out.subarray(4,-4)))
  return out
}
function paeth(a:number,b:number,c:number) {
  const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c)
  return da<=db&&da<=dc?a:db<=dc?b:c
}

async function inflateExact(parts:BlobPart[], length:number) {
  const reader=new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  const out=new Uint8Array(length)
  let used=0
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)return used===length?out:undefined
      if(value.length>length-used){await reader.cancel();return}
      out.set(value,used);used+=value.length
    }
  }finally{reader.releaseLock()}
}

// Canvas stores premultiplied pixels. For ordinary, unprofiled RGBA PNGs read
// actual source samples instead, including RGB under a zero alpha channel.
// Other formats, interlace, color profiles and animation keep the usual browser decode.
export async function plainPngRgba(blob:Blob,width:number,height:number):Promise<Uint8ClampedArray|undefined>{
  if(blob.type!=='image/png'||blob.size>32*1024*1024||blob.size<45||typeof DecompressionStream==='undefined'||
     typeof CompressionStream==='undefined')return
  checkInpaintDimensions(width,height)
  try{
    const bytes=new Uint8Array(await blob.arrayBuffer()), dv=new DataView(bytes.buffer)
    if(pngMagic.some((v,i)=>bytes[i]!==v))return
    if(dv.getUint32(8)!==13||dv.getUint32(12)!==0x49484452||dv.getUint32(16)!==width||dv.getUint32(20)!==height||
       bytes[24]!==8||bytes[25]!==6||bytes[26]||bytes[27]||bytes[28])return
    if(crc32(bytes.subarray(12,29))!==dv.getUint32(29))return
    const compressed:BlobPart[]=[]
    let ended=false, sawData=false, dataClosed=false
    for(let offset=33;offset<=bytes.length-12;){
      const n=dv.getUint32(offset)
      if(n>bytes.length-offset-12)return
      const code=String.fromCharCode(...bytes.subarray(offset+4,offset+8)),at=offset+8,end=at+n
      if(code==='IEND'){
        if(n!==0||end+4!==bytes.length||crc32(bytes.subarray(offset+4,end))!==dv.getUint32(end))return
        ended=true;break
      }
      if(code==='IDAT'){
        if(dataClosed||crc32(bytes.subarray(offset+4,end))!==dv.getUint32(end))return
        sawData=true
        if(n)compressed.push(bytes.subarray(at,end))
      }else{
        if(sawData)dataClosed=true
        if((bytes[offset+4]&32)===0||['iCCP','cICP','gAMA','cHRM','eXIf','acTL','fcTL','fdAT','tRNS'].includes(code))return
      }
      offset=end+4
    }
    if(!ended||!compressed.length)return
    const stride=width*4
    const scan=await inflateExact(compressed,height*(stride+1))
    if(!scan)return
    const rgba=new Uint8ClampedArray(width*height*4)
    for(let y=0;y<height;y++){
      const pos=y*(stride+1),filter=scan[pos],start=y*stride
      if(filter>4)return
      for(let x=0;x<stride;x++){
        const left=x>=4?rgba[start+x-4]:0,up=y?rgba[start+x-stride]:0,corner=y&&x>=4?rgba[start+x-stride-4]:0
        const predictor=filter===1?left:filter===2?up:filter===3?((left+up)>>>1):filter===4?paeth(left,up,corner):0
        rgba[start+x]=(scan[pos+1+x]+predictor)&255
      }
    }
    return rgba
  }catch{return}
}

/** Write straight-alpha samples without passing them back through a canvas. */
export async function losslessRgbaPng(rgba:Uint8ClampedArray,width:number,height:number) {
  checkInpaintDimensions(width,height)
  if(rgba.length!==width*height*4)throw new Error('inpaint-size-mismatch')
  const stride=width*4,scan=new Uint8Array((stride+1)*height)
  for(let y=0;y<height;y++){
    const start=y*stride,pos=y*(stride+1)
    scan[pos]=1 // Sub filter is lossless and compresses neighboring samples well.
    for(let x=0;x<stride;x++)scan[pos+1+x]=rgba[start+x]-(x>=4?rgba[start+x-4]:0)
  }
  const stream=new Blob([scan]).stream().pipeThrough(new CompressionStream('deflate'))
  const compressed=new Uint8Array(await new Response(stream).arrayBuffer())
  const head=new Uint8Array(13), dv=new DataView(head.buffer)
  dv.setUint32(0,width);dv.setUint32(4,height);head[8]=8;head[9]=6
  return new Blob([pngMagic,chunk('IHDR',head),chunk('IDAT',compressed),chunk('IEND',new Uint8Array(0))],{type:'image/png'})
}
