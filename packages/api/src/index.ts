import { composeContracts } from '@poietica/rpc/contract'
import { featureContracts } from './contracts'
export const appContract = composeContracts(...featureContracts)

export { contractSnapshot } from '@poietica/rpc/contract'
export { PROTOCOL_VERSION } from './version'
