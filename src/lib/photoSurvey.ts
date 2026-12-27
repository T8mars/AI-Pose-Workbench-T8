import type { RecipeState, GenerationHistoryItem } from '@/types/gallery'
import type { SeedanceBatch } from './seedanceBatch'
import { batchArchiveSelection } from './batchArchive'
import { outputIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { editableRasterHref } from './localInpaintBrowser'
import { localProjectImage, projectSourceKey } from './projectGallery'
import { independentReferences } from './requestReferences'
import { isBatchProvider } from './seedanceBatch'
import { RUNNINGHUB_APPS } from './runningHubEndpoints'
import { seedanceModel } from '@/services/seedanceModels'
import { HISTORY_LIMIT } from './historyRetention'

export const SURVEY_KEY = 't8_photo_survey_v1'
export const ISSUES = ['face', 'costume', 'pose', 'limbs'] as const
export type Issue = typeof ISSUES[number]
export type ReviewFilter = 'all' | 'pending' | 'pass' | 'repair' | 'retained' | Issue
export type ContinueMode = 'repeat' | 'pose' | 'costume' | 'scene'
// This is an ephemeral link to the exact validated draft, not a session-wide flag.
// Reloading or restoring another recipe cannot open the director on a different outfit.
const nextPreset=new WeakMap<RecipeState, ContinueMode>()
export function supportsContinuation(recipe:RecipeState, mode:ContinueMode){
  return !recipe.editBranch && !(recipe.portrait?.settingCard&&mode==='costume')
}
export function requestContinuation(recipe:RecipeState,mode:ContinueMode){
  if(supportsContinuation(recipe,mode))nextPreset.set(recipe,mode)
}
export function takeContinuation(recipe:RecipeState){
  const mode=nextPreset.get(recipe)
  nextPreset.delete(recipe)
  return mode
}

export interface Rect { x: number; y: number; width: number; height: number }
export interface SurveyView { x: number; y: number; zoom: number }
export const FIT: SurveyView = { x: 0.5, y: 0.5, zoom: 1 }

export const REPAIR_KINDS = ['face', 'hand', 'shoe', 'costume', 'pose', 'limbs', 'other'] as const
export type RepairKind = typeof REPAIR_KINDS[number]
export type RepairPoint = { kind: RepairKind; box: Rect; done: boolean }
export const MAX_REPAIR_POINTS = 3
type PointList = { points: RepairPoint[]; active: number }
export type Review = {
  issues: Issue[]; box?: Rect; pass?: boolean
  points?: RepairPoint[]; active?: number
  // A passed image hides marks. Unpassing it restores the local checklist.
  shelved?: PointList & { issues: Issue[] }
}
export type Reviews = Record<string, Review>
export type ReviewAction = 'pass' | Issue | { box: Rect | undefined }
  | { append: Rect; kind: RepairKind }
  | { point: number; action: 'choose' | 'delete' | 'toggle' | 'label'; kind?: RepairKind }
  | { restore: Review | undefined }

/** An opaque local key, never the task ID, filename, prompt, or image. */
export function reviewKey(item: Pick<GenerationHistoryItem, 'id' | 'createdAt'>) {
  return projectSourceKey(item.id + ':' + item.createdAt)
}

function validBox(rect?: Rect) {
  return rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0 &&
    rect.x + rect.width <= 1 && rect.y + rect.height <= 1
}

const cleanIssues = (values: Issue[]) => ISSUES.filter(issue => Array.isArray(values) && values.includes(issue))
function cleanBox(box: Rect): Rect {
  const { x, y, width, height } = box
  return { x, y, width, height }
}

function cleanList(row?: Partial<PointList>): PointList | undefined {
  if (!Array.isArray(row?.points)) return
  const points = row.points.slice(0, MAX_REPAIR_POINTS).flatMap(point =>
    REPAIR_KINDS.includes(point?.kind) && validBox(point.box)
      ? [{ kind: point.kind, box: cleanBox(point.box), done: point.done === true }] : [])
  if (!points.length) return
  const active = row.active ?? 0
  return { points, active: Number.isInteger(active) && active >= 0 && active < points.length ? active : 0 }
}

export function repairList(row?: Review): PointList {
  if (row?.points?.length) return { points: row.points, active: row.active ?? 0 }
  return { active: 0, points: row?.box ? [{ kind: row.issues.at(-1) ?? 'other', box: row.box, done: false }] : [] }
}

export function openIssues(row: Review) {
  const kinds = new Set(row.issues)
  for (const point of row.points ?? []) {
    if (point.done || point.kind === 'other') continue
    kinds.add(point.kind === 'hand' || point.kind === 'shoe' ? 'limbs' : point.kind)
  }
  return [...kinds]
}

/** Only keep the known local schema. No free-text annotations are persisted. */
export function readReviews(saved?: Reviews): Reviews {
  const clean: Reviews = {}
  if (!saved || typeof saved !== 'object') return clean
  for (const [key, row] of Object.entries(saved).slice(-HISTORY_LIMIT * 2)) {
    if (!/^\d+-[0-9a-f]+-[0-9a-f]+$/.test(key) || !Array.isArray(row?.issues)) continue
    const issues = cleanIssues(row.issues)
    const list = cleanList(row)
    if (list) clean[key] = { issues, ...list, box: list.points[list.active].box }
    else if (validBox(row.box)) clean[key] = { issues, box: cleanBox(row.box!) }
    else if (issues.length) clean[key] = { issues }
    else if (row.pass === true) {
      const shelved = cleanList(row.shelved)
      clean[key] = shelved ? { issues, pass: true, shelved: { ...shelved, issues: cleanIssues(row.shelved!.issues) } }
        : { issues, pass: true }
    }
  }
  return clean
}

export function reviewChange(saved: Reviews | undefined, item: GenerationHistoryItem, action: ReviewAction,
  history: readonly GenerationHistoryItem[] = []) {
  const rows = readReviews(saved)
  const key = reviewKey(item)
  const previous = rows[key] ?? { issues: [] }
  delete rows[key]
  if (action === 'pass') {
    if (!previous.pass) {
      const list = cleanList(previous)
      rows[key] = list ? { issues: [], pass: true, shelved: { ...list, issues: previous.issues } } : { issues: [], pass: true }
    } else if (previous.shelved) rows[key] = previous.shelved
  } else if (typeof action === 'object' && 'restore' in action) {
    if (action.restore) rows[key] = action.restore
  } else {
    const base = previous.shelved ?? previous
    const { issues } = base
    if (typeof action === 'string') {
      rows[key] = { ...base, pass: false, issues: issues.includes(action)
        ? issues.filter(issue => issue !== action) : [...issues, action] }
    } else if ('box' in action) {
      // Compatibility for the original single-box API.
      rows[key] = { issues, box: action.box }
    } else {
      const list = repairList(base)
      const points = list.points.slice()
      let active = list.active
      if ('append' in action) {
        if (points.length >= MAX_REPAIR_POINTS || !validBox(action.append) || !REPAIR_KINDS.includes(action.kind))
          throw Error('Invalid repair point')
        active = points.length
        points.push({ box: action.append, kind: action.kind, done: false })
      } else {
        if (!Number.isInteger(action.point) || !points[action.point]) throw Error('Stale repair point')
        active = action.point
        const point = points[active]
        if (action.action === 'delete') {
          points.splice(active, 1)
          active = Math.max(0, Math.min(active, points.length - 1))
        } else if (action.action === 'toggle') points[active] = { ...point, done: !point.done }
        else if (action.action === 'label' && action.kind && REPAIR_KINDS.includes(action.kind))
          points[active] = { ...point, kind: action.kind }
      }
      rows[key] = { issues, points, active }
    }
  }
  // History eviction is independent of review age. Drop stale annotations first,
  // even if the oldest annotation belongs to a retained or currently hidden item.
  const keys = Object.keys(rows)
  if (keys.length > HISTORY_LIMIT * 2) {
    const live = new Set(history.map(reviewKey))
    const stale = keys.find(id => id !== key && !live.has(id))
    if (stale) delete rows[stale]
  }
  return readReviews(rows)
}

export function reviewMatches(filter: ReviewFilter, item: GenerationHistoryItem, review?: Review) {
  switch (filter) {
    case 'all': return true
    case 'pending': return !review
    case 'pass': return !!review?.pass
    case 'repair': return !!review && !review.pass
    case 'retained': return !!item.retained
    default: return !!review && openIssues(review).includes(filter)
  }
}

/** Never infer a batch from equal prompts. A finished job can outlive its queue entry. */
export function surveyGroup(history: GenerationHistoryItem[], source: GenerationHistoryItem, batch?: SeedanceBatch) {
  const group = source.batchId ? history.filter(row => row.batchId === source.batchId) : [source]
  const positions = new Map<string, number>()
  if (batch?.id && batch.id === source.batchId) {
    batch.items.forEach((job, index) => positions.set(job.resultId ?? job.id, index + 1))
  }
  const order = (row: GenerationHistoryItem) => positions.get(row.id) ?? Infinity
  group.sort((a, b) => order(a) - order(b) || a.createdAt - b.createdAt)
  return group
}

export function canRestoreSurveyRecipe(item: GenerationHistoryItem) {
  const snap = item.snapshot
  const provider = snap?.settings?.activeProvider
  if (outputIsPrivate(item) || !snap?.recipe || typeof snap.prompt !== 'string' || !isBatchProvider(provider) ||
    snap.recipe.editBranch?.target === 'mask') return false
  const model = snap.models?.[provider]?.model
  if (!model || (provider === 'seedance' ? !seedanceModel(model) : model !== RUNNINGHUB_APPS[provider].appId)) return false
  // The normal restore flow validates image availability. Do not probe remote references here.
  return independentReferences(snap.recipe).every(ref => !!localProjectImage(ref.source))
}

// An output's ordinal in the submitted queue is not its original plan round:
// users can skip rounds or request multiple shots per round.
export function surveySources(items: readonly GenerationHistoryItem[], batches: readonly SeedanceBatch[]) {
  const sources = new Map<string, { position: number; round?: number; copy?: number }>()
  const jobs = new Map(items.map(item => [item.id, item.batchId]))
  for (const batch of batches) {
    batch.items.forEach((job, index) => {
      const id = job.resultId ?? job.id
      if (jobs.get(id) !== batch.id) return
      const parsed = /^第\s*(\d+)\s*轮/.exec(job.variant?.summary ?? '')
      const round = job.exposure?.round ?? (parsed ? Number(parsed[1]) : batch.director ? undefined : index + 1)
      sources.set(id, { position: index + 1, round, ...(job.exposure ? { copy: job.exposure.copy } : {}) })
    })
  }
  return sources
}

export function surveyArchive(items: GenerationHistoryItem[], marks: PrivacyMarks, sources?: ReturnType<typeof surveySources>) {
  const selected = batchArchiveSelection(items, true, marks).filter(({ result }) => editableRasterHref(result.imageUrl))
  const batchId = items[0]?.batchId
  if (!sources || !batchId || !items.every(item => item.batchId === batchId && sources.has(item.id))) return selected
  return selected.map(row => ({ ...row, position: sources.get(row.result.id)!.position }))
}

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(n, max))
export function surveyZoom(view: SurveyView, zoom: number) {
  return zoom <= 1 ? FIT : { x: clamp(view.x), y: clamp(view.y), zoom: clamp(zoom, 1, 8) }
}

/** Fit each aspect ratio independently, then apply the same normalized crop center. */
export function surveyFrame(view: SurveyView, area: Size, aspect: number): Rect {
  const width = Math.min(area.width, area.height * aspect) * view.zoom
  const height = width / aspect
  const offset = (space: number, length: number, center: number) => length <= space
    ? (space - length) / 2 : clamp(space / 2 - center * length, space - length, 0)
  return { x: offset(area.width, width, view.x), y: offset(area.height, height, view.y), width, height }
}

type Size = Pick<Rect, 'width' | 'height'>
type Point = Pick<Rect, 'x' | 'y'>

export function cropToView(rect: Rect, area: Size = { width: 1, height: 1 }, aspect = 1) {
  const fit = surveyFrame(FIT, area, aspect)
  const zoom = Math.min(area.width / (fit.width * rect.width), area.height / (fit.height * rect.height))
  return surveyZoom({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, zoom }, zoom)
}

/** Start movement at the displayed edge, even when a preset's center is beyond it. */
export function surveyPan(view: SurveyView, frame: Rect, area: Size, dx: number, dy: number) {
  return surveyZoom({
    ...view,
    x: !dx || frame.width <= area.width ? view.x : (area.width / 2 - frame.x + dx) / frame.width,
    y: !dy || frame.height <= area.height ? view.y : (area.height / 2 - frame.y + dy) / frame.height,
  }, view.zoom)
}

export function surveyBox(frame: Rect, start: Point, end: Point, area?: Size): Rect | undefined {
  // Captured pointers can travel beyond a zoomed card. Clip in screen space first.
  const atX = (x: number) => clamp(((area ? clamp(x, 0, area.width) : x) - frame.x) / frame.width)
  const atY = (y: number) => clamp(((area ? clamp(y, 0, area.height) : y) - frame.y) / frame.height)
  const x = atX(Math.min(start.x, end.x))
  const y = atY(Math.min(start.y, end.y))
  const width = atX(Math.max(start.x, end.x)) - x
  const height = atY(Math.max(start.y, end.y)) - y
  if (width * frame.width < 5 || height * frame.height < 5) return undefined
  return { x, y, width, height }
}
