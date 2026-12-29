import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PhotoArtPanel } from '../src/components/studio/PhotoArtPanel'
import {
  applyArtPreset, ART_FIELDS, ART_KEYS, ART_PRESETS, ART_SCRIPTS, defaultArt, directArt, insertArtVariable, normalizeArt, setArtChoice,
  type PhotoArt,
} from '../src/lib/photoArt'
import { uploadedReferences } from '../src/lib/recipeImages'
import { referencePromptForRequest } from '../src/lib/referenceRoles'
import { STYLE_PRESETS, styleCardPrompt } from '../src/lib/stylePresets'
import { buildStudioRecipePrompt } from '../src/services/aiGenerator'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { ApiConfig, RecipeState } from '../src/types/gallery'

const recipe: RecipeState = uploadedReferences('Neutral', 'data:image/png;base64,QQ==', 100, 100, 1)
const config: ApiConfig = { ...structuredClone(DEFAULT_API_CONFIG), activeProvider: 'gpt' }
const direct = (art: PhotoArt, index = 0, manual: string | null = null, seed = 112) =>
  directArt(art, recipe, config, manual, index, 6, seed)

test('an individual light replaces only the direction of the series light, including on a returned shot',()=>{
  const art=setArtChoice({...defaultArt(),series:true},'light','fixed',['金色逆光'])
  const render=(ownLight:boolean,manual:string|null)=>directArt(art,recipe,config,manual,0,6,112,112,undefined,{index:0,total:6,ownLight}).prompt
  const base=render(false,null)
  assert.match(base,/统一布景、光向/)
  const edited=render(true,base)
  assert.match(edited,/金色逆光/)
  assert.match(edited,/光线以本镜为准/)
  assert.doesNotMatch(edited,/统一布景、光向/)
  const restored=render(false,edited)
  assert.match(restored,/统一布景、光向/)
  assert.doesNotMatch(restored,/光线以本镜为准/)
})

test('unchanged editor uses the studio defaults and preserves authored prompts and style cards', () => {
  const art = defaultArt()
  assert.equal(direct(art).prompt, buildStudioRecipePrompt(recipe, config))
  assert.equal(direct(art, 0, '图1；[[ref:pose]]').prompt, '图1；[[ref:pose]]')
  const cfg = { ...config, stylePreset: 'film', styleCardNote: '轻微漏光' }
  for (const draft of ['自然站立', null]) {
    const base = draft ?? buildStudioRecipePrompt(recipe, cfg)
    assert.equal(directArt(art, recipe, cfg, draft, 0, 3, 0).prompt,
      styleCardPrompt(base, 'film', cfg.styleCardNote, draft !== null))
  }
})

test('all built-in presets keep valid fixed choices and preserve script, user notes and guards', () => {
  const original = { ...defaultArt(), series: true, notes: '背景干净', script: '站立\n侧身' }
  original.guards.hair = false
  const snapshot = structuredClone(original)
  for (const preset of ART_PRESETS) {
    const art = applyArtPreset(original, preset.id)
    assert.deepEqual(art, normalizeArt(JSON.parse(JSON.stringify(art))))
    for (const [id, name] of Object.entries(preset.settings)) {
      const choice = art.choices[id as keyof typeof art.choices]
      assert.deepEqual(choice, { mode: 'fixed', values: [name] })
    }
    const { prompt } = direct(art)
    assert.match(prompt, /背景干净/)
    assert.match(prompt, /本轮动作：站立/)
    assert.doesNotMatch(prompt, /发型、发长|undefined|\{\{/)
  }
  assert.deepEqual(original, snapshot)
  assert.equal(applyArtPreset(original, 'not-a-preset'), original)
})

test('invalid serialized fields do not fall through to another mode or unbounded input', () => {
  assert.deepEqual(normalizeArt(null), defaultArt())
  const art = normalizeArt({
    choices: { scene: { mode: 'range', values: ['白棚', '白棚', '外星'] }, style: { mode: 'constructor', values: [] },
      light: { mode: 'custom', values: ['x'.repeat(200)] }, angle: { mode: 'range', values: ['无效'] } },
    guards: { skin: 'no', identity: false }, notes: 'a'.repeat(1000), script: 'b'.repeat(3000), series: 'false',
  })
  assert.deepEqual(art.choices.scene.values, ['白棚'])
  assert.equal(art.choices.style.mode, 'inherit')
  assert.equal(art.choices.light.values[0].length, 160)
  assert.equal(art.guards.skin, true)
  assert.equal(art.guards.identity, false)
  assert.equal(art.series, false)
  assert.equal(art.notes.length, 800)
  assert.equal(art.script.length, 2000)
  assert.match(direct(art).warnings.join(' '), /机位范围为空/)
})

test('draws stay reproducible, independent across fields and cover the selected pool', () => {
  const art = setArtChoice(defaultArt(), 'scene', 'range', ['街角', '林地', '白棚'])
  const all = setArtChoice(art, 'expression', 'random')
  const selected = [0, 1, 2].map(i => direct(art, i).description)
  assert.deepEqual(new Set(selected), new Set(['街角', '林地', '白棚']))
  assert.deepEqual([0, 1, 2].map(i => direct(all, i).description.split(' · ')[0]), selected)
  assert.deepEqual(direct(all, 3), direct(structuredClone(all), 3))
  assert(new Set([2, 5, 13, 99].map(seed => direct(all, 0, null, seed).description)).size > 1)
  const full = setArtChoice(defaultArt(), 'scene', 'random')
  const scenes = Object.keys(ART_FIELDS.scene.options)
  assert.deepEqual(new Set(scenes.map((_, i) => direct(full, i).description)), new Set(scenes))
})

test('consistent series holds the set and lighting but varies acting, shot and expression', () => {
  let art = { ...defaultArt(), series: true, script: '向右转身\n\n缓缓抬头' }
  for (const key of ['scene', 'expression', 'lens', 'aperture', 'light', 'color', 'style'] as const) {
    art = setArtChoice(art, key, 'random')
  }
  const [a, b, c] = [0, 1, 2].map(index => direct(art, index))
  const fixed = (text: string) => text.split(' · ').filter((_, i, labels) => i !== 1 && i !== labels.length - 1)
  assert.deepEqual(fixed(a.description), fixed(b.description))
  assert.notEqual(a.description.split(' · ')[1], b.description.split(' · ')[1])
  assert.match(a.prompt, /向右转身/)
  assert.doesNotMatch(a.prompt, /缓缓抬头/)
  assert.match(b.prompt, /缓缓抬头/)
  assert.match(c.prompt, /向右转身/)
  assert.match(c.prompt, /统一布景/)
  for (const script of ART_SCRIPTS) {
    script.steps.forEach((line, i) => assert.ok(direct({ ...art, script: script.steps.join('\n') }, i).prompt.includes(line)))
  }
})

test('creative direction replaces preset instructions but keeps one card note and stable request roles', () => {
  const art = applyArtPreset(defaultArt(), 'spring')
  const cfg = { ...config, styleCardNote: '阴影偏蓝' }
  const { prompt } = directArt(art, recipe, cfg, null, 0, 6, 1)
  assert(!prompt.includes(STYLE_PRESETS.realistic.prompt))
  assert.match(prompt, /35mm/)
  assert.doesNotMatch(prompt, /85mm|真实人物照片/)
  assert.equal(prompt.match(/阴影偏蓝/g)?.length, 1)
  assert.equal(prompt.match(/画风：/g)?.length, 1)
  assert.match(prompt, /\[\[ref:portrait\]\]/)
  assert.match(referencePromptForRequest(cfg, recipe, prompt), /人像：图1.*\n.*服装：按图2.*\n.*姿势：保持图3/)
  const h3 = structuredClone(cfg)
  h3.activeProvider = 'seedance'
  h3.providers.seedance.model = 'minimax-h3-image'
  assert.match(referencePromptForRequest(h3, recipe, prompt), /<Picture 3>/)
})

test('manual variables consume only their own directive and never evaluate arbitrary input', () => {
  let art = setArtChoice(defaultArt(), 'scene', 'custom', ['长堤尽头'])
  art = { ...art, notes: '第{{轮次}}/{{总轮数}}拍：{{动作}}', script: '左转\n右转' }
  const row = direct(art, 1, '让{{人像}}站在{{ scene }}，保留[[ref:costume]]，{{手势}}。')
  assert.match(row.prompt, /让\[\[ref:portrait\]\]站在长堤尽头，保留\[\[ref:costume\]\]/)
  assert.match(row.prompt, /第2\/6拍：右转/)
  assert.equal(row.prompt.match(/长堤尽头/g)?.length, 1)
  assert.equal(row.prompt.match(/右转/g)?.length, 1)
  assert.match(row.warnings.join(' '), /未识别变量/)
  assert.match(direct(art, 0, '{{灯光}}').warnings.join(' '), /暂无内容/)
})

test('manual edits to studio output neither duplicate the style card nor restore the old lens', () => {
  const cfg = { ...config, styleCardNote: '胶片高光' }
  const original = buildStudioRecipePrompt(recipe, cfg) + '\n手工追加'
  const unchanged = directArt(defaultArt(), recipe, cfg, original, 0, 1, 1)
  assert.equal(unchanged.prompt.match(/85mm/g)?.length, 1)
  assert.equal(unchanged.prompt.match(/胶片高光/g)?.length, 1)
  const withLens = setArtChoice(defaultArt(), 'lens', 'fixed', ['50mm'])
  const shot = directArt(withLens, recipe, cfg, original, 0, 1, 1)
  assert.doesNotMatch(shot.prompt, /85mm/)
  assert.match(shot.prompt, /50mm/)
  assert.match(shot.prompt, /手工追加/)
  assert.equal(shot.prompt.match(/胶片高光/g)?.length, 1)
  const fromCard = directArt(withLens, recipe, { ...cfg, styleCardNote: '{{画风}}' }, null, 0, 1, 1)
  assert.equal(fromCard.prompt.match(/写实人像写真/g)?.length, 1)
})

test('no workflow placeholders are invented for unsupported ComfyUI ports or edit branches', () => {
  const cfg = structuredClone(config)
  cfg.activeProvider = 'comfyui'
  cfg.comfyuiParams.workflowJson = '{}'
  const art = applyArtPreset(defaultArt(), 'coast')
  const row = directArt(art, recipe, cfg, null, 0, 5, 42)
  assert.doesNotMatch(row.prompt, /\[\[ref:/)
  assert.match(row.prompt, /人像参考图/)
  const branch = { ...recipe, editBranch: { target: 'extra' as const, parentId: 'a', referenceId: 'b', restricted: false } }
  const edit = directArt(art, branch, cfg, '只修改背景', 0, 5, 42)
  assert.equal(edit.prompt, '只修改背景')
  assert.match(edit.warnings.join(' '), /编辑分支/)
})

test('conflict warnings inspect labels and the current action only; pose and faceless protections remain explicit', () => {
  const art = setArtChoice(defaultArt(), 'expression', 'fixed', ['开怀'])
  art.script = '站立\n抬手拨发'
  const withBag = { ...recipe, costume: { ...recipe.costume!, 标签: ['手提包'] } }
  const rows = [0, 1].map(index => directArt(art, withBag, config, null, index, 2, 4))
  assert.doesNotMatch(rows[0].warnings.join(' '), /手提包/)
  assert.match(rows[1].warnings.join(' '), /手提包.*抬手/)
  assert.match(rows[1].warnings.join(' '), /姿势优先/)
  const faceless = directArt(art, { ...withBag, portrait: null }, config, null, 1, 2, 4)
  assert.match(faceless.prompt, /无脸展示/)
  assert.doesNotMatch(faceless.prompt, /露齿大笑|ref:portrait/)
  assert.match(faceless.warnings.join(' '), /忽略表情/)
  assert.match(direct({ ...art, guards: { ...art.guards, pose: false } }).prompt, /动作以脚本为准/)
})

test('the collapsible panel renders every field, selected range, preset, script and manual control on the server', () => {
  const value = setArtChoice(applyArtPreset(defaultArt(), 'spring'), 'light', 'range', ['柔光箱', '阴天'])
  const html = renderToStaticMarkup(createElement(PhotoArtPanel, { value, onChange() {}, defaultOpen: true }))
  for (const key of ART_KEYS) assert(html.includes(ART_FIELDS[key].label + '模式'))
  for (const label of ['春日街拍', '系列一致', '拍摄脚本', '已选 2 项', '导演补充', '插入变量动作', '发型发色']) assert(html.includes(label))
})

test('20-round series rerolls use the shared art seed, not a pinned row seed', () => {
  let art = defaultArt()
  for (const key of ['scene', 'prop', 'lens', 'aperture', 'light', 'style', 'color'] as const) {
    art = setArtChoice(art, key, 'random')
  }
  const rows = Array.from({ length: 20 }, (_, i) =>
    directArt({ ...art, series: true }, recipe, config, null, i, 20, i ? 236 : 233, 233))
  assert.equal(new Set(rows.map(row => row.description)).size, 1)
  assert.notEqual(directArt(art, recipe, config, null, 1, 20, 236, 233).description, rows[0].description)
})

test('range cycles stay balanced without adjacent repeats, even under reverse access', () => {
  const names = Object.keys(ART_FIELDS.scene.options)
  for (const n of [2, 3, 4, 7, names.length]) {
    const art = setArtChoice(defaultArt(), 'scene', 'range', names.slice(0, n))
    for (const seed of [0, 233, 4294967295]) {
      const rounds = Array.from({ length: 100 }, (_, i) => direct(art, i, null, seed).description)
      for (let i = 99; i > 0; i--) {
        assert.notEqual(rounds[i], rounds[i - 1])
        assert.equal(direct(art, i, null, seed).description, rounds[i])
      }
      for (let i = 0; i + n <= rounds.length; i += n) {
        assert.equal(new Set(rounds.slice(i, i + n)).size, n)
      }
    }
  }
})

test('script variables resolve once, cycles and missing values remain visible for manual review', () => {
  const art = setArtChoice(defaultArt(), 'scene', 'custom', ['第{{轮次}}排'])
  const shot = direct({ ...art, script: '第{{轮次}}拍：在{{场景}}停步', notes: '{{动作}}' }, 2)
  assert.match(shot.prompt, /第3拍：在第3排停步/)
  assert.equal(shot.prompt.match(/第3排/g)?.length, 1)
  assert.doesNotMatch(shot.prompt, /\{\{/)
  const missing = direct(defaultArt(), 0, '用{{动作}}拍摄')
  assert.match(missing.prompt, /用\{\{动作\}\}拍摄/)
  assert.match(missing.warnings.join(''), /暂无内容/)
  const cycle = direct({ ...art, script: '{{动作}}', notes: '{{动作}}' })
  assert.match(cycle.warnings.join(''), /不能在这里嵌套/)
})

test('directing an existing photo replaces known studio and director clauses but preserves authored edits', () => {
  const watercolor = applyArtPreset(defaultArt(), 'garden')
  watercolor.guards.hair = watercolor.guards.pose = false
  watercolor.script = '往前走一步'
  const defaults = buildStudioRecipePrompt(recipe, config)
  const previous = direct(applyArtPreset(defaultArt(), 'editorial')).prompt
  for (const base of [previous, defaults]) {
    const shot = direct(watercolor, 0, base + '\n请保留指环。')
    assert.match(shot.prompt, /请保留指环。/)
    assert.match(shot.prompt, /画风：手绘水彩/)
    assert.equal(shot.prompt.match(/画风：/g)?.length, 1)
    assert.equal(shot.prompt.match(/• 姿势：/g)?.length, 1)
    assert.doesNotMatch(shot.prompt, /真实人物照片|是真人|发型|动作和镜头角度|85mm|高级时装杂志内页/)
  }
  const manual = direct(watercolor, 0, previous + '\n• 镜头：手写特殊要求。')
  assert.match(manual.prompt, /• 镜头：手写特殊要求。/)
  assert.match(manual.warnings.join(' '), /逐轮重建/)
})

test('placing the bag away overrides the default hand grip but not explicitly authored instructions', () => {
  const art = setArtChoice(defaultArt(), 'prop', 'fixed', ['手提包'])
  art.script = '双手高举过头'
  assert.match(direct(art).warnings.join(' '), /手提包/)
  const handled = direct({ ...art, notes: '手包放在长凳上' })
  assert.doesNotMatch(handled.warnings.join(' '), /手提包/)
  assert.doesNotMatch(handled.prompt, /单手自然拎着/)
  assert.match(handled.prompt, /手包放在长凳上/)
  const user = setArtChoice(art, 'prop', 'custom', ['手提包用另一手拎着'])
  assert.match(direct({ ...user, notes: '手包放在长凳上' }).prompt, /手提包用另一手拎着/)
})

test('inserting variables accounts for replaced selection and respects the note limit at any caret offset', () => {
  const source = '字'.repeat(799)
  for (const index of [0, 402, 799]) assert.equal(insertArtVariable(source, index, index, '动作'), undefined)
  assert.deepEqual(insertArtVariable(source, 794, 799, '动作'), { notes: source.slice(0, 794) + '{{动作}}', caret: 800 })
  assert.deepEqual(insertArtVariable('第一拍', 1, 2, '轮次'), { notes: '第{{轮次}}拍', caret: 7 })
})

test('reused inherited style does not override new camera directions or duplicate a replacement style', () => {
  const original = direct({ ...defaultArt(), notes: '保留头饰' }).prompt
  assert.match(original, /85mm/)
  const changed = direct(setArtChoice(defaultArt(), 'lens', 'fixed', ['50mm']), 0, original)
  assert.match(changed.prompt, /50mm/)
  assert.doesNotMatch(changed.prompt, /85mm/)
  for (const base of [original, changed.prompt]) {
    const watercolor = direct(applyArtPreset(defaultArt(), 'garden'), 0, base)
    assert.equal(watercolor.prompt.match(/画风：/g)?.length, 1)
    assert.match(watercolor.prompt, /画风：手绘水彩/)
    assert.match(watercolor.prompt, /保留头饰/)
  }
})

test('reused shots replace built-in beats without repeating series, action and notes or erasing handwritten beats', () => {
  const art = { ...defaultArt(), series: true, script: ART_SCRIPTS[0].steps.join('\n'), notes: '保留头饰' }
  const original = direct(art).prompt
  const changed = { ...art, script: '向后转身\n停下' }
  const first = direct(changed, 0, original)
  for (const shot of [first, direct(changed, 0, first.prompt)]) {
    for (const label of ['系列拍摄：', '本轮动作：', '导演补充：', '只呈现本轮']) {
      assert.equal(shot.prompt.split(label).length, 2, label)
    }
    assert.match(shot.prompt, /本轮动作：向后转身/)
    assert.ok(!shot.prompt.includes(ART_SCRIPTS[0].steps[0]))
  }
  const manual = direct(changed, 1, first.prompt)
  assert.match(manual.prompt, /本轮动作：向后转身/)
  assert.match(manual.warnings.join(' '), /逐轮重建/)
})

test('pasted CR, CRLF and Unicode line separators advance beats and panel count together', () => {
  const art = { ...defaultArt(), script: '走路\r跳跃\u2028蹲下\u2029站立\r\n  ' }
  assert.deepEqual([0, 1, 2, 3, 4].map(i => direct(art, i).description), ['走路', '跳跃', '蹲下', '站立', '走路'])
  assert.match(renderToStaticMarkup(createElement(PhotoArtPanel, { value: art, onChange: () => {} })), /4 拍/)
})

test('role variables keep request tokens out of descriptions and warn about missing references', () => {
  const shot = direct({ ...defaultArt(), script: '朝{{服装}}同色的灯偏转' })
  assert.equal(shot.description, '朝服装参考图同色的灯偏转')
  assert.match(shot.prompt, /朝\[\[ref:costume\]\]同色的灯偏转/)
  const missing = directArt({ ...defaultArt(), notes: '{{人像}}保持身份' }, { ...recipe, portrait: null }, config, null, 0, 1, 1)
  assert.match(missing.warnings.join(' '), /缺少人像参考图/)
})

test('reusing an earlier shoot replaces each built-in reference exactly once for all 64 guard combinations', () => {
  const next = applyArtPreset(defaultArt(), 'garden')
  const keys = Object.keys(next.guards) as Array<keyof PhotoArt['guards']>
  for (let mask = 0; mask < 64; mask++) {
    const previous = applyArtPreset(defaultArt(), 'editorial')
    keys.forEach((key,i) => { previous.guards[key] = !!(mask & 1 << i) })
    previous.script = '人物向前走'
    const prior = direct(previous).prompt + '\n• 服装：保留我手写的胸针要求。'
    const shot = direct(next, 0, prior)
    for (const role of ['portrait','costume','pose']) assert.equal(shot.prompt.split('[[ref:' + role + ']]').length, 2)
    assert.ok(shot.prompt.includes('• 服装：保留我手写的胸针要求。'))
    assert.match(shot.warnings.join(' '), /逐轮重建/)
    assert.doesNotMatch(shot.prompt, /服装灵感|为姿势灵感|动作以脚本为准|脚本只调节相容/)
  }
})

test('paste from Windows and numbered clipboard copies only replace complete generated references', () => {
  const source = direct(applyArtPreset(defaultArt(), 'editorial')).prompt
  const numbered = referencePromptForRequest(config, recipe, source)
  for (const newline of ['\r\n','\r','\u2028','\u2029']) {
    for (const prior of [source, numbered, numbered.replace(/图(\d+)/g, '<Picture $1>')]) {
      const manual = '• 人像：图1是人物原型，保留墨镜。'
      const shot = direct(applyArtPreset(defaultArt(), 'garden'), 0, prior.replaceAll('\n', newline) + newline + manual)
      assert.equal(shot.prompt.split('• 姿势：').length, 2)
      assert.equal(shot.prompt.split('• 服装：').length, 2)
      assert.equal(shot.prompt.split('• 人像：').length, 3)
      assert.ok(shot.prompt.includes(manual))
      assert.match(shot.prompt, /50mm/)
      assert.doesNotMatch(shot.prompt, /85mm|高级时装杂志内页/)
    }
  }
})

test('returning only a portrait clears missing references and old extras while retaining free text', () => {
  const full = {...recipe, extraImages:[{id:'test',name:'extra',url:'data:image/png;base64,QQ=='}]}
  const prior = directArt(applyArtPreset(defaultArt(),'editorial'),full,config,null,0,1,2).prompt
  assert.doesNotMatch(direct(defaultArt(),0,prior).prompt,/附加图仅/)
  const single = {...recipe, costume:null, pose:null, extraImages:[]}
  for (const art of [defaultArt(), applyArtPreset(defaultArt(), 'garden')]) {
    const shot = directArt(art,single,config,prior+'\n保留我的帽子。',0,1,3)
    assert.match(shot.prompt,/保留我的帽子。/)
    assert.match(shot.prompt,/沿用原有服装与配饰/)
    assert.doesNotMatch(shot.prompt,/附加图仅|ref:costume|ref:pose|• 服装：|• 姿势：/)
    assert.doesNotThrow(()=>referencePromptForRequest(config,single,shot.prompt))
  }
})

test('outfit display and portrait reuse update the heading and remove incompatible generated expressions', () => {
  const face = applyArtPreset(defaultArt(), 'spring')
  const old = direct(face).prompt
  const clothes = directArt(defaultArt(), {...recipe,portrait:null}, config, old, 0, 1, 4).prompt
  assert.match(clothes, /^只生成一张完整的人物穿搭展示图/)
  assert.match(clothes, /无脸展示：/)
  assert.doesNotMatch(clothes, /嘴角轻扬|ref:portrait|• 人像：/)
  const back = direct(face, 0, clothes).prompt
  assert.match(back, /^只生成一张完整的人像作品/)
  assert.match(back, /嘴角轻扬/)
  assert.doesNotMatch(back, /无脸展示：|无五官/)
  assert.equal(back.split('• 姿势：').length, 2)
})

test('inserting inside template markers or partially over two markers leaves no broken tokens', () => {
  const notes = '甲{{轮次}}乙{{场景}}丙'
  assert.deepEqual(insertArtVariable(notes,3,3,'动作'),{notes:'甲{{轮次}}{{动作}}乙{{场景}}丙',caret:13})
  assert.deepEqual(insertArtVariable(notes,3,10,'动作'),{notes:'甲{{动作}}丙',caret:7})
  assert.deepEqual(insertArtVariable('[[ref:pose]]',5,5,'场景'),{notes:'[[ref:pose]]{{场景}}',caret:18})
  assert.equal(insertArtVariable('甲'.repeat(794)+'{{动作}}',795,795,'场景'),undefined)
})
