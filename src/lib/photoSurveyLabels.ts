import { getLang } from '@/i18n'
import type { ContinueMode, ReviewFilter } from './photoSurvey'

export function surveyText(zh: string, en: string, th: string) {
  const lang = getLang()
  return lang === 'en' ? en : lang === 'th' ? th : zh
}

export function filterName(key: ReviewFilter) {
  const label = surveyText
  const labels = {
    all: label('全部成片', 'All', 'ทั้งหมด'),
    pending: label('待检查', 'Not reviewed', 'ยังไม่ตรวจ'),
    pass: label('通过', 'Passed', 'ผ่าน'),
    retained: label('已保留', 'Kept', 'เก็บแล้ว'),
    repair: label('需修正', 'Needs edits', 'ต้องแก้ไข'),
    face: label('脸部', 'Face', 'ใบหน้า'),
    costume: label('服装', 'Outfit', 'เสื้อผ้า'),
    pose: label('动作', 'Pose', 'ท่าทาง'),
    limbs: label('手脚', 'Hands / feet', 'มือและเท้า'),
  }
  return labels[key]
}

export function modeName(mode: ContinueMode) {
  const label = surveyText
  return {
    repeat: label('同组再抽', 'Repeat recipe', 'สุ่มสูตรเดิมอีกครั้ง'),
    pose: label('只换姿势', 'Change pose', 'เปลี่ยนท่าเท่านั้น'),
    costume: label('只换服装', 'Change outfit', 'เปลี่ยนชุดเท่านั้น'),
    scene: label('只换背景', 'Change scene', 'เปลี่ยนฉากเท่านั้น'),
  }[mode]
}
