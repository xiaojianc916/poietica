# @poietica/protocol

全应用契约汇总：`appContract`（`composeContracts` 的产物，system 契约自动并入）与 `PROTOCOL_VERSION`。功能契约由 `tooling/assembly/contracts.ts` 汇总生成到 `src/contracts.generated.ts`。

契约快照（`src/__tests__/contract.snapshot.json`）固定契约形状，任何改动都会在测试与代码审查中暴露。

**版本规则**：任何契约形状变化都要提升 `PROTOCOL_VERSION`，并运行 `bun run protocol:snapshot` 重新生成快照；客户端、Core 与 Runtime 总是一起发布，版本号只用来发现安装损坏或忘了重建 Core。

见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
