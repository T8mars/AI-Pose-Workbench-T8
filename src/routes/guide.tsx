import { createFileRoute, Link } from '@tanstack/react-router'
import { Section } from '@/components/common/FormSection'
import { PageHeader } from '@/components/common/PageHeader'
import { VersionLog } from '@/components/layout/VersionLog'
import { ProjectResources } from '@/components/common/ProjectResources'
import { Badge } from '@/components/ui/badge'
import { FAN_COSTUME_CLAIM } from '@/lib/fanCostumePack'
import { INPAINT_TEMPLATES_ENABLED } from '@/lib/localInpaintTemplates'
import { t, tn } from '@/i18n'

export const Route = createFileRoute('/guide')({
  staticData: { title: '使用指南与免责声明' },
  component: GuidePage,
})

function GuidePage() {
  return (
    <>
      <PageHeader title={t('使用指南与免责声明')} actions={<VersionLog />} />

      <ProjectResources />

      <Section title={t('角色合成流程')} className="@lg/section:grid-cols-3">
        <div className="rounded-2xl bg-background p-4">
          <Badge>{t('1. 人像')}</Badge>
          <h3 className="mt-2 text-sm font-semibold">{t('人像颜值库')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('挑选五官与发型参考，或在合成台直接上传自定义人像图，锁定角色面部特征。')}
          </p>
        </div>

        <div className="rounded-2xl bg-background p-4">
          <Badge>{t('2. 服装')}</Badge>
          <h3 className="mt-2 text-sm font-semibold">{t('服装穿搭库')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('按分类、来源和标签挑选。随包图库可直接使用；同步完整图库后，可按现实或二次元继续筛选。')}
          </p>
        </div>

        <div className="rounded-2xl bg-background p-4">
          <Badge>{t('3. 姿势 + 附图')}</Badge>
          <h3 className="mt-2 text-sm font-semibold">{t('动作姿势库')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('挑选 5 视角 3D 素体白模或深度图（Depth），结合云端 API 或本地 ComfyUI 一键生成角色立绘。')}
          </p>
        </div>
      </Section>

      <Section title={t('创作常见问题')} className="@lg/section:grid-cols-2">
        {[
          ['怎么直接换图，不马上生成？',
            '点空位或「浏览图库」，选好点「完成选图」。可一次换多项，按 Esc 放弃。只换角度点姿势下的「机位」。单张点生成就会提交，多张先核对总数。'],
          ['出了满意的图，怎么只换动作？',
            '在有完整参考的成片旁点「用这组只换姿势」。沿用原人像和服装，不把成片当参考图。选完回到单张草稿，不会自动提交。'],
          ['怎么看其他渠道，不影响当前出图？',
            '在「API 接口配置」切换标签只是查看。点「保存并应用到合成台」才启用当前页，已提交任务不变。'],
          ['同一张返修多次，怎么只交一版？',
            '在历史记录点「对比版本」，核对后点「交付用这版」。撤回指定不改通过标记。下载保留图仍包含所有已保留版本。'],
          ['3D 怎么只换一只手臂？',
            '用内置人体，选手腕，再选一个预设。点「只借左臂」或「只借右臂」对比三图；切到侧面复查肩肘、手指和支撑，满意再采用。'],
          ['怎么一口气改几镜的光？',
            '在写真导演预览计划后，点「批量改灯」，输入 5-12，选灯光，核对后应用。已入队、钉选和缺图的镜头会跳过。只有改动的镜头需要重新勾选，改错可一次撤销。'],
          ['没存系列卡就关了，怎么找回？',
            '重开写真导演，点「继续上次」。本机只保留最近一份镜头表，不会改写系列卡或重新提交。手写词和非公开参考需要自己补，重要计划请另存系列卡。'],
          ['怎么换人沿用镜头，或只试几套衣服？',
            '先选新人像和服装，在系列卡点「沿用镜头」，核对后再勾选。只试衣服时，在可换装的一轮点「一镜试衣」，选 2–4 套，确认后才生成。选中喜欢的只带回衣服。'],
          ['可以照着照片摆姿吗？',
            '在 3D 摆姿台点「临摹底图」。调整好位置和透明度后锁定底图，就能拖动关节。换机位会隐藏底图。底图仅本机临时显示，不进入工程或导出的图片。'],
          ['客户发回编号怎么取图？',
            '在「分享与回选」粘贴单号和编号，多页同批小样每行一页、单号在前。点「预览回选」，核对后再下载。分享副本去除文件元数据，不会去除画面上的文字。'],
          ['RunningHub 没有出图，要重发吗？',
            '有任务号先查原任务，别重复提交。明确未接单的限流项可移回待提交。发送前点「检查这套参考」只核对应用槽位，不上传图片，也不检查余额或排队情况。'],
          ['为什么下载更新后还是旧版？',
            '小文件可能只是分卷下载器。等完整程序校验通过，再确认启动新版。以「当前运行」为准；旧快捷方式仍可能打开旧版。'],
          ['角色设定怎么用？',
            '在「角色设定库」联网加载上游角色卡，或选本地设定图。到合成台再选姿势。图 1 定人物和服装，图 2 定动作；点「返回自由组合」恢复原配方。'],
          ['只想调整其中一轮？',
            '在未入队轮次点「指定」或「指定 / 机位」。用「分镜」单独调景别、表情等；「本轮试四格」以该轮参考试拍。选前几轮只改变勾选，不提交。'],
          ['试拍和续拍怎么一起选？',
            '在同一系列卡点「整套选片」，按回执核对多批历史。桌面版可另点「核对本机目录」。目录和历史的通过标记相互独立，只有手动采用才会同步单张。'],
          ['打包前需要保留成片吗？',
            '不用。交付通过图点「下载通过图」，只导出勾选项点「下载勾选图」。只有想长期放在历史里才点「保留成片」。给别人挑图可点「分享与回选」发送编号小样。'],
          ['返修后怎么接着改下一处？',
            '有多个待修框时，从原图按框修好一处，在新版点「返修接力」。先比对裁切和方向，确认后只带入其余提醒框。画面有位移就重新框选。'],
          ['怎么接着拍？',
            '写真导演可先试 4 轮。重开系列卡，点「选中剩余」并核对变更。顺序执行时「本次最多新发」按张计，不是费用上限；暂停或重启后需要再次确认。'],
          ['怎么把整批原图留下？',
            '桌面版在写真导演勾「本批存到文件夹」。写入失败时先检查空间和权限，再从批次里补存，不要点重新生成。私密成片不外存，注意目录是否会自动同步。'],
          ['怎么对比、局部修图？',
            '整组选片中点「固定左图」，J 看下一张，K 看上一张。框选问题后点「按框局部修图」，涂红要修的部分，用保护笔锁住细节。框不是蒙版，确认提交才调用修图服务。'],
          ['怎么找姿势、跳过问题视角？',
            '用空格分开关键词，例如「俯视 坐姿」。在姿势大图点「跳过此视角」，线稿和深度图一起隐藏，其他视角保留。在「已跳过」中可恢复。'],
          ['3D 摆姿前后怎么检查？',
            '点「检查手脚与支撑」查看已锁关节偏移，点「侧看」检查接触，返回不改变输出机位。未锁定、未绑定不算通过，也不检测全身穿插。'],
        ].map(([question, answer]) => (
          <details key={question} className="rounded-xl bg-background p-4 text-sm">
            <summary className="cursor-pointer font-medium">{t(question)}</summary>
            <p className="mt-2 leading-relaxed text-muted-foreground">{t(answer)}</p>
          </details>
        ))}
      </Section>

      <Section title={t('3D 摆姿：保存和打开可编辑工程')} className="@lg/section:grid-cols-1">
        <div className="space-y-2 rounded-2xl bg-background p-4 text-sm text-muted-foreground">
          <p>{t('在摆姿台的「可编辑工程」导出 ZIP。换电脑后用「导入工程 ZIP」，先核对快照，再打开编辑。不要解压，也不要把三通道出图 ZIP 当作工程。')}</p>
          <p>{t('工程保留骨骼、道具与机位。导入外部模型时可选择将源文件随包分享；未附带时需提供相同指纹的原文件。打不开的版本或模型仍可另存 PNG 快照。')}</p>
          <p>{t('打开工程不等于入库或替换配方；需要时请再点「存为我的姿势」或「使用此姿势」。')}</p>
        </div>
      </Section>

      {INPAINT_TEMPLATES_ENABLED && <Section title={t('局部修图模板')} className="@lg/section:grid-cols-1">
        <div className="space-y-2 rounded-2xl bg-background p-4 text-sm text-muted-foreground">
          <p>{t('从成片打开局部修图。「只换背景」圈出要保留的主体；「只改服装」圈出要改色或改材质的布料。预览红色修改区，再保存草稿。')}</p>
          <p>{t('只使用明确配置的本机 ComfyUI。保存草稿不会生成；结果只覆盖红区，原成片仍可从历史找回。请检查发丝、衣领和袖口边缘。')}</p>
        </div>
      </Section>}

      <Section title={t('T8粉丝套装：如何导入')} className="@lg/section:grid-cols-1">
        <div className="space-y-3 rounded-2xl bg-background p-4 text-sm">
          <p className="font-medium">{FAN_COSTUME_CLAIM}</p>
          <p>{t('PNG 原图包不走「导入套装 ZIP」。')}{' '}{t('先解压，再到「服装穿搭库 → 上传服装」选择 PNG 图片。')}</p>
          <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
            <li>{t('仅 T8 套装 ZIP 可直接导入。请勿解压套装，客户端另行解压。')}</li>
            <li>{t('打开服装穿搭库，点右上角「导入套装 ZIP」，选择领取的压缩包。')}</li>
            <li>{t('核对新增数量和占用空间，点击确认导入。随后在「T8粉丝套装」按套装包查看；合成台也可直接选择服装。')}</li>
          </ol>
          <p className="text-xs text-muted-foreground">
            {t('安全模式可能隐藏部分已导入的套装；这不代表导入失败。重复导入同一包不会添加两次。')}
          </p>
          <Link className="text-sm underline underline-offset-4" to="/costumes">{t('前往服装穿搭库')}</Link>
        </div>
      </Section>

      <Section title={t('免责声明与合规使用规范（必读）')} className="@lg/section:grid-cols-1">
        <div className="space-y-2.5 rounded-2xl bg-background p-4 text-xs leading-relaxed text-muted-foreground">
          <p>
            <strong className="text-foreground">{t('1. 仅供学习与合法艺术创作（严禁违法）：')}</strong>
            {t('本项目（含网页工作台、本地 ComfyUI 插件与工作流模板）')}
            <strong className="text-foreground">{t('仅供个人学习、人体结构研究、插画构图参考与技术交流使用')}</strong>
            {t('。严禁使用本工具生成、制作或传播任何违反法律法规、淫秽色情、暴力违禁内容，严禁未经他人明确授权上传真实人物照片进行换脸或深伪合成（Deepfake）等侵犯他人肖像权、隐私权与名誉权的行为。')}
          </p>
          <p>
            <strong className="text-foreground">{t('2. NSFW（18+）敏感内容提示：')}</strong>
            {t('图库中包含部分成人向 3D 素体姿势（全身单人・性感系、双人缠绵）与内衣/性感穿搭参考，旨在服务绘画与动作设计练习。系统默认开启「安全模式 (SFW)」屏蔽上述分类，')}
            <strong className="text-rose-600 dark:text-rose-400">{t('未满 18 周岁的未成年人严禁关闭安全模式或访问相关内容')}</strong>{t('。')}
          </p>
          <p>
            <strong className="text-foreground">{t('3. 隐私保护与使用者责任归属：')}</strong>
            {t('本工作台为纯前端本地应用，所有 AI 生图请求均由使用者自行配置的云端 API Key 或使用者本机 ComfyUI 环境直接执行，平台不收集、不存储任何用户上传的图片或生成结果。')}
            <strong className="text-foreground">{t('因使用者违规使用或不当传播所产生的一切法律责任，均由使用者本人独立承担，与本项目及维护者无关。')}</strong>
          </p>
        </div>
      </Section>

      <Section title={t('数据来源与版权说明')} className="@lg/section:grid-cols-1">
        <div className="space-y-2.5 rounded-2xl bg-background p-4 text-xs leading-relaxed text-muted-foreground">
          <p>
            <strong className="text-foreground">{t('• 原作者版权归属：')}</strong>
            {tn('本仓库原有姿势（{pose}、{depth}）、现实服装（{costume}）、人像（{portrait}）参考图与原始元数据源自原作者 {author} 公开站点，著作权归原作者所有。本仓库仅为中文本地化翻译整理与前端工程学习存档，不对原始图片主张任何所有权。', {
              pose: <code>ai-pose-gallery.pages.dev</code>,
              depth: <code>ai-pose-depth-gallery.pages.dev</code>,
              costume: <code>ai-costume-gallery.pages.dev</code>,
              portrait: <code>ai-portrait-gallery.pages.dev</code>,
              author: <strong className="text-foreground">ギア（@giaaibusi）</strong>,
            })}
          </p>
          <p>
            <strong className="text-foreground">{t('• 二次元服装来源：')}</strong>
            {tn('440 套二次元服装源自 {charadb}（标签与名称遵循 CC0，图片从原站在线加载，仅供学习与生图参考，禁止用于真人/未成年人或将原图二次分发，详见 {license}）。', {
              charadb: <a className="underline hover:text-foreground" href="https://charadb-2fi.pages.dev/" target="_blank" rel="noopener noreferrer">たき AI · CharaDB</a>,
              license: <a className="underline hover:text-foreground" href="https://github.com/taki-ttt/charadb/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">{t('原作者说明')}</a>,
            })}
          </p>
          <p>
            <strong className="text-foreground">{t('• 使用与分发限制：')}</strong>
            {tn('原有人像素材遵循 {cc0}；原有姿势库与现实服装库免费供个人学习与 AI 生图参考使用，{noResale}。', {
              cc0: <strong className="text-emerald-600 dark:text-emerald-400">{t('CC0 1.0 协议')}</strong>,
              noResale: <strong className="text-foreground">{t('严禁将本图库原始图片打包转售或用于付费分发')}</strong>,
            })}
          </p>
        </div>
      </Section>
    </>
  )
}
