import { Link } from '@tanstack/react-router'
import { BookOpenIcon, BoxIcon, ExternalLinkIcon, FolderOpenIcon, HeartHandshakeIcon, KeyRoundIcon, PackageIcon, PlayIcon, VideoIcon, WorkflowIcon } from 'lucide-react'
import { t } from '@/i18n'
import { T8_PROJECT_URL, UPSTREAM_PROJECT_URL } from '@/lib/projectLinks'

export function ProjectResources({ showGuideLink = false }: { showGuideLink?: boolean }) {
  const resources = [
    { label: 'B站', url: 'https://space.bilibili.com/385085361', icon: VideoIcon },
    { label: 'YouTube', url: 'https://www.youtube.com/@T8star-Aix/', icon: PlayIcon },
    { label: t('API 注册'), url: 'https://api.seedance.nz/sign-up?aff=5f4w', icon: KeyRoundIcon },
    { label: t('在线 AI 应用'), url: 'https://www.runninghub.ai/zh-cn/user-center/1907375370302308353/userPost?inviteCode=rh-v1121', icon: WorkflowIcon },
    { label: t('ComfyUI 整合包'), url: 'https://pan.quark.cn/s/264edb7e36bd', icon: PackageIcon },
    { label: t('模型网盘'), url: 'https://pan.quark.cn/s/c9c267081fbf', icon: FolderOpenIcon },
    { label: 'Hugging Face', url: 'https://huggingface.co/t8star', icon: BoxIcon },
  ]

  return (
    <section aria-label={t('项目来源与资源')} className="space-y-4 rounded-[22px] border border-border/60 bg-muted/60 p-4 sm:p-6">
      <div className="flex items-start gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary sm:size-10">
          <HeartHandshakeIcon aria-hidden="true" className="size-5" />
        </div>
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-base font-semibold">{t('项目来源与资源')}</h2>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {t('本工作台由 T8 在 Anhao 的 AI 姿势图库中文版基础上修改。感谢 Anhao 的中文整理与开发，也感谢图库原作者ギア及 たき AI 等素材作者。')}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs font-medium">
            <a className="inline-flex items-center gap-1 text-primary hover:underline" href={T8_PROJECT_URL} target="_blank" rel="noopener noreferrer">
              {t('T8 版仓库')}<ExternalLinkIcon aria-hidden="true" className="size-3" />
            </a>
            <a className="inline-flex items-center gap-1 text-primary hover:underline" href={UPSTREAM_PROJECT_URL} target="_blank" rel="noopener noreferrer">
              {t('Anhao 原项目')}<ExternalLinkIcon aria-hidden="true" className="size-3" />
            </a>
            {showGuideLink && <Link to="/guide" className="inline-flex items-center gap-1 text-primary hover:underline">
              <BookOpenIcon aria-hidden="true" className="size-3" />{t('使用指南与免责声明')}
            </Link>}
          </div>
        </div>
      </div>
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
        {resources.map(({ label, url, icon: Icon }) => (
          <li key={url} className="min-w-0">
            <a href={url} target="_blank" rel="noopener noreferrer"
              className="group flex h-full min-h-11 items-center gap-2 rounded-xl border border-border/75 bg-background px-2.5 py-2 text-xs font-medium leading-snug outline-none transition-colors hover:border-primary/40 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:px-3">
              <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
              <span className="min-w-0 flex-1 break-words">{label}</span>
              <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/70 group-hover:text-primary" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
