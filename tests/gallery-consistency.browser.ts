// Compare the actual reference identities, not just counts. Only the maintained
// gallery fixture is loaded and thumbnail bytes are replaced by colored tiles.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const context=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:960},serviceWorkers:'block'})
const errors:string[]=[]
try{
  context.setDefaultTimeout(7000)
  await context.route('**/*',(route:any)=>{
    const req=route.request(),url=new URL(req.url())
    if(url.origin!==origin||req.method()!=='GET'){errors.push(url.host);return route.abort()}
    if(url.pathname.startsWith('/data/'))return route.fulfill({json:[]})
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404})
    if(/\.(?:png|jpg|webp)$/i.test(url.pathname))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100"><rect width="80" height="100" fill="#156"/></svg>'})
    return route.continue()
  })
  const studio=await context.newPage(), full=await context.newPage()
  for(const page of [studio,full])page.on('pageerror',(error:Error)=>errors.push(error.message))
  const button=(page:any,name:string)=>page.getByRole('button',{name,exact:true})
  await studio.goto(origin+'/studio')
  await button(studio,'从图库选择').first().click()
  const modal=studio.getByRole('dialog')
  const field=modal.getByRole('textbox',{name:'搜索图库'})
  const tiles=modal.locator('button[aria-pressed][title] img')
  const ids=(cards:any)=>cards.evaluateAll((els:HTMLImageElement[])=>els.map(el=>decodeURIComponent(new URL(el.src).pathname)).sort())
  async function compare(tab:string,path:string,placeholder:RegExp,match:string,query:string,expected:number) {
    await full.goto(origin+path)
    const input=full.getByPlaceholder(placeholder)
    await input.fill(query)
    await modal.getByRole('tab',{name:tab,exact:true}).click()
    await field.fill(query.split(' ').reverse().join(' '))
    await full.waitForTimeout(380)
    const actual=await ids(full.locator(match))
    const picked=await ids(tiles)
    assert.equal(actual.length,expected,path+': '+actual.slice(0,3))
    assert.equal(new Set(actual).size,expected)
    assert.deepEqual(picked,actual)
    console.log('PASS',tab,query,'same',actual.length,'thumbnail identities in gallery and picker')
  }
  await compare('人像','/portraits',/搜索发型款式/,'div.cursor-zoom-in>img','Ｔ８-face-r5-01 短发',5)
  await compare('服装','/costumes',/搜索服装款式/,'button[aria-label^="查看 "][aria-label$=" 大图"]>img','T8-OUTFIT-R2-60 cosplay',9)
  const selector='div.cursor-zoom-in>img[alt*=" · "]'
  await compare('姿势','/poses',/搜索姿势/,selector,'俯视 坐姿',13)
  const before=await ids(tiles)
  const hidden=(await ids(full.locator(selector).first()))[0]
  await full.locator(selector).first().click()
  await button(full,'跳过此视角').click()
  await tiles.nth(12).waitFor({state:'detached'})
  assert.deepEqual(await ids(tiles),before.filter((x:string)=>x!==hidden))
  await button(full,'深度图 (Depth)').click()
  assert.equal((await ids(full.locator(selector))).length,12)
  await button(full,'管理跳过的视角').click()
  await button(full,'恢复此视角').click()
  await tiles.nth(12).waitFor()
  assert.deepEqual(await ids(tiles),before)
  assert.deepEqual(errors,[])
  console.log('PASS cross-tab view skip, depth paired, restore 13/13; external requests 0')
}finally{await browser.close()}
