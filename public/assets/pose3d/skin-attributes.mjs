// Standard and interleaved Three.js attributes share the semantic X/Y/Z/W getters.
// Both honor stride, byte offset, and normalized integer weights without rewriting the model.
const channel=['getX','getY','getZ','getW']
export const skinComponent=(attribute,vertex,index)=>attribute[channel[index]](vertex)
