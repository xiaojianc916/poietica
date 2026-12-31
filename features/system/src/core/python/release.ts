import { windowsExecutable } from '@poietica/foundation/platform'
import { PYTHON_INSTALLER_SHA256 } from './release.generated'

export const PYTHON_VERSION = '3.15.2'
export const MIN_PYTHON_VERSION = '3.11.0'
export const PYTHON_INSTALLER = windowsExecutable(`python-${PYTHON_VERSION}-amd64`)
export { PYTHON_INSTALLER_SHA256 }
export const PYTHON_DOWNLOAD_URLS: readonly string[] = [
  `https://registry.npmmirror.com/-/binary/python/${PYTHON_VERSION}/${PYTHON_INSTALLER}`,
  `https://www.python.org/ftp/python/${PYTHON_VERSION}/${PYTHON_INSTALLER}`,
]
export const DOWNLOAD_TIMEOUT_MS = 600_000
export const INSTALL_TIMEOUT_MS = 900_000
