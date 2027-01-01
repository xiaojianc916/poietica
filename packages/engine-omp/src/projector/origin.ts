import type { TranscriptTurn } from '@poietica/runtime/model'

export type TurnOrigin = TranscriptTurn['origin']

export type UserOrigin = Extract<TurnOrigin, { kind: 'user' }>

export const GOAL_CONTINUATION_ORIGIN: TurnOrigin = { kind: 'other', trigger: 'goal_continuation' }

export function userOrigin(skills: readonly string[]): UserOrigin {
  return skills.length === 0
    ? { kind: 'user' }
    : { kind: 'user', skillActivations: skills.map((skillName) => ({ skillName })) }
}
