import { composeContracts } from '@poietica/contract-kit'
import { featureContracts } from './contracts.generated'
export const appContract = composeContracts(...featureContracts)

export { contractSnapshot } from '@poietica/contract-kit'
export { PROTOCOL_VERSION } from './version'
