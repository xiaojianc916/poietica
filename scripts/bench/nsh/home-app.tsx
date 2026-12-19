import { Home } from '@poietica/feature-conversation/ui'
import { mount } from 'nsh'

function noop(): void {}

const WORKSPACES = [{ id: 'ws-0', name: 'poietica' }]
const SKILLS = [{ name: 'review', description: '代码审查', enabled: true }]
const MCP = [{ name: 'filesystem' }]

function BenchHome() {
  return (
    <Home
      providerConfigured={[true]}
      providersReady={true}
      workspaceName="poietica"
      workspaces={WORKSPACES}
      activeWorkspaceId="ws-0"
      controls={() => []}
      controlsPending={() => false}
      branch={() => 'feat/nsh-native'}
      branches={() => ['main', 'feat/nsh-native']}
      skills={() => SKILLS}
      mcpServers={() => MCP}
      onSelectControl={noop}
      onSelectWorkspace={noop}
      onAddWorkspace={noop}
      onSelectBranch={noop}
      onCreateBranch={noop}
      onOpenSettings={noop}
      onSend={noop}
      autoTour={() => false}
      followPointer={() => false}
    />
  )
}

mount(BenchHome)
