// An internal linkage, never a verbatim source task ID (which may contain an endpoint).
// Including the ID's length and two independent hashes also avoids matching on a basename.
export function localIdentity(id:string) {
  let a=2166136261,b=5381
  for(let i=0;i<id.length;i++){const c=id.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c}
  return id.length + '-' + (a>>>0).toString(16) + '-' + (b>>>0).toString(16)
}
