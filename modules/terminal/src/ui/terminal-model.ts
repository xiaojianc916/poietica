export const TERMINAL_LABEL = '终端'

export interface TerminalTabState {
  readonly id: string
  readonly programTitle: string
}

export interface TerminalTab {
  readonly id: string
  readonly title: string
  readonly programTitle: string
}

export function terminalTabTitle(index: number, count: number): string {
  return count > 1 ? `${TERMINAL_LABEL} ${String(index + 1)}` : TERMINAL_LABEL
}

export function terminalTabsOf(states: readonly TerminalTabState[]): readonly TerminalTab[] {
  return states.map((state, index) => ({
    id: state.id,
    title: terminalTabTitle(index, states.length),
    programTitle: state.programTitle,
  }))
}

export function terminalNeighborId(ids: readonly string[], closingId: string): string | null {
  const index = ids.indexOf(closingId)
  if (index === -1) return null
  return ids[index + 1] ?? ids[index - 1] ?? null
}
