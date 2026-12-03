import { lastResort } from '@poietica/foundation'
import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  featureId: string
  children: ReactNode
}
interface State {
  error: Error | null
}

/** 一个功能的组件崩溃只影响它自己的区域；兜底界面样式由 workbench 的 [data-feature-error] 规则提供。 */
export class FeatureErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    /* 功能组件崩溃是兜底路径，日志系统可能一起坏了：走日志不可用时的最后通道。 */
    lastResort(`[${this.props.featureId}] 组件错误：${error.message}`, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.error === null) return this.props.children
    return (
      <div data-feature-error={this.props.featureId} role="alert">
        <svg
          aria-hidden="true"
          data-feature-error-icon=""
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.75}
          viewBox="0 0 24 24"
        >
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </svg>
        <p data-feature-error-title>无法打开该页面</p>
        <pre data-feature-error-detail>
          {`“${this.props.featureId}” 渲染失败：${this.state.error.message || '未知错误'}`}
        </pre>
        <button data-feature-error-action="" type="button" onClick={() => this.setState({ error: null })}>
          <svg
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.75}
            viewBox="0 0 24 24"
          >
            <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
            <path d="M8 16H3v5" />
          </svg>
          重新加载
        </button>
      </div>
    )
  }
}
