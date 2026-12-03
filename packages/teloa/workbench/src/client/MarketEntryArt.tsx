import clsx from 'clsx'
import {
  Blocks,
  BookOpen,
  Boxes,
  BrainCircuit,
  CalendarClock,
  Database,
  FileCheck2,
  LayoutDashboard,
  PanelsTopLeft,
  Puzzle,
  Table2,
  UserRound,
  WandSparkles,
  Workflow,
} from 'lucide-react'
import type { MarketBrowseKind } from './MarketModuleNavigation.tsx'
import art from './MarketPage.module.css'
import staff from './StaffAvatar.module.css'
import { staffAvatarSeed } from './staff-avatar-seed.ts'
import css from './MarketUnifiedList.module.css'
const categoryIcons = {
  employees: UserRound,
  apps: Blocks,
  skill: WandSparkles,
  knowledge: BookOpen,
  'data-source': Database,
  'work-template': FileCheck2,
  plan: CalendarClock,
  'object-type': Table2,
  'business-view': PanelsTopLeft,
  'business-action': Workflow,
  dashboard: LayoutDashboard,
  plugin: Puzzle,
  model: BrainCircuit,
  all: Boxes,
} satisfies Record<Exclude<MarketBrowseKind, 'teams'>, typeof Boxes>

export function MarketEntryArt({
  kind,
  catalogId,
  className,
}: {
  kind: MarketBrowseKind
  catalogId?: string | undefined
  className?: string | undefined
}) {
  const Icon = kind === 'teams' ? null : categoryIcons[kind]
  const tone = staff['tone' + staffAvatarSeed(kind === 'teams' ? (catalogId ?? kind) : kind).tone]
  return (
    <span className={clsx(art.bundleArt, css.cardBundle, tone, className)} aria-hidden="true">
      {Icon ? (
        <Icon size={21} strokeWidth={1.75} />
      ) : (
        <>
          <span />
          <span />
          <span />
        </>
      )}
    </span>
  )
}
