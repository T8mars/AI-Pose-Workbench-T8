// Disposable profile. Byte duplicates remain distinct from hints, even on mobile.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const origin = process.env.STUDIO_TEST_URL!
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
const page = await browser.newPage({ locale:'zh-CN', serviceWorkers:'block', viewport:{width:390,height:844} })
const problems:string[] = []
page.setDefaultTimeout(7000)
try {
  page.on('pageerror', (e:Error) => problems.push(e.message))
  await page.route('**/*', (route:any) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || url.pathname.startsWith('/api/') || req.method() !== 'GET') {
      problems.push('Unexpected request: '+url.pathname)
      return route.abort()
    }
    if (url.pathname.startsWith('/data/')) return route.fulfill({ json: [] })
    return route.continue()
  })
  const review=page.getByRole('dialog',{name:'导入前核对'})
  const btn=(name:string,el=review)=>el.getByRole('button',{name,exact:true})
  async function picture(name:string, color:string, style:number, reencode=false) {
    const mimeType = reencode?'image/jpeg':'image/png'
    const b64=await page.evaluate(([color,style,mime]:[string,number,string])=>{
      const canvas=document.createElement('canvas')
      canvas.width=192;canvas.height=256
      const ctx=canvas.getContext('2d')!
      ctx.fillStyle='#f3f1ff';ctx.fillRect(0,0,192,256)
      ctx.fillStyle=color
      ctx.fillRect(44+style*9,42,98,180)
      ctx.fillStyle='#171922';ctx.fillRect(53+style*7,82,32,19)
      ctx.fillRect(105+style*3,82,32,19)
      return canvas.toDataURL(mime,.94).split(',')[1]
    },[color,style,mimeType])
    return {name:name+(reencode?'.jpg':'.png'),mimeType,buffer:Buffer.from(b64,'base64')}
  }
  async function stage(files:any[]){
    await page.locator('input[type=file][multiple]').setInputFiles(files)
    await review.waitFor()
  }
  async function compare(count:number) {
    await btn('检查近似图').click()
    await review.getByText('已读取 '+count+' 张，跳过 0 张。').waitFor()
    assert.equal(await review.evaluate((e:HTMLElement)=>e.scrollWidth>e.clientWidth+1),false)
  }
  async function commit(n:number) {
    await btn('确认导入 ('+n+')').click()
    await review.waitFor({state:'hidden'})
  }
  await page.goto(origin+'/costumes')
  await btn('上传服装',page).waitFor()
  const original=await picture('blue','#2233cc',0)
  const duplicate={...original,name:'exact.png'}
  const recoded=await picture('saved-again','#2233cc',0,true)
  await stage([original,duplicate,recoded,await picture('red','#cc3322',0)])
  await compare(3)
  assert.deepEqual(await review.locator('img').evaluateAll((els:HTMLImageElement[])=>els.map(e=>e.alt)),['saved-again','blue'])
  assert.equal(await review.getByLabel('仍保留重复副本').isChecked(),false)
  await review.getByLabel('本批新记录标为私密').check()
  assert.equal(await review.locator('img').count(),0)
  assert.equal(await btn('检查近似图').count(),0)
  await review.getByLabel('本批新记录标为私密').uncheck()
  await commit(3)
  await btn('自定义服装 (3)',page).waitFor()
  await stage([await picture('private-local','#55dd11',2)])
  await review.getByLabel('本批新记录标为私密').check()
  await commit(1)
  await stage([await picture('private-copy','#55dd11',2,true)])
  await compare(4)
  assert.equal(await review.locator('img').count(),0)
  await btn('取消').click()
  await page.goto(origin+'/poses')
  await btn('上传姿势',page).waitFor()
  const views=['正面','俯视','仰视','侧面','斜侧']
  await stage(await Promise.all(views.map((name,i)=>picture('P322-'+name,'#445566',i))))
  await compare(5)
  assert.equal(await review.getByText('同动作多视图？仅文件名提示').count(),4)
  if(process.env.T8_PHOTO_QA)await page.screenshot({path:join(process.env.T8_PHOTO_QA,'near-mobile.png')})
  await commit(5)
  await btn('自定义姿势 (5)',page).waitFor()
  await page.goto(origin+'/portraits')
  await page.locator('input[type=file][multiple]').waitFor({state:'attached'})
  await stage([await picture('a','#d9bda8',0),await picture('b','#d9bda8',1)])
  await compare(2)
  assert.equal(await review.locator('img').count(),0)
  await commit(2)
  await btn('自定义脸谱 (2)',page).waitFor()
  assert.deepEqual(problems,[])
  console.log('PASS: recoded pair only; byte repeat skipped, colour variant kept; private excluded; five view hints not merged; synthetic face-like drawings kept separately; no requests')
}finally{await browser.close()}
