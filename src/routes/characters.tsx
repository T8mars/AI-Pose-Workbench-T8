import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { CharacterLibrary } from '@/components/studio/CharacterLibrary'
import { t } from '@/i18n'

export const Route = createFileRoute('/characters')({
  staticData: {title:'角色设定库'},
  component: CharacterPage,
})

function CharacterPage() {
  const navigate = useNavigate()
  return <div className="mx-auto max-w-6xl space-y-4 pb-24">
    <h1 className="text-2xl font-bold">{t('角色设定库')}</h1>
    <CharacterLibrary done={()=>void navigate({to:'/studio'})}/>
  </div>
}
