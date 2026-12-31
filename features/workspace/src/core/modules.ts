import type { CoreModule } from '@poietica/core-kernel'
import checkpointsModule from './checkpoints'
import filesModule from './files'
import workspacesModule from './workspaces'

export { checkpointsModule, filesModule, workspacesModule }

export const workspaceCoreModules: readonly CoreModule[] = [workspacesModule, filesModule, checkpointsModule]
