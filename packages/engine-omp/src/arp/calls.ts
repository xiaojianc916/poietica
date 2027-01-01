import type {
  AgentEngine,
  CommandCatalogOptions,
  DraftControlInit,
  EngineSession,
  PageOptions,
  QueueSnapshot,
} from '@poietica/runtime/contract'
import {
  type ArpEngineCallMethod,
  type ArpSessionCallMethod,
  arpEngineCallSchemas,
  arpSessionCallSchemas,
} from '@poietica/runtime/contract'
import type { z } from 'zod'

export interface ArpCallEntry<Target> {
  readonly params: z.ZodType
  readonly result: z.ZodType
  readonly invoke: (target: Target, args: readonly unknown[]) => unknown
}

function entry<Target, TParams extends z.ZodType>(
  schema: { readonly params: TParams; readonly result: z.ZodType },
  invoke: (target: Target, args: z.output<TParams>) => unknown,
): ArpCallEntry<Target> {
  return {
    params: schema.params,
    result: schema.result,
    invoke: (target, args) => invoke(target, args as z.output<TParams>),
  }
}

function queueModesOf(modes: {
  readonly steer?: 'all' | 'one-at-a-time' | undefined
  readonly followUp?: 'all' | 'one-at-a-time' | undefined
}): Partial<QueueSnapshot['modes']> {
  return {
    ...(modes.steer === undefined ? {} : { steer: modes.steer }),
    ...(modes.followUp === undefined ? {} : { followUp: modes.followUp }),
  }
}

function pageOptionsOf(
  options: { readonly throughTurnId?: string | undefined } | null | undefined,
): PageOptions | undefined {
  if (options === null || options === undefined || options.throughTurnId === undefined) return undefined
  return { throughTurnId: options.throughTurnId }
}

function draftInitOf(
  init:
    | {
        readonly model?: { readonly provider: string; readonly id: string } | null | undefined
        readonly thinking?: string | null | undefined
        readonly posture?: 'ask' | 'auto-edit' | 'full-access' | undefined
        readonly hidden?: readonly string[] | undefined
      }
    | null
    | undefined,
): DraftControlInit | undefined {
  if (init === null || init === undefined) return undefined
  return {
    ...(init.model === undefined ? {} : { model: init.model }),
    ...(init.thinking === undefined ? {} : { thinking: init.thinking }),
    ...(init.posture === undefined ? {} : { posture: init.posture }),
    ...(init.hidden === undefined ? {} : { hidden: init.hidden }),
  }
}

function commandOptionsOf(
  options: { readonly history?: boolean | undefined } | null | undefined,
): CommandCatalogOptions | undefined {
  if (options === null || options === undefined || options.history === undefined) return undefined
  return { history: options.history }
}

export const arpSessionCallDispatch = {
  submit: entry(arpSessionCallSchemas.submit, async (session, [input]) => {
    await session.submit(input)
    return {}
  }),
  cancel: entry(arpSessionCallSchemas.cancel, async (session) => {
    await session.cancel()
    return {}
  }),
  withdraw: entry(arpSessionCallSchemas.withdraw, async (session, [queueItemId]) => ({
    queue: await session.withdraw(queueItemId),
  })),
  moveQueued: entry(arpSessionCallSchemas.moveQueued, async (session, [queueItemId, deliverAs]) => {
    await session.moveQueued(queueItemId, deliverAs)
    return {}
  }),
  setQueueModes: entry(arpSessionCallSchemas.setQueueModes, async (session, [modes]) => ({
    queue: await session.setQueueModes(queueModesOf(modes)),
  })),
  setModel: entry(arpSessionCallSchemas.setModel, async (session, [model]) => {
    await session.setModel(model)
    return {}
  }),
  setThinking: entry(arpSessionCallSchemas.setThinking, async (session, [level]) => ({
    controls: await session.setThinking(level),
  })),
  setPosture: entry(arpSessionCallSchemas.setPosture, async (session, [posture]) => ({
    controls: await session.setPosture(posture),
  })),
  setPlanMode: entry(arpSessionCallSchemas.setPlanMode, async (session, [enabled]) => {
    await session.setPlanMode(enabled)
    return {}
  }),
  setGoal: entry(arpSessionCallSchemas.setGoal, async (session, [goal]) => {
    await session.setGoal(goal)
    return {}
  }),
  pauseGoal: entry(arpSessionCallSchemas.pauseGoal, async (session) => {
    await session.pauseGoal()
    return {}
  }),
  resumeGoal: entry(arpSessionCallSchemas.resumeGoal, async (session) => {
    await session.resumeGoal()
    return {}
  }),
  rename: entry(arpSessionCallSchemas.rename, async (session, [title]) => {
    await session.rename(title)
    return {}
  }),
  commands: entry(arpSessionCallSchemas.commands, (session) => session.commands()),
  runCommand: entry(arpSessionCallSchemas.runCommand, async (session, [text]) => {
    await session.runCommand(text)
    return {}
  }),
  respond: entry(arpSessionCallSchemas.respond, async (session, [interactionId, answer]) => ({
    interactions: await session.respond(interactionId, answer),
  })),
  page: entry(arpSessionCallSchemas.page, (session, [agentId, beforeTurnId, options]) =>
    session.page(agentId, beforeTurnId, pageOptionsOf(options)),
  ),
  cancelSubagent: entry(arpSessionCallSchemas.cancelSubagent, (session, [agentId]) => session.cancelSubagent(agentId)),
  steerSubagent: entry(arpSessionCallSchemas.steerSubagent, async (session, [agentId, text]) => {
    await session.steerSubagent(agentId, text)
    return {}
  }),
  cancelBackgroundTask: entry(arpSessionCallSchemas.cancelBackgroundTask, (session, [taskId]) =>
    session.cancelBackgroundTask(taskId),
  ),
  askSide: entry(arpSessionCallSchemas.askSide, (session, [question, topicId]) => session.askSide(question, topicId)),
  cancelSide: entry(arpSessionCallSchemas.cancelSide, (session, [topicId]) => session.cancelSide(topicId)),
  sideTopics: entry(arpSessionCallSchemas.sideTopics, (session) => session.sideTopics()),
} satisfies Record<ArpSessionCallMethod, ArpCallEntry<EngineSession>>

export const arpEngineCallDispatch = {
  draftControls: entry(arpEngineCallSchemas.draftControls, (engine, [init]) => engine.draftControls(draftInitOf(init))),
  commandCatalog: entry(arpEngineCallSchemas.commandCatalog, (engine, [cwd, options]) =>
    engine.commandCatalog(cwd, commandOptionsOf(options)),
  ),
  freezeTools: entry(arpEngineCallSchemas.freezeTools, (engine) => {
    engine.freezeTools()
    return {}
  }),
  'sessionFiles.exists': entry(arpEngineCallSchemas['sessionFiles.exists'], (engine, [sessionFile]) =>
    engine.sessionFiles.exists(sessionFile),
  ),
  'sessionFiles.readPage': entry(
    arpEngineCallSchemas['sessionFiles.readPage'],
    (engine, [sessionFile, agentId, beforeTurnId, options]) =>
      engine.sessionFiles.readPage(sessionFile, agentId, beforeTurnId, pageOptionsOf(options)),
  ),
  'sessionFiles.sideTopics': entry(arpEngineCallSchemas['sessionFiles.sideTopics'], (engine, [sessionFile]) =>
    engine.sessionFiles.sideTopics(sessionFile),
  ),
  'sessionFiles.fork': entry(arpEngineCallSchemas['sessionFiles.fork'], (engine, [sessionFile, keepTurns, title]) =>
    engine.sessionFiles.fork(sessionFile, keepTurns ?? undefined, title ?? undefined),
  ),
  'sessionFiles.rename': entry(arpEngineCallSchemas['sessionFiles.rename'], async (engine, [sessionFile, title]) => {
    await engine.sessionFiles.rename(sessionFile, title)
    return {}
  }),
  'sessionFiles.delete': entry(arpEngineCallSchemas['sessionFiles.delete'], async (engine, [sessionFile]) => {
    await engine.sessionFiles.delete(sessionFile)
    return {}
  }),
  'sessionFiles.exportHtml': entry(
    arpEngineCallSchemas['sessionFiles.exportHtml'],
    async (engine, [sessionFile, outFile]) => {
      await engine.sessionFiles.exportHtml(sessionFile, outFile)
      return {}
    },
  ),
  'sessionFiles.exportMarkdown': entry(arpEngineCallSchemas['sessionFiles.exportMarkdown'], (engine, [sessionFile]) =>
    engine.sessionFiles.exportMarkdown(sessionFile),
  ),
  'sessionFiles.share': entry(arpEngineCallSchemas['sessionFiles.share'], (engine, [sessionFile]) =>
    engine.sessionFiles.share(sessionFile),
  ),
  'sessionFiles.collectGarbage': entry(arpEngineCallSchemas['sessionFiles.collectGarbage'], (engine) =>
    engine.sessionFiles.collectGarbage(),
  ),
  'models.providers': entry(arpEngineCallSchemas['models.providers'], (engine) => engine.models.providers()),
  'models.models': entry(arpEngineCallSchemas['models.models'], (engine) => engine.models.models()),
  'models.setApiKey': entry(arpEngineCallSchemas['models.setApiKey'], async (engine, [provider, key]) => {
    await engine.models.setApiKey(provider, key)
    return {}
  }),
  'models.loadApiKeys': entry(arpEngineCallSchemas['models.loadApiKeys'], async (engine, [entries]) => {
    await engine.models.loadApiKeys(entries)
    return {}
  }),
  'models.clearApiKey': entry(arpEngineCallSchemas['models.clearApiKey'], async (engine, [provider]) => {
    await engine.models.clearApiKey(provider)
    return {}
  }),
  'models.storedApiKeys': entry(arpEngineCallSchemas['models.storedApiKeys'], (engine) =>
    engine.models.storedApiKeys(),
  ),
  'models.loginProviders': entry(arpEngineCallSchemas['models.loginProviders'], (engine) =>
    engine.models.loginProviders(),
  ),
  'models.logout': entry(arpEngineCallSchemas['models.logout'], async (engine, [provider]) => {
    await engine.models.logout(provider)
    return {}
  }),
  'models.setModelEnabled': entry(arpEngineCallSchemas['models.setModelEnabled'], async (engine, [ref, enabled]) => {
    await engine.models.setModelEnabled(ref, enabled)
    return {}
  }),
  'models.defaultModel': entry(arpEngineCallSchemas['models.defaultModel'], (engine) => engine.models.defaultModel()),
  'models.defaultSelection': entry(arpEngineCallSchemas['models.defaultSelection'], (engine) =>
    engine.models.defaultSelection(),
  ),
  'models.setDefaultModel': entry(arpEngineCallSchemas['models.setDefaultModel'], async (engine, [ref, thinking]) => {
    await engine.models.setDefaultModel(ref, thinking)
    return {}
  }),
  'models.defaultThinking': entry(arpEngineCallSchemas['models.defaultThinking'], (engine) =>
    engine.models.defaultThinking(),
  ),
  'models.setDefaultThinking': entry(arpEngineCallSchemas['models.setDefaultThinking'], async (engine, [level]) => {
    await engine.models.setDefaultThinking(level)
    return {}
  }),
  'models.modelRoles': entry(arpEngineCallSchemas['models.modelRoles'], (engine) => engine.models.modelRoles()),
  'models.setModelRole': entry(arpEngineCallSchemas['models.setModelRole'], async (engine, [role, selector]) => {
    await engine.models.setModelRole(role, selector)
    return {}
  }),
  'models.upsertCustomProvider': entry(arpEngineCallSchemas['models.upsertCustomProvider'], async (engine, [def]) => {
    await engine.models.upsertCustomProvider(def)
    return {}
  }),
  'models.removeCustomProvider': entry(arpEngineCallSchemas['models.removeCustomProvider'], async (engine, [id]) => {
    await engine.models.removeCustomProvider(id)
    return {}
  }),
  'settings.catalog': entry(arpEngineCallSchemas['settings.catalog'], (engine) => engine.settings.catalog()),
  'settings.set': entry(arpEngineCallSchemas['settings.set'], async (engine, [settingPath, value]) => {
    await engine.settings.set(settingPath, value)
    return {}
  }),
  'settings.reset': entry(arpEngineCallSchemas['settings.reset'], async (engine, [settingPath]) => {
    await engine.settings.reset(settingPath)
    return {}
  }),
  'settings.injectSecret': entry(
    arpEngineCallSchemas['settings.injectSecret'],
    async (engine, [settingPath, value]) => {
      await engine.settings.injectSecret(settingPath, value)
      return {}
    },
  ),
  'settings.capabilities': entry(arpEngineCallSchemas['settings.capabilities'], (engine) =>
    engine.settings.capabilities(),
  ),
  'settings.setCapability': entry(arpEngineCallSchemas['settings.setCapability'], async (engine, [name, enabled]) => {
    await engine.settings.setCapability(name, enabled)
    return {}
  }),
  'settings.getPythonInterpreter': entry(arpEngineCallSchemas['settings.getPythonInterpreter'], (engine) =>
    engine.settings.getPythonInterpreter(),
  ),
  'settings.setPythonInterpreter': entry(
    arpEngineCallSchemas['settings.setPythonInterpreter'],
    async (engine, [exePath]) => {
      await engine.settings.setPythonInterpreter(exePath)
      return {}
    },
  ),
  'skills.list': entry(arpEngineCallSchemas['skills.list'], (engine, [cwd]) => engine.skills.list(cwd)),
  'skills.setEnabled': entry(arpEngineCallSchemas['skills.setEnabled'], async (engine, [id, enabled]) => {
    await engine.skills.setEnabled(id, enabled)
    return {}
  }),
  'skills.installFromDirectory': entry(arpEngineCallSchemas['skills.installFromDirectory'], (engine, [dir]) =>
    engine.skills.installFromDirectory(dir),
  ),
  'skills.installFromZip': entry(arpEngineCallSchemas['skills.installFromZip'], (engine, [zipFile]) =>
    engine.skills.installFromZip(zipFile),
  ),
  'skills.forget': entry(arpEngineCallSchemas['skills.forget'], async (engine, [id]) => {
    await engine.skills.forget(id)
    return {}
  }),
  'skills.read': entry(arpEngineCallSchemas['skills.read'], (engine, [id]) => engine.skills.read(id)),
  'mcp.list': entry(arpEngineCallSchemas['mcp.list'], (engine) => engine.mcp.list()),
  'mcp.upsert': entry(arpEngineCallSchemas['mcp.upsert'], async (engine, [server]) => {
    await engine.mcp.upsert(server)
    return {}
  }),
  'mcp.remove': entry(arpEngineCallSchemas['mcp.remove'], async (engine, [name]) => {
    await engine.mcp.remove(name)
    return {}
  }),
  'mcp.status': entry(arpEngineCallSchemas['mcp.status'], (engine) => engine.mcp.status()),
  'mcp.catalog': entry(arpEngineCallSchemas['mcp.catalog'], (engine, [query]) => engine.mcp.catalog(query)),
  'plugins.list': entry(arpEngineCallSchemas['plugins.list'], (engine) => engine.plugins.list()),
  'plugins.marketplace': entry(arpEngineCallSchemas['plugins.marketplace'], (engine, [query]) =>
    engine.plugins.marketplace(query),
  ),
  'plugins.discover': entry(arpEngineCallSchemas['plugins.discover'], (engine, [refresh]) =>
    engine.plugins.discover(refresh),
  ),
  'plugins.marketplaces': entry(arpEngineCallSchemas['plugins.marketplaces'], (engine) =>
    engine.plugins.marketplaces(),
  ),
  'plugins.addMarketplace': entry(arpEngineCallSchemas['plugins.addMarketplace'], (engine, [source]) =>
    engine.plugins.addMarketplace(source),
  ),
  'plugins.refreshMarketplace': entry(arpEngineCallSchemas['plugins.refreshMarketplace'], (engine, [name]) =>
    engine.plugins.refreshMarketplace(name),
  ),
  'plugins.install': entry(arpEngineCallSchemas['plugins.install'], (engine, [id]) => engine.plugins.install(id)),
  'plugins.uninstall': entry(arpEngineCallSchemas['plugins.uninstall'], async (engine, [id]) => {
    await engine.plugins.uninstall(id)
    return {}
  }),
  'plugins.setEnabled': entry(arpEngineCallSchemas['plugins.setEnabled'], async (engine, [id, enabled]) => {
    await engine.plugins.setEnabled(id, enabled)
    return {}
  }),
} satisfies Record<ArpEngineCallMethod, ArpCallEntry<AgentEngine>>
