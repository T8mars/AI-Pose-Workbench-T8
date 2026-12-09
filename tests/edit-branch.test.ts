import assert from 'node:assert/strict'
import test from 'node:test'
import { activeEditSource, editBranchIssue, makeEditBranch } from '../src/lib/editBranch'
import { historyMediaStatus } from '../src/lib/generationPrivacy'
import { withEditorOptions } from '../src/lib/studioDraft'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { GenerationHistoryItem, RecipeState } from '../src/types/gallery'
const image='data:image/png;base64,aGk='
const recipe: RecipeState = { portrait: null, costume: null, pose: null, extraImages: [{id:'prior',name:'old reference',url:image}] }
const editable = { reuseSettings:false,keepReferences:false }
const base = { id:'original',createdAt:1,model:'one',imageUrl:image,prompt:'original prompt',provider:'runninghub-cn',recipeSummary:'Original' } satisfies GenerationHistoryItem

test('creates a source-only edit without overwriting original settings; adds other references only on opt-in', () => {
  const cfg = structuredClone(DEFAULT_API_CONFIG)
  cfg.activeProvider = 'runninghub-cn'
  cfg.providers['runninghub-cn'].apiKey = 'only-here'
  const {providers,...settings} = cfg
  const item: GenerationHistoryItem = {...base,snapshot:{recipe,prompt:base.prompt,settings,
    models:Object.fromEntries(Object.entries(providers).map(([key,value])=>[key,{model:value.model,customModel:value.customModel}])) as NonNullable<GenerationHistoryItem['snapshot']>['models']}}
  const before = structuredClone(item)
  const branch = makeEditBranch(item,cfg,editable,true,'source')
  assert.equal(branch.prompt,'')
  assert.equal(branch.recipe.extraImages?.length,1)
  assert.equal(activeEditSource(branch.recipe)?.parentId,'original')
  assert.deepEqual(item,before)
  assert.match(editBranchIssue(branch.recipe,cfg,'') || '',/请先写明/)
  assert.equal(editBranchIssue(branch.recipe,cfg,'change color'),undefined)
  const withOriginal = makeEditBranch(item,cfg,{reuseSettings:true,keepReferences:true},true,'source')
  assert.deepEqual(withOriginal.recipe.extraImages?.map(row=>row.id),['source','prior'])
  assert.doesNotMatch(JSON.stringify(withOriginal),/only-here/)
  assert.equal(withEditorOptions(cfg,withOriginal.options).providers['runninghub-cn'].apiKey,'only-here')
})

test('private lineage stays restricted across a new output and cannot launch a branch in safe mode', () => {
  const cfg = structuredClone(DEFAULT_API_CONFIG)
  cfg.activeProvider='runninghub-cn'
  const imported = {...base, importedWork:{restricted:true,refs:[]}}
  assert.throws(()=>makeEditBranch(imported,cfg,editable,true,'source'),/安全模式/)
  const branch = makeEditBranch(imported,cfg,editable,false,'source')
  assert.equal(historyMediaStatus({...base,snapshot:{recipe:branch.recipe} as NonNullable<GenerationHistoryItem['snapshot']>}), 'restricted')
  assert.throws(()=>makeEditBranch({...base,imageUrl:'https://example.invalid/test.png'},cfg,editable,true,'source'),/本地成片/)
})

test('ComfyUI requires an explicit usable image node and blocks changed or ignored source mappings', () => {
  const cfg = structuredClone(DEFAULT_API_CONFIG)
  cfg.activeProvider = 'comfyui'
  cfg.comfyuiParams.workflowJson = '{"1":{"class_type":"LoadImage","inputs":{"image":"a.png"}}}'
  cfg.comfyuiParams.portraitNodeId = '1'
  assert.throws(()=>makeEditBranch(base,cfg,editable,true,'source'),/图片节点/)
  const branch = makeEditBranch(base,cfg,{...editable,comfyNodeId:'1'},true,'source')
  assert.equal(branch.options.parameters?.comfyui?.portraitNodeId,'none')
  assert.equal(branch.recipe.workflowImages?.['1']?.url,image)
  assert.equal(editBranchIssue(branch.recipe,withEditorOptions(cfg,branch.options),'replace background'),undefined)
  assert.match(editBranchIssue(branch.recipe,cfg,'replace background') || '', /恢复该工作流/)
  assert.match(editBranchIssue({...branch.recipe,workflowImages:{}},cfg,'replace background') || '',/找不到/)
})
