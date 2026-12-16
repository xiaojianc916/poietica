import type { SecretCipher } from '@poietica/feature-secrets/vault'
import { NativeCrypto } from 'poietica-native'

/** Windows DPAPI 经 poietica-native 暴露的加密：替代 Electron safeStorage。 */
export const dpapiCipher: SecretCipher = {
  available: () => NativeCrypto.available(),
  encrypt: (plain) => NativeCrypto.encrypt(plain),
  decrypt: (cipher) => NativeCrypto.decrypt(cipher),
}
