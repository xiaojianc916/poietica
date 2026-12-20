import { loadSlashCommands } from '@oh-my-pi/pi-coding-agent/extensibility/slash-commands'
import { executeAcpBuiltinSlashCommand } from '@oh-my-pi/pi-coding-agent/slash-commands/acp-builtins'
import {
  type AvailableCommandsSession,
  buildAvailableSlashCommands,
} from '@oh-my-pi/pi-coding-agent/slash-commands/available-commands'
import { parseSlashCommand } from '@oh-my-pi/pi-coding-agent/slash-commands/helpers/parse'
import type { SlashCommandRuntime } from '@oh-my-pi/pi-coding-agent/slash-commands/types'
import type { CommandCatalogOptions, SlashCommand } from '@poietica/runtime-protocol'
import { builtinDescriptionOf, builtinHintOf, builtinRankOf } from './command-text'

const HOST_BLOCKED: Readonly<Record<string, readonly string[] | null>> = Object.freeze({
  move: null,
  wt: null,
  worktree: null,
  stats: null,
  trace: null,
  session: ['delete'],
  pin: null,
})

const NEEDS_HISTORY: ReadonlySet<string> = new Set([
  'compact',
  'handoff',
  'shake',
  'retry',
  'rename',
  'fresh',
  'export',
  'dump',
  'share',
])

type OmpCommandSession = SlashCommandRuntime['session'] & AvailableCommandsSession

export function compactionActionOf(command: {
  readonly name: string
  readonly source: SlashCommand['source']
}): 'context-full' | 'handoff' | null {
  if (command.source !== 'builtin') return null
  if (command.name === 'compact') return 'context-full'
  if (command.name === 'handoff') return 'handoff'
  return null
}

export async function resolveSlashCommand(
  session: unknown,
  text: string,
): Promise<{ readonly name: string; readonly source: SlashCommand['source'] } | null> {
  const parsed = parseSlashCommand(text.trim())
  if (parsed === null) return null
  const blocked = HOST_BLOCKED[parsed.name]
  if (blocked === null) return null
  if (blocked !== undefined) {
    const verb = parsed.args.split(/\s+/)[0] ?? ''
    if (blocked.includes(verb)) return null
  }
  const commands = await listSlashCommands(session)
  const hit = commands.find((command) => command.name === parsed.name || command.aliases.includes(parsed.name))
  return hit === undefined ? null : { name: hit.name, source: hit.source }
}

export async function listSlashCommands(session: unknown): Promise<readonly SlashCommand[]> {
  const live = session as OmpCommandSession
  const bundled = new Set(
    live.customCommands.filter((loaded) => loaded.source === 'bundled').map((loaded) => loaded.command.name),
  )
  const commands = await buildAvailableSlashCommands(live, (cwd) =>
    loadBundledAware(cwd, live.effectiveExtensionRoots, bundled),
  )
  return foldCommands(commands, bundled)
}

async function loadBundledAware(
  cwd: string,
  extensionRoots: AvailableCommandsSession['effectiveExtensionRoots'],
  bundled: Set<string>,
): Promise<Awaited<ReturnType<typeof loadSlashCommands>>> {
  const files = await loadSlashCommands({ cwd, ...(extensionRoots === undefined ? {} : { extensionRoots }) })
  for (const file of files) {
    if (file.source === 'bundled') bundled.add(file.name)
  }
  return files
}

export async function listCommandCatalog(
  cwd: string | null,
  options?: CommandCatalogOptions,
): Promise<readonly SlashCommand[]> {
  const bare: AvailableCommandsSession = {
    customCommands: [],
    skills: [],
    setSlashCommands: () => undefined,
    sessionManager: { getCwd: () => cwd ?? '' },
    isSpotlightCompactionAvailable: () => false,
  }
  const bundled = new Set<string>()
  const commands = await buildAvailableSlashCommands(bare, (dir) =>
    cwd === null ? Promise.resolve([]) : loadBundledAware(dir, undefined, bundled),
  )
  const folded = foldCommands(commands, bundled)
  if (options?.history === true) return folded
  return folded.filter((command) => command.source !== 'builtin' || !NEEDS_HISTORY.has(command.name))
}

type OmpAvailableCommand = Awaited<ReturnType<typeof buildAvailableSlashCommands>>[number]

function foldCommands(commands: readonly OmpAvailableCommand[], bundled: ReadonlySet<string>): SlashCommand[] {
  const out: SlashCommand[] = []
  for (const command of commands) {
    if (command.source === 'skill') continue
    if (HOST_BLOCKED[command.name] === null) continue
    out.push(foldCommand(command, bundled.has(command.name) ? 'builtin' : command.source))
  }
  const builtins = out.filter((command) => command.source === 'builtin')
  builtins.sort((a, b) => builtinRankOf(a.name) - builtinRankOf(b.name))
  return [...builtins, ...out.filter((command) => command.source !== 'builtin')]
}

function foldCommand(command: OmpAvailableCommand, source: SlashCommand['source']): SlashCommand {
  const blockedVerbs = new Set(HOST_BLOCKED[command.name] ?? [])
  const builtin = source === 'builtin'
  const description = command.description ?? null
  const hint = command.input?.hint ?? null
  return {
    name: command.name,
    aliases: [...(command.aliases ?? [])],
    description: builtin ? builtinDescriptionOf(command.name, description) : description,
    hint: builtin ? builtinHintOf(command.name, hint) : hint,
    source,
    subcommands: (command.subcommands ?? [])
      .filter((sub) => !blockedVerbs.has(sub.name))
      .map((sub) => ({ name: sub.name, description: sub.description ?? null })),
  }
}

export interface BuiltinCommandHooks {
  readonly signal: AbortSignal
  readonly output: (text: string) => void
  readonly configChanged: () => void
  readonly commandsChanged: () => void
}

export async function runBuiltinCommand(
  session: unknown,
  text: string,
  hooks: BuiltinCommandHooks,
): Promise<
  | { readonly kind: 'unhandled' }
  | { readonly kind: 'local' }
  | { readonly kind: 'turn' }
  | { readonly kind: 'prompt'; readonly text: string }
> {
  const live = session as OmpCommandSession
  const runtime: SlashCommandRuntime = {
    session: live,
    sessionManager: live.sessionManager,
    settings: live.settings,
    cwd: live.sessionManager.getCwd(),
    signal: hooks.signal,
    output: (chunk) => hooks.output(chunk),
    refreshCommands: () => hooks.commandsChanged(),
    reloadPlugins: async () => {
      await live.refreshSkillsAndCommands()
      hooks.commandsChanged()
    },
    notifyTitleChanged: () => undefined,
    notifyConfigChanged: () => hooks.configChanged(),
  }
  const result = await executeAcpBuiltinSlashCommand(text.trim(), runtime)
  if (result === false) return { kind: 'unhandled' }
  if ('prompt' in result) return { kind: 'prompt', text: result.prompt }
  return result.agentInvoked === true ? { kind: 'turn' } : { kind: 'local' }
}
