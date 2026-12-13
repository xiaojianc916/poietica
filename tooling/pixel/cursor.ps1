Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PixelCursor {
  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int x, int y);
}
'@
[PixelCursor]::SetCursorPos(0, 0) | Out-Null
