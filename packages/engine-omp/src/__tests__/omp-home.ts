import { type DataLayout, dataLayout } from '@poietica/runtime-layout'

const root = process.env.POIETICA_TEST_DATA_ROOT
if (!root) {
  throw new Error('omp 测试隔离没有生效：请在仓库根目录运行 bun test（preload 只登记在根 bunfig.toml）')
}

export const testLayout: DataLayout = dataLayout(root)
