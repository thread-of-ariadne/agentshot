# Capture the window's own pixels without desktop overlays. Output is packed BGRA,
# at a constant frame rate, with the first frame's wall clock on stderr.
param([long]$Handle, [int]$X, [int]$Y, [int]$Width, [int]$Height, [double]$Fps, [string]$Stop)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WindowCapture {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect bounds);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  // Avoid a PowerShell interop call on every scanline of every frame.
  public static void Copy(IntPtr src, int stride, byte[] dest, int row, int height) {
    if (stride == row) {
      Marshal.Copy(src, dest, 0, row * height);
      return;
    }
    for (int i = 0; i < height; i++)
      Marshal.Copy(IntPtr.Add(src, i * stride), dest, i * row, row);
  }
  public static bool Blank(byte[] b) {
    for (int i = 0; i < b.Length; i += 4) if ((b[i] | b[i+1] | b[i+2]) != 0) return false;
    return true;
  }
}
'@
[void][WindowCapture]::SetThreadDpiAwarenessContext([IntPtr](-4))
function Get-Bounds {
  $r = New-Object WindowCapture+Rect
  if (![WindowCapture]::GetWindowRect($Handle, [ref]$r) -or [WindowCapture]::IsIconic($Handle)) {
    throw 'Window closed or minimized during isolated recording'
  }
  return $r
}
$r = Get-Bounds
# PrintWindow includes the invisible resize margins, unlike the DWM frame used for pointer positions.
$rect = [System.Drawing.Rectangle]::new(($X - $r.Left), ($Y - $r.Top), $Width, $Height)
$bmp = [System.Drawing.Bitmap]::new(($r.Right - $r.Left), ($r.Bottom - $r.Top))
$g = [System.Drawing.Graphics]::FromImage($bmp)
$out = [Console]::OpenStandardOutput()
$buf = [byte[]]::new($Width * $Height * 4)
$next = 0
try {
  while (!(Test-Path -LiteralPath $Stop)) {
    $bounds = Get-Bounds
    if ($bounds.Left -ne $r.Left -or $bounds.Top -ne $r.Top -or $bounds.Right -ne $r.Right -or $bounds.Bottom -ne $r.Bottom) {
      throw 'Keep the window in place and at its initial size while recording'
    }
    $dc = $g.GetHdc()
    try {
      if (![WindowCapture]::PrintWindow($Handle, $dc, 2)) { throw 'PrintWindow failed for this app' }
    } finally { $g.ReleaseHdc($dc) }
    $data = $bmp.LockBits($rect, 'ReadOnly', 'Format32bppArgb')
    try {
      [WindowCapture]::Copy($data.Scan0, $data.Stride, $buf, ($Width * 4), $Height)
    } finally { $bmp.UnlockBits($data) }
    if ($next -eq 0) {
      if ([WindowCapture]::Blank($buf)) { throw 'App returned a black window. Try a browser capture or a visible window without --isolated.' }
      $clock = [Diagnostics.Stopwatch]::StartNew()
      [Console]::Error.WriteLine("ready,$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())")
    }
    # Keep time if PrintWindow is slower than the requested frame rate.
    $last = [Math]::Round($clock.Elapsed.TotalSeconds * $Fps)
    do {
      $out.Write($buf, 0, $buf.Length)
      $next++
    } while ($next -le $last)
    $ms = [int](1000 * $next / $Fps - $clock.Elapsed.TotalMilliseconds)
    if ($ms -gt 0) { Start-Sleep -Milliseconds $ms }
  }
} finally { $g.Dispose(); $bmp.Dispose(); $out.Close() }
