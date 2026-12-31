import { defineServiceToken } from '@poietica/core-kernel/services'
import type {
  Checkpoint,
  CheckpointChangedPathsParams,
  CheckpointCreateParams,
  CheckpointDiffParams,
  CheckpointListParams,
  CheckpointRestoreParams,
  CheckpointRestoreResult,
  CheckpointTurnSpansParams,
} from '../../contract/checkpoints/entities'

export interface CheckpointCreateInput extends CheckpointCreateParams {
  readonly startId?: string
}

export interface CheckpointTurnSpan {
  readonly turn: number
  readonly start: Checkpoint
  readonly end: Checkpoint
}

export interface CheckpointNumstat {
  readonly path: string
  readonly added: number
  readonly removed: number
  readonly binary: boolean
}

export interface CheckpointReadFileParams {
  readonly workspaceRoot: string
  readonly checkpoint: string
  readonly path: string
}

export interface CheckpointService {
  create(input: CheckpointCreateInput): Promise<Checkpoint | null>
  list(input: CheckpointListParams): Promise<Checkpoint[]>
  turnSpans(input: CheckpointTurnSpansParams): Promise<CheckpointTurnSpan[]>
  diffPaths(input: CheckpointDiffParams): Promise<string[]>
  diffNumstat(input: CheckpointDiffParams): Promise<CheckpointNumstat[]>
  changedPaths(input: CheckpointChangedPathsParams): Promise<string[]>
  readFile(input: CheckpointReadFileParams): Promise<string | null>
  restore(input: CheckpointRestoreParams): Promise<CheckpointRestoreResult>
}

export const CheckpointServiceToken = defineServiceToken<CheckpointService>('checkpoints', 'CheckpointService')
