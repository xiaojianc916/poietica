import { ContextUsage, Controls, ModelRef, type Posture, SessionGoalSnapshot } from '@poietica/runtime-protocol'
import { z } from 'zod'

const ModelChoice = Controls.shape.model.shape.choices.element

export const ControlsSnapshot = z.object({
  model: ModelRef.nullable(),
  choice: ModelChoice.nullable(),
  thinking: Controls.shape.thinking,
  planMode: z.boolean(),
  goal: z.string().nullable(),
  goalSnapshot: SessionGoalSnapshot.nullable(),
  context: ContextUsage.nullable(),
})
export type ControlsSnapshot = z.infer<typeof ControlsSnapshot>

type ModelChoice = z.infer<typeof ModelChoice>

const sameRef = (a: ModelRef, b: ModelRef): boolean => a.provider === b.provider && a.id === b.id

export function snapshotOf(controls: Controls): ControlsSnapshot {
  const current = controls.model.current
  return {
    model: current,
    choice: current === null ? null : (controls.model.choices.find((choice) => sameRef(choice.ref, current)) ?? null),
    thinking: controls.thinking,
    planMode: controls.planMode,
    goal: controls.goal,
    goalSnapshot: controls.goalSnapshot ?? null,
    context: controls.context,
  }
}

export function parseSnapshot(text: string | null): ControlsSnapshot | null {
  if (text === null) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = ControlsSnapshot.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function controlsFromSnapshot(snapshot: ControlsSnapshot, draft: Controls, posture: Posture): Controls {
  const current = snapshot.model
  const offered = draft.model.choices
  const missing: ModelChoice | null =
    current === null || offered.some((choice) => sameRef(choice.ref, current))
      ? null
      : (snapshot.choice ?? { ref: current, label: current.id, reasoning: true, images: true })
  return {
    model: { current, choices: missing === null ? [...offered] : [missing, ...offered] },
    thinking: snapshot.thinking,
    posture,
    planMode: snapshot.planMode,
    goal: snapshot.goal,
    goalSnapshot: snapshot.goalSnapshot,
    available: draft.available,
    context: snapshot.context,
  }
}
