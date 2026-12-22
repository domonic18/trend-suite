export type CoachTab = 'learn' | 'billing'

export interface JumpTarget {
  number: number
  label: string
  segmentId: string
}

export type LearnNav =
  | { kind: 'courses' }
  | { kind: 'course'; courseId: string }
  | { kind: 'section'; courseId?: string; sectionId: string; jump?: JumpTarget }
