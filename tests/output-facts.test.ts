import assert from 'node:assert/strict'
import {test} from 'node:test'
import {outputFacts,factsText} from '../src/lib/outputFacts'
import {generationPreflight} from '../src/lib/generationPreflight'
import {DEFAULT_API_CONFIG} from '../src/store/studioConfig'
import type {GenerationHistoryItem, GenerationSnapshot, ImageProviderId} from '../src/types/gallery'

const model='qwen-image-global-2.1'
function setup(provider:ImageProviderId='seedance',name=model){
  const {providers,...settings}=structuredClone(DEFAULT_API_CONFIG)
  settings.activeProvider=provider
  providers[provider].model=name
  settings.seedanceParams={[name]:{ratio:'1:1',resolution:'1k'}}
  const snapshot:GenerationSnapshot={prompt:'保留构图。暖光。人物正面。',settings,models:providers,
    recipe:{portrait:null,costume:null,pose:null,extraImages:[]}}
  const item:GenerationHistoryItem={id:'test',createdAt:1,provider,model:name,snapshot,prompt:snapshot.prompt,
    imageUrl:'image',recipeSummary:'fixture'}
  return {...item,snapshot}
}

test('recorded effective ratio only, ignore inactive channel, inactive model and extra options',()=>{
  const a=setup(),b=setup()
  b.snapshot.settings.gptParams.size='1024x1536'
  b.snapshot.settings.seedanceParams['unused']={ratio:'9:16'}
  b.snapshot.settings.seedanceParams[model]!.negativePrompt='not sent by this model'
  assert.equal(outputFacts(a,b).rows.length,0)
  b.snapshot.settings.seedanceParams[model]!.ratio='3:4'
  assert.deepEqual(outputFacts(a,b).rows,[{label:'比例与尺寸',left:'1:1 · 1K',right:'3:4 · 1K'}])
  const payload={metadata:{ratio:'4:3',resolution:'2k'},prompt:'中性光。'}
  a.snapshot.submittedSeedancePayload=payload
  b.snapshot.submittedSeedancePayload=payload
  assert.deepEqual(outputFacts(a,b).rows,[])
  assert.equal(outputFacts(a,b).left,'submission')
  assert.equal(outputFacts({...a,snapshot:undefined},b).unknown,true)
  assert.equal(outputFacts({...a,snapshot:undefined},b).rows.length,0)
})
test('skip unused settings of Gemini native, GPT chat, RunningHub; responses sends size and preflight accurately reports it',()=>{
  const g=setup('gpt','gpt-image-2')
  g.snapshot.settings.gptParams.endpointMode='chat'
  const h=structuredClone(g)
  h.snapshot.settings.gptParams.size='1536x1024'
  g.snapshot.settings.gptParams.size='auto'
  assert.deepEqual(outputFacts(g,h).rows,[])
  h.snapshot.settings.gptParams.endpointMode=g.snapshot.settings.gptParams.endpointMode='responses'
  assert.equal(outputFacts(g,h).rows.length,1)
  const base=structuredClone(DEFAULT_API_CONFIG)
  assert.equal(generationPreflight({...base,...h.snapshot.settings},h.snapshot.recipe,'a',1,undefined,{requireKey:false}).size,'1536x1024')
  const m=setup('gemini','gemini-2.5')
  m.snapshot.settings.geminiParams={endpointMode:'native',imageSize:'1K',aspectRatio:'1:1'}
  const n=structuredClone(m);n.snapshot.settings.geminiParams.imageSize='2K'
  assert.deepEqual(outputFacts(m,n).rows,[])
  const rh=setup('runninghub-global'),other=structuredClone(rh)
  other.snapshot.settings.pixaiParams.aspectRatio='2:3'
  other.snapshot.settings.sendStitchedSheet=!rh.snapshot.settings.sendStitchedSheet
  assert.deepEqual(outputFacts(rh,other).rows,[])
})
test('only changed sentences, depth/angle and reordered extras are projected; never expose raw sources or credentials',()=>{
  const a=setup()
  a.snapshot.settings.sendStitchedSheet=false
  a.snapshot.recipe.extraImages=[{id:'1',url:'hidden-1',name:'纸伞'},{id:'2',url:'hidden-2',name:'丝带'}]
  a.snapshot.recipe.pose={id:'x',姿势名称:'站立',角度:'正面',原图:'img/hidden.png'} as NonNullable<GenerationSnapshot['recipe']['pose']>
  const b=structuredClone(a)
  b.snapshot.recipe.pose!.useDepth=true
  b.snapshot.recipe.pose!.角度='俯视'
  b.snapshot.recipe.extraImages!.reverse()
  b.snapshot.prompt='保留构图。冷光。人物正面。'
  const result=outputFacts(a,b)
  assert.deepEqual(result.rows.map(r=>r.label),['参考图 1','参考图 2','参考图 3','提示词'])
  assert.match(result.rows[0].right,/俯视.*深度图/)
  assert.equal(result.rows.at(-1)!.right,'冷光。')
  assert.doesNotMatch(JSON.stringify(result),/hidden|保留构图/)
  b.snapshot.recipe.extraImages![0].name='file:///hidden/secrets.png'
  b.snapshot.prompt='A. https://hidden.invalid/path?api_key=hidden'
  assert.doesNotMatch(JSON.stringify(outputFacts(a,b)),/hidden/)
  for(const value of ['myShort','sk-testkey','D:\\dir\\a.png','data:image/png;base64,123','host.example.com','bearer abc'])
    assert.equal(factsText(value,['myShort']),'已隐藏')
})
