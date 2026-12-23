// Synthetic local slots, no remote access or saved API credentials.
module.exports=async()=>{
  const db=await new Promise((ok,fail)=>{
    const req=indexedDB.open('pose_atlas_studio_db',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('kv_store')
    req.onsuccess=()=>ok(req.result);req.onerror=fail
  })
  localStorage.setItem('pose_atlas_api_config_v3',JSON.stringify({activeProvider:'runninghub-cn'}))
  const canvas=document.createElement('canvas');canvas.width=canvas.height=250
  const image=(id,fill)=>{
    const ctx=canvas.getContext('2d')
    ctx.fillStyle=fill;ctx.fillRect(0,0,250,250)
    const url=canvas.toDataURL()
    return {id,source:'upload',原图:url,缩略图:url,检索:id}
  }
  const recipe={
    portrait:{...image('face','#359387'),分区:'上传',发长:'长发',发型名称:'标准基础款',标题:'测试人像',宽:250,高:250,字节数:100,精选:false,热门:false},
    costume:{...image('cloth','#dfd2af'),分类:'上传',服装名称:'测试服装',标签:[],关键词:''},
    pose:{...image('pose','#748caa'),体系:'上传',姿势编号:'',分类:'上传',姿势名称:'测试姿势',角度:''},
    extraImages:[]
  }
  const tx=db.transaction('kv_store','readwrite')
  tx.objectStore('kv_store').put(recipe,'pose_atlas_recipe_v3')
  await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=fail})
  db.close()
}
