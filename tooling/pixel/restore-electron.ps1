param(
  [int]$Port = 9333
)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PixelWindow {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
}
'@

$pattern = "remote-debugging-port=$Port"
$main = Get-CimInstance Win32_Process |
  Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -like "*$pattern*" -and $_.CommandLine -notlike '*--type=*' } |
  Select-Object -First 1

if (-not $main) {
  Write-Error "electron main process for port $Port not found"
  exit 1
}

$process = Get-Process -Id $main.ProcessId
for ($i = 0; $i -lt 20 -and $process.MainWindowHandle -eq 0; $i += 1) {
  Start-Sleep -Milliseconds 100
  $process.Refresh()
}

$handle = $process.MainWindowHandle
if ($handle -eq 0) {
  Write-Error "window handle not found"
  exit 1
}

[PixelWindow]::ShowWindowAsync($handle, 9) | Out-Null
# SWP_NOZORDER | SWP_NOACTIVATE：放到 (50,50)，避免物理指针落在窗口上引发 :hover
[PixelWindow]::SetWindowPos($handle, [IntPtr]::Zero, 50, 50, 1920, 1200, 0x0014) | Out-Null
[PixelWindow]::SetCursorPos(0, 0) | Out-Null
Write-Output "pid=$($main.ProcessId) hwnd=$handle"
