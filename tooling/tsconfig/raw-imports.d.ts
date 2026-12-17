// 通配符模块声明由 biome 插件 tooling/checks/wildcard-modules.grit 看着：只放行本文件与 css-imports.d.ts。

declare module '*?raw' {
  const text: string
  export default text
}
