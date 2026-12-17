import type { SecretCipher } from '@poietica/feature-secrets/vault'
import { NativeCrypto } from 'poietica-native'

export const dpapiCipher: SecretCipher = {
  available: () => NativeCrypto.available(),
  encrypt: (plain) => NativeCrypto.encrypt(plain),
  decrypt: (cipher) => NativeCrypto.decrypt(cipher),
}
