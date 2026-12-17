import { defineServiceToken } from '@poietica/foundation'
import type {
  Checkpoint,
  CheckpointChangedPathsParams,
  CheckpointCreateParams,
  CheckpointDiffParams,
  CheckpointRestoreParams,
  CheckpointRestoreResult,
} from '../contract/entities'

export const CHECKPOINT_TURN_START_LABEL = '轮次开始'
export const CHECKPOINT_TURN_END_LABEL = '轮次结束'
export const CHECKPOINT_STEP_LABEL = '步骤结束'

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
  create(input: CheckpointCreateParams): Promise<Checkpoint>
  list(workspaceRoot: string, limit?: number): Promise<Checkpoint[]>
  diffPaths(input: CheckpointDiffParams): Promise<string[]>
  diffNumstat(input: CheckpointDiffParams): Promise<CheckpointNumstat[]>
  changedPaths(input: CheckpointChangedPathsParams): Promise<string[]>
  readFile(input: CheckpointReadFileParams): Promise<string | null>
  restore(input: CheckpointRestoreParams): Promise<CheckpointRestoreResult>
}

export const CheckpointServiceToken = defineServiceToken<CheckpointService>('checkpoints', 'CheckpointService')
