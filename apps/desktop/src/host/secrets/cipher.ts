import { NativeCrypto } from 'poietica-native'
import type { SecretCipher } from './vault'

export const dpapiCipher: SecretCipher = {
  available: () => NativeCrypto.available(),
  encrypt: (plain) => NativeCrypto.encrypt(plain),
  decrypt: (cipher) => NativeCrypto.decrypt(cipher),
}
