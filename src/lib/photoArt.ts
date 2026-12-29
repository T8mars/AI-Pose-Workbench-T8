import { managedPurpose,purposeLines } from './extraPurpose'
import { reviewDirections, type Decision, type DirectionReview } from './directionWarnings'
import { settingPrompt } from './characterCatalog'
import { activeHair, replaceHairLayer } from './hairDesign'
import { buildStudioRecipePrompt } from '@/services/aiGenerator'
import type { ApiConfig, RecipeState } from '@/types/gallery'
import { characterAngleContract } from './characterAngles'
import { workflowIdentity } from './comfyWorkflowParameters'
import { randomGenerator } from './photoPlan'
import { insertPromptToken, projectReferenceRoles, REFERENCE_ROLES, REFERENCE_ROLE_LABELS, referenceRoleToken } from './referenceRoles'
import { STYLE_CARD_NOTE_LIMIT, STYLE_PRESETS, styleCardPrompt } from './stylePresets'

// Stable labels double as the saved option IDs; only the descriptions go to the model.
export const ART_FIELDS = {
  scene: { label: '场景', options: {
    '白棚': '无缝米白背景纸，脚部有浅淡接触影',
    '灰棚': '暖灰影棚，地面与背景平滑过渡',
    '黑棚': '哑黑天鹅绒背景，边缘保留暗部层次',
    '公寓': '浅木公寓，亚麻窗帘与白墙，背景整洁',
    '咖啡店': '临街咖啡店窗边，深色木桌与朦胧玻璃倒影',
    '画廊': '混凝土美术馆长廊，几何门洞向远处延伸',
    '老书店': '木质旧书店，纵深排列的书架，书脊文字虚化',
    '车站': '城市站台，远处列车化作流动色带',
    '春日街道': '春日街道，路旁新绿与浅粉花枝，远处店铺淡出焦外',
    '街角': '街角斑马线，橱窗反射与远景行人压低存在感',
    '天台': '高楼天台，远处城市天际线，近景简洁',
    '雨夜': '雨夜街巷，湿路面倒映灯牌色块与车尾灯',
    '竹院': '东方庭院，竹影、灰瓦与浅色粉墙形成层次',
    '花园': '花园小径，近处花枝虚化，人物轮廓干净',
    '林地': '林间空地，深绿树冠与低矮灌木层叠',
    '草甸': '风吹草甸，低矮山坡和开阔天际',
    '海岸': '潮水刚退的平沙海岸，海平线平直，沙面浅反光',
    '雪地': '积雪覆盖的山间公路，远山淡入薄雾',
    '荒漠': '沙丘与风蚀岩壁，地表留有细密波纹',
  } },
  expression: { label: '表情', options: {
    '放松': '嘴角放松，目光安静自然',
    '浅笑': '嘴角轻扬不露齿，眼神柔和',
    '开怀': '露齿大笑，眼尾自然收紧',
    '清冷': '唇线平直，眼神疏离克制',
    '坚定': '视线坚定，眉眼有力量',
    '沉思': '视线略向下，眉间微收，神情若有所思',
    '惊喜': '眉梢轻抬，嘴唇微张，流露惊喜',
    '俏皮': '单眼轻眨，嘴角扬起',
    '闭眼': '轻闭双眼，面部肌肉放松',
    '侧望': '视线落向画外，像在听远处的声音',
  } },
  prop: { label: '道具', options: {
    '手提包': '单手自然拎着手提包，提手与手指接触清楚',
    '花束': '怀抱一小束鲜花，花朵低于下巴',
    '雨伞': '握住透明雨伞的伞柄，伞沿高于额头',
    '咖啡': '一手握外带咖啡杯，杯身干净',
    '书本': '手持翻开的书，书页自然下垂',
    '耳机': '头戴简洁耳机，耳罩与耳廓贴合',
    '座椅': '身旁放一把木椅，椅脚与地面接触自然',
  } },
  lens: { label: '镜头', options: {
    '24mm': '24mm 广角，强调空间透视，人物远离画面边缘',
    '35mm': '35mm 环境人像，保留现场感与纵深',
    '50mm': '50mm 标准定焦，自然透视',
    '85mm': '85mm 中长焦人像，面部比例自然',
    '105mm': '105mm 长焦，突出精细质感',
    '135mm': '135mm 长焦，压缩背景空间',
  } },
  aperture: { label: '光圈', options: {
    'f/1.4': 'f/1.4 极浅景深，主体焦点清晰，背景大光斑',
    'f/2.0': 'f/2.0 浅景深，人物与环境柔和分离',
    'f/2.8': 'f/2.8，主体清晰，背景自然虚化',
    'f/4': 'f/4 中等景深，人物与服饰层次清楚',
    'f/5.6': 'f/5.6，保留环境细节与空间感',
    'f/8': 'f/8 深景深，近景和远景轮廓分明',
    'f/11': 'f/11 大景深，前后层次都清晰',
  } },
  angle: { label: '机位', options: {
    '平视': '相机与人物视线等高，平视拍摄',
    '腰平': '腰部高度平拍，竖线笔直',
    '仰拍': '低机位轻微仰拍，强调腿部线条',
    '俯拍': '略高于头顶向下俯拍，画面轻盈',
    '顶拍': '正上方垂直向下拍摄，突出肢体轮廓',
    '侧面': '从人物正侧方拍摄，凸显侧面轮廓',
    '斜侧': '人物前侧四十五度拍摄，五官富有层次',
    '后侧': '从人物后侧三分之二角度取景，保留侧脸',
  } },
  framing: { label: '景别', options: {
    '大特写': '脸部大特写，重点呈现眉眼与细节',
    '近景': '头肩近景，头顶适度留白',
    '半身': '半身像，画面下沿在腰部附近',
    '七分身': '七分身，画面下沿略高于膝盖',
    '全身': '从头顶到鞋底完整入画，四肢不出框',
    '远景': '环境远景，人物以完整小比例融入空间',
  } },
  composition: { label: '构图', options: {
    '居中': '居中对称构图，背景线条保持平衡',
    '三分': '三分法构图，视线朝向留出空间',
    '留白': '人物偏置一侧，大面积干净留白',
    '对角线': '沿画面对角线组织人物与环境线条',
    '框景': '利用门窗或前景作框中框，边缘不遮挡人物',
    '引导线': '环境透视线引向主体，地平线不穿过头部',
    '前景': '在画面边缘加入虚化前景，营造空间层次',
  } },
  light: { label: '灯光', options: {
    '窗光': '侧窗漫射光，暗面用白墙柔和反射补光',
    '阴天': '阴天散射光，肤色通透，阴影边界柔软',
    '金色逆光': '日落金色逆光勾勒发丝，正面柔和补光',
    '树影': '日光穿过枝叶，斑驳光影绕开面部',
    '柔光箱': '前侧大面积柔光箱，柔和过渡到暗部',
    '蝴蝶光': '正上方蝴蝶光，鼻下短影，下方反光板提亮',
    '伦勃朗': '侧上方伦勃朗光，暗面脸颊留下小块三角形亮区',
    '硬闪': '近轴直闪，清晰投影，保留现场环境光',
    '轮廓光': '侧逆光勾勒轮廓，弱主光照亮面部',
    '霓虹': '青红霓虹双色侧光，控制皮肤上的彩色溢光',
    '钨丝灯': '室内钨丝灯形成局部暖光，暗部少量冷光提亮',
  } },
  style: { label: '画风', options: {
    '真实写真': '写实人像摄影，保留肌肤自然纹理与面料细节',
    '时装大片': '高级时装杂志内页，强调服装剪裁与造型轮廓',
    '日系胶片': '日系胶片摄影，细微颗粒与柔和高光晕染',
    '纪实抓拍': '纪实摄影，在自然动作瞬间按下快门，避免摆拍感',
    '电影剧照': '电影剧照，光影有层次，环境有叙事感',
    '复古画报': '复古印刷画报，柔焦和轻微印刷颗粒',
    '水彩': '手绘水彩，保留水痕、透明叠色和纸张纤维',
    '赛璐璐': '日系赛璐璐插画，简洁线稿与分层明暗色块',
    '三维渲染': '精细三维角色渲染，真实织物材质，柔和全局光照',
  } },
  color: { label: '色彩', options: {
    '原色': '中性白平衡，准确还原肤色与衣料本色',
    '奶油': '奶油暖白，柔和低反差，高光不溢出',
    '莫兰迪': '低饱和灰调，邻近色平衡，阴影留有层次',
    '青橙': '暗部青蓝，亮部琥珀橙，肤色自然',
    '松石绿': '松石绿暗部，明亮而克制的高光',
    '蜜桃粉': '淡蜜桃色高光，偏粉的柔和中间调',
    '复古棕': '琥珀棕色调，黑位轻抬',
    '冷蓝': '低饱和冷蓝，细腻银灰色高光',
    '黑白': '纯黑白影调，丰富中灰，以明度区分材质',
  } },
}

export type ArtKey = keyof typeof ART_FIELDS
export const ART_KEYS = Object.keys(ART_FIELDS) as ArtKey[]
export const ART_GUARDS = {
  identity: '脸型五官', hair: '发型发色', skin: '肤色质感', outfit: '服装细节', pose: '姿势优先', hands: '手部接触',
}
export type ArtGuard = keyof typeof ART_GUARDS
export const ART_MODES = { inherit: '跟随', fixed: '固定', random: '随机', range: '范围', custom: '手写' }
export type ArtMode = keyof typeof ART_MODES
type ArtChoice = { mode: ArtMode; values: string[] }
export type PhotoArt = {
  grid?: boolean
  choices: Record<ArtKey, ArtChoice>
  guards: Record<ArtGuard, boolean>
  series: boolean
  script: string
  notes: string
}

export function defaultArt(): PhotoArt {
  return {
    choices: Object.fromEntries(ART_KEYS.map(key => [key, choice(key, 'inherit', [])])) as PhotoArt['choices'],
    guards: { identity: true, hair: true, skin: true, outfit: true, pose: true, hands: true },
    series: false, script: '', notes: '',
  }
}

const text = (raw: unknown, limit: number) => typeof raw === 'string' ? raw.slice(0, limit) : ''
function choice(key: ArtKey, mode: ArtMode, values: string[]): ArtChoice {
  if (mode === 'custom') return { mode, values: [text(values[0], 160)] }
  if (mode === 'fixed' || mode === 'range') {
    const options = Object.keys(ART_FIELDS[key].options)
    const valid = options.filter(name => values.includes(name))
    return { mode, values: mode === 'fixed' ? [valid[0] ?? options[0]] : valid }
  }
  return { mode: mode === 'random' ? mode : 'inherit', values: [] }
}

export function normalizeArt(raw: unknown): PhotoArt {
  const art = defaultArt()
  if (!raw || typeof raw !== 'object') return art
  const saved = raw as Partial<PhotoArt>
  for (const key of ART_KEYS) {
    const pick = saved.choices?.[key]
    if (pick && typeof pick.mode === 'string' && Object.hasOwn(ART_MODES, pick.mode) && Array.isArray(pick.values)) {
      if (pick.mode === 'fixed' && !pick.values.some(name => typeof name === 'string' && Object.hasOwn(ART_FIELDS[key].options, name))) continue
      art.choices[key] = choice(key, pick.mode, pick.values)
    }
  }
  for (const key of Object.keys(ART_GUARDS) as ArtGuard[]) {
    if (typeof saved.guards?.[key] === 'boolean') art.guards[key] = saved.guards[key]
  }
  if(saved.grid===true){
    art.grid=true
    for(const k of trialAxes){
      const input=saved.choices?.[k]?.values,values=art.choices[k].values
      if(Array.isArray(input)&&values.length===2&&input.length===2&&input[0]===values[1])values.reverse()
    }
  }
  art.series = saved.series === true
  art.script = text(saved.script, 2000)
  art.notes = text(saved.notes, 800)
  return art
}

export function setArtChoice(art: PhotoArt, key: ArtKey, mode: ArtMode, values: string[] = []): PhotoArt {
  return { ...art, choices: { ...art.choices, [key]: choice(key, mode, values) } }
}

export const ART_SCRIPTS = [
  { label: '回眸三拍', steps: ['侧身站定，重心在前脚，视线落向远处', '后肩轻轻向镜头转动，头部跟随', '回眸看向镜头，肩膀自然放松'] },
  { label: '街角漫步', steps: ['面朝街道，单脚向前迈出', '向前走，手臂自然摆动', '脚步放慢，侧身看向橱窗', '停步回头，身体保持行走方向'] },
  { label: '风吹发梢', steps: ['迎风站立，碎发轻扬', '抬手将鬓发拢到耳后', '缓慢落手，微微侧过头', '抬起下巴望向远处'] },
  { label: '时装转身', steps: ['正面站姿，肩线平展，手臂自然垂下', '重心移向左腿，向右侧转四十五度', '转至侧面，显出衣服侧线', '转身展示服装背部', '回转半身，肩后回望'] },
  { label: '双手舒展', steps: ['双手轻搭腰侧', '双臂向两侧舒展', '双手高举过头，身体向上伸展', '放下双臂，回到放松站姿'] },
]

export function artSteps(script: string) {
  // Plain text pasted from office documents can contain CR-only or Unicode separators.
  return script.split(/[\r\n\u2028\u2029]+/).map(line => line.trim()).filter(Boolean)
}

const SERIES_LIGHT_OVERRIDE = '系列拍摄：统一布景、画风、调色和道具，保持空间关系稳定，光线以本镜为准。'
const SERIES_LINE = '系列拍摄：统一布景、光向、画风、调色和道具，保持空间关系稳定。'
const MOMENT_LINE = '只呈现本轮的一个瞬间，动作间的重心转移要自然连贯，不做分格或拼图。'
const scriptedLines = ART_SCRIPTS.flatMap(item => item.steps.map(step => '• 本轮动作：' + step))

type Preset = { id: string; label: string; settings: { [K in ArtKey]?: keyof typeof ART_FIELDS[K]['options'] } }
export const ART_PRESETS: Preset[] = [
  { id: 'spring', label: '春日街拍', settings: { scene: '春日街道', expression: '浅笑', lens: '35mm', aperture: 'f/2.8', angle: '平视', framing: '全身', composition: '三分', light: '树影', style: '日系胶片', color: '奶油' } },
  { id: 'window', label: '窗边日常', settings: { scene: '公寓', expression: '浅笑', lens: '50mm', aperture: 'f/2.0', angle: '平视', framing: '半身', composition: '三分', light: '窗光', style: '日系胶片', color: '奶油' } },
  { id: 'editorial', label: '杂志封面', settings: { scene: '灰棚', expression: '清冷', lens: '85mm', aperture: 'f/5.6', angle: '腰平', framing: '全身', composition: '留白', light: '柔光箱', style: '时装大片', color: '原色' } },
  { id: 'street', label: '城市街拍', settings: { scene: '街角', expression: '侧望', lens: '35mm', aperture: 'f/4', angle: '腰平', framing: '全身', composition: '引导线', light: '阴天', style: '纪实抓拍', color: '莫兰迪' } },
  { id: 'coast', label: '落日海岸', settings: { scene: '海岸', expression: '浅笑', lens: '50mm', aperture: 'f/2.8', angle: '平视', framing: '七分身', composition: '三分', light: '金色逆光', style: '电影剧照', color: '青橙' } },
  { id: 'noir', label: '黑白肖像', settings: { scene: '黑棚', expression: '沉思', lens: '85mm', aperture: 'f/2.8', angle: '斜侧', framing: '近景', composition: '居中', light: '伦勃朗', style: '真实写真', color: '黑白' } },
  { id: 'neon', label: '霓虹雨夜', settings: { scene: '雨夜', expression: '坚定', lens: '35mm', aperture: 'f/1.4', angle: '仰拍', framing: '半身', composition: '对角线', light: '霓虹', style: '电影剧照', color: '青橙' } },
  { id: 'garden', label: '庭院水彩', settings: { scene: '竹院', expression: '放松', lens: '50mm', aperture: 'f/4', angle: '侧面', framing: '全身', composition: '框景', light: '树影', style: '水彩', color: '松石绿' } },
]

/** Presets change the shoot, not the user's script, notes, privacy settings or reference selections. */
export function applyArtPreset(art: PhotoArt, id: string): PhotoArt {
  const preset = ART_PRESETS.find(item => item.id === id)
  if (!preset) return art
  const choices = { ...art.choices }
  for (const key of ART_KEYS) {
    const value = preset.settings[key]
    if (value) choices[key] = choice(key, 'fixed', [value])
  }
  return { ...art, choices }
}

export const trialAxes=['framing','light'] as const
export function trialArt(art:PhotoArt) {
  const result={...art,grid:true,choices:{...art.choices}}
  for(const key of trialAxes){
    const pick=art.choices[key]
    const values=pick.mode==='range'&&pick.values.length===2?pick.values:
      key==='framing'?['全身','半身']:['窗光','硬闪']
    result.choices[key]={mode:'range',values:[...values]}
  }
  return result
}
export function trialIssue(art:PhotoArt){
  if(!art.grid)return
  if(art.series)return '系列一致会固定灯光。请先关闭系列一致，或退出四格试拍。'
  for(const key of trialAxes){
    const {mode,values}=art.choices[key]
    if(mode!=='range'||values.length!==2||values[0]===values[1]||
       !values.every(v=>Object.hasOwn(ART_FIELDS[key].options,v))){
      return '四格试拍需要两个不同的景别和两种不同的灯光。'
    }
  }
  if(artSteps(art.script).length>1)return '四格试拍只比较景别与灯光，请将动作脚本减少到一拍。'
}
export function trialPair(art:PhotoArt,i:number){
  return [art.choices.framing.values[Math.floor(i/2)%2],art.choices.light.values[i%2]]
}

export function carryTrial(base:PhotoArt,trial:PhotoArt,index:number){
  if(!trial.grid||trialIssue(trial)||!Number.isInteger(index)||index<0||index>=4)throw Error('请重新预览四格试拍。')
  const [frame,light]=trialPair(trial,index)
  return setArtChoice(setArtChoice(base,'framing','fixed',[frame]),'light','fixed',[light])
}

const seriesKeys = new Set<ArtKey>(['scene', 'lens', 'aperture', 'light', 'style', 'color', 'prop'])

// Shuffle independently by field, so editing the light cannot change the pose or the scene.
// A full pass covers every allowed value before the next pass starts.
function shuffle(key: ArtKey, pool: string[], seed: number, cycle: number) {
  const deck = pool.slice()
  const rng = randomGenerator(Math.imul(seed, 0x9e3779b1) ^ Math.imul(1 + ART_KEYS.indexOf(key), 0x7feb352d) ^
    Math.imul(cycle, 0x85ebca6b))
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

function draw(key: ArtKey, pool: string[], seed: number, index: number) {
  if (pool.length === 1) return pool[0]
  // Two choices must alternate. For larger decks only swap the first two,
  // keeping the previous deck's last item stable even for out-of-order previews.
  const cycle = pool.length === 2 ? 0 : Math.floor(index / pool.length)
  const deck = shuffle(key, pool, seed, cycle)
  const offset = index % pool.length
  if (cycle && offset < 2 && deck[0] === shuffle(key, pool, seed, cycle - 1).at(-1)) return deck[1 - offset]
  return deck[offset]
}

export function resolveChoices(art: PhotoArt, seed: number, groupSeed: number, index: number, warnings: string[]) {
  const labels: Partial<Record<ArtKey, string>> = {}
  const values: Partial<Record<ArtKey, string>> = {}
  for (const key of ART_KEYS) {
    const { mode, values: selected } = art.choices[key]
    if (mode === 'inherit') continue
    const options: Record<string, string> = ART_FIELDS[key].options
    const pool = mode === 'random' ? Object.keys(options) : selected
    if (!pool.length || !pool[0].trim()) {
      warnings.push(ART_FIELDS[key].label + (mode === 'range' ? '范围为空，请至少选一项。' : '手写内容为空，本轮跟随原设置。'))
      continue
    }
    const grid = art.grid && !trialIssue(art)
    const share = grid || art.series && seriesKeys.has(key)
    const label = grid && (key==='framing'||key==='light')
      ? trialPair(art,index)[key==='framing'?0:1]
      : draw(key, pool, share ? groupSeed : seed, share ? 0 : index).trim()
    labels[key] = label
    values[key] = mode === 'custom' ? label : options[label]
  }
  return { labels, values }
}

function workflowImages(recipe: RecipeState, config: ApiConfig) {
  if (config.activeProvider !== 'comfyui' || !recipe.workflowImages ||
    recipe.workflowImagesIdentity !== workflowIdentity(config.comfyuiParams.workflowJson)) return []
  const reserved = characterAngleContract(config.comfyuiParams).reserved
  return Object.entries(recipe.workflowImages).filter(([id]) => !reserved.includes(id)).map(([, image]) => image)
}

type Values = Partial<Record<ArtKey, string>>
function conflicts(recipe: RecipeState, labels: Values, action: string, manual: string, warnings: string[], bagSetDown: boolean) {
  const outfit = recipe.costume
  const clothes = [outfit?.服装名称, outfit?.分类, outfit?.关键词, outfit?.标签?.join(' '), outfit?.检索, labels.prop, manual].join(' ')
  const movement = [recipe.pose?.姿势名称, recipe.pose?.分类, recipe.pose?.检索, action, manual].join(' ')
  const bag = /手提包|手袋|手拿包|拎包|提包|提袋|迷你包|托特包|(?:^|[・\s])包(?:$|[・\s])|\bbag\b|handbag|clutch|tote/i.test(clothes)
  const raised = /[抬举][起高]?[双左右]?[手臂]|[手臂].{0,5}(?:上举|高举|抬起|举高|举起|过头|抱头|上扬)|伸懒腰|抱头|hands? up|arms? raised/i.test(movement)
  if (bag && raised && !bagSetDown) warnings.push('手提包与抬手动作可能抢占同一只手。建议改为单手提包，或将包放在身侧。')
  if (/双手|双臂|抱头|交叉抱胸/.test(movement) && /花束|咖啡|书本|雨伞/.test(labels.prop || '')) {
    warnings.push('双手动作与手持道具可能冲突，建议腾出一只手或取消道具。')
  }
  if (['大特写', '近景', '半身'].includes(labels.framing || '') &&
      /全身|迈步|起跳|踢腿|跳跃|伸腿|鞋底|抬腿|抬脚|劈叉|跨步|单脚/.test(movement)) {
    warnings.push('当前景别可能截掉腿脚动作，建议改为全身或远景。')
  }
  if (labels.lens === '24mm' && ['大特写', '近景'].includes(labels.framing || '')) {
    warnings.push('广角近拍容易夸张面部比例，建议后退取景或改用 50mm 以上镜头。')
  }
  if (labels.expression && /背面|背对|展示服装背部/.test(movement)) warnings.push('背面动作可能看不到表情，可改为侧身或回眸。')
  if (labels.color === '黑白' && labels.light === '霓虹') warnings.push('黑白影调会削弱霓虹双色效果，可改用青橙色调。')
  if (labels.scene === '雨夜' && ['阴天', '树影', '金色逆光'].includes(labels.light || '')) {
    warnings.push('雨夜场景与日间光线不一致，建议改用霓虹或轮廓光。')
  }
}

const referenceHints = {
  sheet: '角色设定图中的多个视角均为同一人物，不是多人合照。',
  workflow: '工作流附图按各自用途补充画面。',
  extras: '附加图仅补充环境、配饰或光影，不改变主体身份。',
  faceless: '无脸展示：成年展示人物脸部为无五官的自然肤色表面，不添加眼睛、鼻子、嘴巴或人物身份。',
  hands: '可见手指结构自然，手与道具接触准确，避免穿模和多余肢体。',
}
function roleLine(role: typeof REFERENCE_ROLES[number], ref: string, guards: PhotoArt['guards'],
  hasCostume: boolean, camera: boolean, action: boolean) {
  const { identity, hair, skin, outfit, pose } = guards
  if (role === 'portrait') {
    const traits = [identity && '脸型、五官比例及个人辨识特征', hair && '发型、发长和发色', skin && '自然肤色与肌肤质感'].filter(Boolean)
    return '人像：' + ref + '是人物原型' + (traits.length ? '，保持' + traits.join('、') + '一致' : '') +
      (!hasCostume && outfit ? '，沿用原有服装与配饰' : '') + '。'
  } else if (role === 'costume') {
    return '服装：' + (outfit ? '按' + ref + '还原整套穿搭的剪裁、面料、颜色和配饰' : '从' + ref + '提取穿搭灵感') + '，不沿用服装模特的面孔。'
  } else {
    const framing = camera ? '，取景以摄影指令为准' : '，沿用镜头视角'
    const direction = pose ? '保持' + ref + '中的重心和四肢动作' + (action ? '，脚本只调节相容的动作细节' : '') :
      '以' + ref + '为姿势灵感' + (action ? '，动作以脚本为准' : '')
    return '姿势：' + direction + framing + '，不复制姿势图中的脸、衣物、模型材质或骨架线条。'
  }
}

// For a previous shoot we don't know the switches, the available slots or the
// numbering. Only recognize complete lines our own formatter can actually emit.
function builtInReferences() {
  const lines = new Set(Object.values(referenceHints))
  const flags = [false, true]
  const guards = defaultArt().guards
  for (const role of REFERENCE_ROLES) {
    for (const ref of [referenceRoleToken(role), REFERENCE_ROLE_LABELS[role] + '参考图', '#']) {
      if (role === 'portrait') {
        for (const identity of flags) for (const hair of flags) for (const skin of flags) {
          for (const outfit of flags) lines.add(roleLine(role, ref, { ...guards, identity, hair, skin, outfit }, false, false, false))
        }
      } else if (role === 'costume') {
        for (const outfit of flags) lines.add(roleLine(role, ref, { ...guards, outfit }, true, false, false))
      } else {
        for (const pose of flags) for (const camera of flags) for (const action of flags) {
          lines.add(roleLine(role, ref, { ...guards, pose }, true, camera, action))
        }
      }
    }
  }
  return lines
}
const referenceTemplates = builtInReferences()

function supplementalReferences(recipe: RecipeState, config: ApiConfig, workflow: ReturnType<typeof workflowImages>) {
  const lines: string[] = []
  if (workflow.some(image => image.role === 'character_sheet')) lines.push(referenceHints.sheet)
  if (workflow.some(image => image.role !== 'character_sheet')) lines.push(referenceHints.workflow)
  if (recipe.extraImages?.some(e=>!e.purpose) && config.activeProvider !== 'pixai') lines.push(referenceHints.extras)
  return lines
}

function referenceLines(art: PhotoArt, recipe: RecipeState, config: ApiConfig, values: Values,
  action: string, faceless: boolean, workflow: ReturnType<typeof workflowImages>) {
  const bindings = projectReferenceRoles(config, recipe)
  const lines: string[] = []
  const camera = Boolean(values.angle || values.framing || values.composition)
  for (const role of REFERENCE_ROLES) {
    if (!recipe[role]) continue
    const ref = bindings[role]?.index ? referenceRoleToken(role) : REFERENCE_ROLE_LABELS[role] + '参考图'
    lines.push(roleLine(role, ref, art.guards, !!recipe.costume, camera, !!action))
  }
  lines.push(...supplementalReferences(recipe, config, workflow))
  if (faceless) lines.push(referenceHints.faceless)
  if (art.guards.hands) lines.push(referenceHints.hands)
  return lines
}

const variables = new Map<string, ArtKey>([['色调', 'color'], ['光圈景深', 'aperture'], ['布光', 'light']])
for (const key of ART_KEYS) {
  variables.set(key, key)
  variables.set(ART_FIELDS[key].label, key)
}

export function insertArtVariable(notes: string, start: number, end: number, name: string) {
  const next = insertPromptToken(notes, '{{' + name + '}}', start, end)
  return next.text.length <= 800 ? { notes: next.text, caret: next.caret } : undefined
}

// A director shot sent back to the studio is a plain editable prompt. Replace only
// verbatim built-in clauses, never a user-written line with a similar heading.
const inheritedStyles = new Map(Object.values(STYLE_PRESETS).filter(style => style.prompt)
  .flatMap(style => {
    const short = '画风：' + style.label.split('（')[0]
    return [['画风：' + style.prompt.replace(/。$/, ''), short], [short, short]] as const
  }))

const portraitTitle = '只生成一张完整的人像作品，画面无文字和水印。'
const outfitTitle = '只生成一张完整的人物穿搭展示图，画面无文字和水印。'
function generatedReference(line: string) {
  return managedPurpose(line)||line.startsWith('• ') && referenceTemplates.has(line.slice(2).replace(/图[1-9]\d*|<Picture [1-9]\d*>/, '#'))
}
function previousDirections(source: string, values: Values, generated: Set<string>, overrideCamera: boolean, faceless: boolean) {
  return source.split('\n').flatMap(line => {
    if (generated.has(line) || generatedReference(line)) return []
    if (!line.startsWith('• ') || !line.endsWith('。')) return [line]
    const parts = line.slice(2, -1).split('；')
    const retained = parts.filter(part => !(values.style && inheritedStyles.has(part)) && !ART_KEYS.some(key => {
      const field = ART_FIELDS[key]
      return (values[key] || faceless && key === 'expression') && part.startsWith(field.label + '：') &&
        Object.values(field.options).includes(part.slice(field.label.length + 1))
    })).map(part => overrideCamera ? inheritedStyles.get(part) ?? part : part)
    return retained.length ? ['• ' + retained.join('；') + '。'] : []
  }).join('\n')
}


export function directArt(art: PhotoArt, recipe: RecipeState, config: ApiConfig, customPrompt: string | null,
  index: number, total: number, seed: number, groupSeed = seed, choice?:Decision, position?:{index:number;total:number;ownLight?:boolean}): {
    prompt:string; description:string; warnings:string[]; review?:DirectionReview; manualHair?:boolean
  } {
  const warnings: string[] = []
  const { labels, values } = resolveChoices(art, seed, groupSeed, index, warnings)
  const steps = artSteps(art.script)
  let action = steps.length ? steps[index % steps.length] : ''
  const workflow = workflowImages(recipe, config)
  const faceless = !recipe.portrait && Boolean(recipe.costume && recipe.pose) && !workflow.some(image => image.role === 'character_sheet')
  let note = typeof config.styleCardNote === 'string' && config.styleCardNote.length <= STYLE_CARD_NOTE_LIMIT ? config.styleCardNote.trim() : ''
  const check=recipe.editBranch?undefined:reviewDirections([customPrompt??'',art.notes,note,action],labels.framing,labels.angle,activeHair(recipe,config),choice)
  const review=check?.review
  const manualHair=!!check&&(check.omit.has('length')||check.omit.has('color'))
  if(check){
    warnings.push(...check.warnings)
    for(const key of ['framing','angle'] as const)if(check.omit.has(key)){
      delete values[key];delete labels[key]
    }
    const [written,notes,card,step]=check.resolved
    if(written!==(customPrompt??''))customPrompt=written||null
    if(notes!==art.notes)art={...art,notes}
    if(note!==card){config={...config,styleCardNote:card};note=card}
    action=step
  }
  const manual = [customPrompt, art.notes, note].join('\n')
  const trialWarning=trialIssue(art)
  if(trialWarning)warnings.push(trialWarning)
  const preset = Object.hasOwn(STYLE_PRESETS, config.stylePreset) ? config.stylePreset : 'realistic'
  const inherited = STYLE_PRESETS[preset]
  const hasRefs = recipe.portrait || recipe.costume || recipe.pose || recipe.extraImages?.length || workflow.length
  const textOnly = config.activeProvider === 'comfyui' && config.comfyuiParams.inputMode === 't2i'
  const heading = faceless ? outfitTitle : portraitTitle
  const pasted = customPrompt?.replace(/\r\n?|[\u2028\u2029]/g, '\n')
  const oldTitle = pasted?.split('\n', 1)[0] ?? ''
  const previous = oldTitle === portraitTitle || oldTitle === outfitTitle ? pasted : undefined
  // With no creative overrides, still repair a returned shot if its reference slots changed.
  const priorRefs = previous?.split('\n').filter(generatedReference)
  const extras = priorRefs && !textOnly ? supplementalReferences(recipe, config, workflow) : []
  const changedSlots = priorRefs && (heading !== oldTitle || REFERENCE_ROLES.some(role =>
    Boolean(!textOnly && recipe[role]) !== priorRefs.some(line => line.startsWith('• ' + REFERENCE_ROLE_LABELS[role] + '：'))) ||
    [referenceHints.sheet, referenceHints.workflow, referenceHints.extras].some(line =>
      extras.includes(line) !== priorRefs.includes('• ' + line)))
  const active = changedSlots || ART_KEYS.some(key => values[key]) || action || art.notes.trim() || art.series ||
    Object.values(art.guards).includes(false) || manual.includes('{{')
  const bagSetDown = /(?:手提包|手包|提包|包包|手袋|托特包|迷你包|\{\{道具\}\})\s*(?:放在|放下|放到|搁在|置于)|放下(?:手提包|手包|包包|手袋)/.test(manual + '\n' + action)
  if (bagSetDown && labels.prop === '手提包' && art.choices.prop.mode !== 'custom') values.prop = '手提包'

  // Preserve the studio's existing output exactly when no direction has been added.
  if (!active || recipe.editBranch) {
    conflicts(recipe, labels, action, manual, warnings, bagSetDown)
    const base = customPrompt ?? (!hasRefs || textOnly || recipe.editBranch ? '' : buildStudioRecipePrompt(recipe, { ...config, stylePreset: preset }, workflow))
    if (active && recipe.editBranch) warnings.push('当前为编辑分支，沿用原有编辑指令，不叠加写真导演。')
    const prompt = note && base.includes(note) ? base :
      styleCardPrompt(base, preset, config.styleCardNote, customPrompt !== null && !base.includes(inherited.prompt))
    return { ...(review?{review,manualHair}:{}),prompt:replaceHairLayer(prompt,recipe,config,check?.omit), description: '沿用工作台', warnings }
  }

  if (faceless && values.expression) {
    warnings.push('无脸展示无法呈现表情，已忽略表情设置。')
    delete values.expression
    delete labels.expression
  }
  if (action && recipe.pose && art.guards.pose) warnings.push('姿势优先已开启，脚本只补充与参考动作相容的细节。若要按脚本改动作，请关闭姿势优先。')
  if (art.series && total > 1 && recipe.portrait && !art.guards.identity) warnings.push('系列模式未约束五官。要保持同一人物，请固定人像并勾选脸型五官。')

  let authored = customPrompt
  let autoStudio = false
  if (authored?.startsWith('请根据') && hasRefs && !textOnly) {
    const original = buildStudioRecipePrompt(recipe, { ...config, stylePreset: preset }, workflow)
    if (authored.startsWith(original)) {
      authored = heading + authored.slice(original.length)
      autoStudio = true
    } else if (authored.includes('• 姿势：按照') || authored.includes('• 人物：')) {
      warnings.push('原提示词仍含旧配方的要求，可能与本轮冲突。请核对手写词，或勾选「逐轮重建提示词」。')
    }
  }
  const overrideCamera = Boolean(values.lens || values.light || values.scene || values.color || values.framing || values.aperture)
  if (!autoStudio && previous && authored) {
    const oldLines = new Set(['• ' + SERIES_LINE, '• ' + SERIES_LIGHT_OVERRIDE, '• ' + MOMENT_LINE])
    if (action) for (const line of scriptedLines) oldLines.add(line)
    authored = previousDirections(heading + previous.slice(oldTitle.length), values, oldLines, overrideCamera, faceless)
    if (ART_KEYS.some(key => values[key] && authored?.includes(ART_FIELDS[key].label + '：')) ||
        /^• (?:人像|服装|姿势|无脸展示)：/m.test(authored) || action && authored.split('\n').some(line => line.startsWith('• 本轮动作：') && line !== '• 本轮动作：' + action)) {
      warnings.push('保留了原配方中无法自动替换的文字，请核对旧要求或勾选「逐轮重建提示词」。')
    }
  }
  if (authored && inherited.prompt && !autoStudio && (values.style || values.lens || values.light)) {
    for (const prefix of ['• 风格：', '• 风格卡：']) {
      if (authored.includes(prefix + inherited.prompt)) {
        authored = authored.replace(prefix + inherited.prompt, '')
        autoStudio = true
      }
    }
  }
  const styleVariable = /\{\{\s*(画风|style)\s*\}\}/.test(manual + '\n' + action)
  if (!values.style && inherited.prompt && (autoStudio || customPrompt === null || styleVariable ||
      config.styleCardNote !== undefined && !authored?.includes('画风：'))) {
    values.style = overrideCamera ? inherited.label.split('（')[0] : inherited.prompt
  }
  const used = new Set<string>()
  const expand = (source: string, layer: 'field' | 'script' | 'text' = 'text') => source.replace(/\{\{\s*([^{}\n]+?)\s*\}\}/g, (token, key: string) => {
    if (key === '轮次' || key === 'index') return String((position?.index??index) + 1)
    if (key === '总轮数' || key === 'total') return String(position?.total??total)
    const role = REFERENCE_ROLES.find(role => key === role || key === REFERENCE_ROLE_LABELS[role])
    if (role) {
      if (!recipe[role]) warnings.push('变量 ' + token + ' 缺少' + REFERENCE_ROLE_LABELS[role] + '参考图，请补齐或删除变量。')
      return referenceRoleToken(role)
    }
    const field = variables.get(key)
    const step = key === '动作' || key === 'action'
    if (!field && !step) {
      warnings.push('未识别变量 ' + token + '，请核对变量名。')
      return token
    }
    if (layer === 'field' || layer === 'script' && step) {
      warnings.push('变量 ' + token + ' 不能在这里嵌套，请移至「导演补充」。')
      return token
    }
    const content = field ? values[field] : action
    if (!content) {
      warnings.push('变量 ' + token + ' 暂无内容，已保留原文。请设置对应参数或删除变量后再提交。')
      return token
    }
    used.add(field ?? 'action')
    return content
  })

  for (const key of ART_KEYS) {
    if (values[key] && art.choices[key].mode === 'custom') {
      values[key] = labels[key] = expand(values[key], 'field')
    }
  }
  action = expand(action, 'script')
  conflicts(recipe, labels, action, [authored, art.notes, note].join(' '), warnings, bagSetDown)
  const sheet = !!recipe.portrait?.settingCard
  const base = sheet
    ? (authored===null ? settingPrompt(recipe,'') : expand(authored))
    : authored === null ? heading : expand(authored)
  const notes = expand(art.notes.trim())
  const card = expand(note)
  const lines = textOnly||sheet ? [] : referenceLines(art, recipe, config, values, action, faceless, workflow)
  if(!textOnly&&!sheet&&!base.split('\n').some(managedPurpose))
    for(const line of purposeLines(recipe,config))if(line)lines.push(line.slice(2))
  const instructions = ART_KEYS.filter(key => values[key] && !used.has(key) && !base.includes(values[key]!))
    .map(key => ART_FIELDS[key].label + '：' + values[key])
  if (instructions.length) lines.push(instructions.join('；').replace(/。；/g, '；').replace(/。?$/, '。'))
  const alreadyHas = (line: string) => ('\n' + base + '\n').includes('\n• ' + line + '\n')
  if (art.series && total > 1) lines.push(position?.ownLight ? SERIES_LIGHT_OVERRIDE : SERIES_LINE)
  if (action && !used.has('action') && !alreadyHas('本轮动作：' + action)) lines.push('本轮动作：' + action)
  if (steps.length > 1 && total > 1) lines.push(MOMENT_LINE)
  if (notes && !alreadyHas('导演补充：' + notes)) lines.push('导演补充：' + notes)
  if (card && !base.includes(card) && !notes.includes(card) && !instructions.some(line => line.includes(card))) lines.push('风格卡：' + card)
  const summary = [...ART_KEYS.map(key => labels[key]), action].filter(Boolean).join(' · ') || (art.series ? '系列一致' : '导演补充')
  const description = REFERENCE_ROLES.reduce((s, role) => s.replaceAll(referenceRoleToken(role), REFERENCE_ROLE_LABELS[role] + '参考图'), summary)
  const prompt=[base, ...lines.map(line => '• ' + line)].filter(Boolean).join('\n')
  return { ...(review?{review,manualHair}:{}),prompt:replaceHairLayer(prompt,recipe,config,check?.omit), description, warnings: [...new Set(warnings)] }
}

// Resolve just the non-test fields at this shot's original position. A grid
// must not draw a different scene or advance a multi-line script four times.
export function shotTrialArt(art:PhotoArt,seed:number,groupSeed:number,index:number) {
  const {labels}=resolveChoices(art,seed,groupSeed,index,[])
  const script=artSteps(art.script)
  const next=trialArt({...art,series:false,script:script.length?script[index%script.length]:''})
  for(const k of ART_KEYS){
    const label=labels[k]
    if(!label||art.choices[k].mode==='custom')continue
    if(k==='framing'||k==='light'){
      const other=next.choices[k].values.find(v=>v!==label)!
      next.choices[k]=choice(k,'range',[label,other])
      // Keep the source in A, regardless of the normal field sort order.
      next.choices[k].values=[label,other]
    }else next.choices[k]=choice(k,'fixed',[label])
  }
  return next
}
