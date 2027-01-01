import type { Interaction } from '@poietica/runtime/contract'
import type { PendingInteraction } from '../../contract/conversation'

function kindOf(interaction: Interaction): PendingInteraction {
  switch (interaction.kind) {
    case 'approval':
      return 'approval'
    case 'plan':
      return 'plan'
    case 'question':
    case 'select':
    case 'input':
    case 'confirm':
      return 'question'
  }
}

const RANK: Record<PendingInteraction, number> = { approval: 0, plan: 1, question: 2 }

export function pendingInteractionOf(interactions: readonly Interaction[]): PendingInteraction | null {
  let found: PendingInteraction | null = null
  for (const interaction of interactions) {
    const kind = kindOf(interaction)
    if (found === null || RANK[kind] < RANK[found]) found = kind
  }
  return found
}
