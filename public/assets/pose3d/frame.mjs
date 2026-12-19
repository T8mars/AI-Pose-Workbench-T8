export const DEFAULT_POSE_FRAME='4:5'
export const POSE_FRAMES=Object.freeze([
  Object.freeze({id:DEFAULT_POSE_FRAME,width:768,height:960}),
  Object.freeze({id:'1:1',width:1024,height:1024}),
  Object.freeze({id:'2:3',width:768,height:1152}),
  Object.freeze({id:'9:16',width:720,height:1280}),
])

export function poseFrame(id=DEFAULT_POSE_FRAME) {
  const frame=POSE_FRAMES.find(frame=>frame.id===id)
  if(!frame)throw Error('不支持的姿势输出画幅。')
  return frame
}

/** Flat [right, up, positive camera distance] points. No mesh units are assumed.
 * Compensating camera translation preserves direction, focal length and zoom. */
export function fitPoseProjection(points,{slopeX,slopeY,near,far,fit=true,margin=.075}) {
  if(points.length<3 || points.length%3 || ![slopeX,slopeY,near,far].every(x=>Number.isFinite(x)&&x>0) ||
      far<=near || !Number.isFinite(margin)||margin<0||margin>=.5)throw Error('姿势画幅或投影无效。')
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity
  for(let i=0;i<points.length;i+=3){
    const x=points[i],y=points[i+1],z=points[i+2]
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw Error('模型投影存在无效坐标。')
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)
    minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z)
  }
  function limits(cx,cy,back,farPlane) {
    let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,planes=false
    for(let i=0;i<points.length;i+=3){
      const z=points[i+2]+back
      if(z<near || z>farPlane)planes=true
      if(z<=0)continue
      const x=(points[i]-cx)/(z*slopeX),y=(points[i+1]-cy)/(z*slopeY)
      left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y)
    }
    return {left:left===Infinity?null:left,right:right===-Infinity?null:right,bottom:bottom===Infinity?null:bottom,top:top===-Infinity?null:top,
      clipped:planes||left < -1||right > 1||bottom < -1||top > 1,planes}
  }
  const original=limits(0,0,0,far)
  const available=1-2*margin
  let x=0,y=0,back=0,nextFar=far
  if(fit&&(original.clipped || original.left < -available||original.right > available||original.bottom < -available||original.top > available)){
    x=(minX+maxX)*.5;y=(minY+maxY)*.5
    for(let i=0;i<points.length;i+=3){
      const z=points[i+2]
      back=Math.max(back,near*1.1-z,Math.abs(points[i]-x)/(slopeX*available)-z,Math.abs(points[i+1]-y)/(slopeY*available)-z)
    }
    if(back>0)back+=.001
    nextFar=Math.max(nextFar,maxZ+back+.05)
  }
  return { shift:[x,y,back], adjusted:Math.abs(x)+Math.abs(y)+back>1e-7,far:nextFar,original,
    bounds:limits(x,y,back,nextFar),distance:[minZ+back,maxZ+back] }
}
