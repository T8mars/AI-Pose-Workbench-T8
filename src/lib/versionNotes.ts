// Public releases only. Dates are GitHub published_at (UTC+8); a build without
// a public tag has no date or download link. Do not infer missing version numbers.
export type VersionNote = { version: string; date: string | null; title: string; changes: string[] }

export const versionNotes: VersionNote[] = [
  {
    version: '2.5.5', date: '2026-12-29', title: '直接选图、放心换姿、看清每次提交',
    changes: [
      '合成台原地选图，换错能撤销；可用同组切机位，沿用成片的参考只换姿势。选图不提交，连点防重复。',
      '写真导演保留固定项，可恢复镜头表、批量改灯、单镜试穿。首轮用哪组、改了哪些镜、本次发多少一目了然。',
      '对比只列使用中的设置差异，返修可指定交付版；多页选片回复一次核对，按选择导出分享副本。',
      '3D 摆姿可叠参考图、预览借单臂。渠道要应用才切换；待补存、待核对和限流任务优先显示。',
      'RunningHub 有编号先查原单，明确限流才移回待提交。更新提示区分启动器和完整安装包。',
    ],
  },
  {
    version: '2.5.3', date: '2026-12-28', title: '按轮换图与试拍、整套选片和分享',
    changes: [
      '写真导演可指定换图或只换机位，套用四镜样板、逐镜编辑和重排。可用本轮试四格，按份看回图。',
      '系列卡可关联命名草稿、预览差异。整套选片按回执合看试拍和续拍，分开显示出图、存盘和可交付数量。',
      '桌面目录选片可把单张加入项目，或核对同图在历史和目录的通过标记。返修后可确认把剩余框带到新版。',
      '分享副本在本机重新编码。可发编号小样，收到编号后先预览，再下载对应原图。',
      '附图可注明只参考场景、光色或配饰。导入普通图片可选本机近似比对，只提示，不自动删除。',
    ],
  },
  {
    version: '2.5.2', date: '2026-12-27', title: '整批选片、四格试拍与按动作去重',
    changes: [
      '桌面版能从本批保存目录选片，核对缺图，按原轮号下载通过图。历史选片也支持每轮挑一张、标三处返修。',
      '写真导演可对比两种景别和两种灯光，带回喜欢的组合。可按动作去重，缺参考只补那一轮。',
      '角色设定卡可按顺序换姿，续创不再带回旧服装。3D 五视图按机位筛选，导演搜索与图库一致。',
      '普通图片导入前核对重复，可整批设为私密。景别、机位和发型冲突可逐轮处理，确认前可看本次与整批估算。',
      '含 v2.5.1 开发版的试拍续拍、提交上限、3D 手脚锁点检查和更新日志。',
    ],
  },
  {
    version: '2.5.0', date: '2026-12-26', title: '发型试戴与异常恢复',
    changes: ['一次试戴 2–6 款发型。可限制预览缓存、开启低内存模式，页面异常时按提示恢复。'],
  },
  {
    version: '2.4.9', date: '2026-12-24', title: '写真导演、整组选片与钢管舞',
    changes: ['用系列卡规划拍摄、整组对比成片。新增 P418「膝影回眸」五视角。'],
  },
  {
    version: '2.3.3', date: '2026-12-10', title: '多角度修图与创作卡',
    changes: ['RunningHub 支持 Qwen Image 2.1 多角度参考和局部遮罩。可快速换参考、保存草稿和 3D 工程。'],
  },
  {
    version: '2.3.2', date: '2026-12-05', title: '新增 18 个可编辑的 3D 预设',
    changes: ['舞蹈、运动、地面支撑和手势可按分类或关键词查找，选中后还能微调。'],
  },
  {
    version: '2.3.1', date: '2026-12-03', title: '鼠标旋转 3D 关节',
    changes: ['选中头、手腕等关节后拖动旋转，支持锁定单轴。桌面窗口标题显示版本号。'],
  },
  {
    version: '2.3.0', date: '2026-12-03', title: '新增 100 套和服',
    changes: ['在完整模式的服装穿搭库中可按分类、名称或编号查找。'],
  },
  {
    version: '2.2.11', date: '2026-12-02', title: '离线 3D 摆姿与分卷更新',
    changes: ['可调 53 个关节、锁定手脚、保存五视图。新增 200 张人像和 500 套服装。'],
  },
  {
    version: '2.2.7', date: '2026-12-02', title: '直接换参考与单并发循环',
    changes: ['换图不必先删除。RunningHub 可逐张生成，桌面版可迁移图库。新增 100 套汉服。'],
  },
  {
    version: '2.2.6', date: '2026-12-02', title: '新增 103 组姿势并修正 P397',
    changes: ['补齐 P295–P397 的五视角，修正 P397 双腿遮挡。另增 100 张人像和 100 套服装。'],
  },
  {
    version: '2.2.5', date: '2026-11-30', title: '新增坐姿与穿搭',
    changes: ['新增 P281 和 10 组坐姿变体，以及 100 套内衣与睡衣。'],
  },
  {
    version: '2.2.4', date: '2026-11-29', title: '服装库新增「T8设计款」',
    changes: ['可单独筛选 T8 服装。新增 100 组姿势、100 张人像和 100 套服装。'],
  },
  {
    version: '2.2.3', date: '2026-11-27', title: 'ComfyUI 自定义端口',
    changes: ['可手填监听端口，Windows 也能识别多个本地实例，选中后再连接。'],
  },
  {
    version: '2.2.2', date: '2026-11-27', title: '重做深度图并修正肢体',
    changes: ['重做 P081–P180 的 500 张相对深度图，修正多组手脚。图库可按最新排序。'],
  },
  {
    version: '2.2.1', date: '2026-11-27', title: '扩充三大内置图库',
    changes: ['新增 P081–P180 共 100 组五视角姿势、100 张人像和 100 套无人穿搭。'],
  },
  {
    version: '2.2.0', date: '2026-11-27', title: '待提交队列与参考图清单',
    changes: ['可先暂存再勾选提交，提交前核对参考图顺序。暂停新提交不影响已有任务。'],
  },
  {
    version: '2.1.0', date: '2026-11-27', title: '启动检查更新与双区 RunningHub',
    changes: ['启动时先看更新内容，再决定是否下载。国内和海外可分别配置 Key。新增 P080「踏台回望」。'],
  },
  {
    version: '2.0.0', date: '2026-11-26', title: 'Windows 便携版上线',
    changes: ['组合人像、服装和姿势生成角色图，支持批量出图、单张重试和整批下载。'],
  },
]

// Announcements only, kept separate from software release dates and downloads.
// No pack assets, private links, credentials or per-item identifiers.
export type PackKind = 't8' | 'png' | 'notice'
export const supporterPacks = [
  { title: '泳装', count: 100, kind: 't8' },
  { title: '空姐装', count: 100, kind: 't8' },
  { title: '女仆装', count: 100, kind: 't8' },
  { title: '护士装', count: 100, kind: 't8' },
  { title: '兔女郎装', count: 100, kind: 'notice' },
  { title: '猫娘装', count: 100, kind: 'png' },
  { title: '魅魔装', count: 100, kind: 'png' },
  { title: '狐妖装', count: 100, kind: 'png' },
  { title: '暗黑修女装', count: 100, kind: 'png' },
  { title: '皮革女王装', count: 100, kind: 'png' },
  { title: '珠宝链衣', count: 100, kind: 'png' },
  { title: '性感女秘书', count: 100, kind: 'png' },
  { title: '私房睡裙', count: 100, kind: 'png' },
  { title: '胶衣乳胶装', count: 100, kind: 'png' },
  { title: '异域舞娘装', count: 100, kind: 'png' },
  { title: '堕落天使装', count: 100, kind: 'png' },
  { title: '性感旗袍', count: 100, kind: 'png' },
  { title: '性感围裙装', count: 100, kind: 'png' },
  { title: '丝带礼物装', count: 100, kind: 'png' },
  { title: '性感绷带装', count: 100, kind: 'png' },
  { title: '性感女警', count: 100, kind: 'png' },
  { title: '男友白衬衫', count: 100, kind: 'png' },
  { title: '性感白色新娘', count: 100, kind: 'png' },
  { title: '性感肚兜装', count: 100, kind: 'png' },
  { title: '赛车女郎', count: 100, kind: 'png' },
  { title: '全身渔网装', count: 100, kind: 'png' },
] as const satisfies readonly { title: string; count: number; kind: PackKind }[]

export function matchesLog(query: string, ...labels: string[]) {
  const fold = (text: string) => text.normalize('NFKC').toLowerCase()
  const index = fold(labels.join(' '))
  return fold(query).trim().split(/\s+/u).every(word => index.includes(word))
}
