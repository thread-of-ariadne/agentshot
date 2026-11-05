# OCR of images with Windows.Media.Ocr (built into Windows 10/11). Runs in Windows PowerShell 5.1,
# which still projects WinRT types; lib/ocr.mjs passes this script as -EncodedCommand. OCR_LIST names a file
# with one image path per line. Prints one JSON line per image:
# {"file": ..., "lines": [{"text": ..., "words": [[x, y, w, h, "word"], ...]}]} in image pixels.
# Every installed recognizer language runs; duplicate lines from several languages are all kept.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $null = $task.Wait(); $task.Result }
$engines = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($_) } | Where-Object { $_ })
foreach ($path in [System.IO.File]::ReadAllLines($env:OCR_LIST)) {
  if (-not $path) { continue }
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $lines = New-Object System.Collections.ArrayList
    foreach ($engine in $engines) {
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      foreach ($line in $result.Lines) {
        $words = New-Object System.Collections.ArrayList
        foreach ($w in @($line.Words)) {
          $r = $w.BoundingRect
          $null = $words.Add(@([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height, $w.Text))
        }
        $null = $lines.Add(@{ text = $line.Text; lang = $engine.RecognizerLanguage.LanguageTag; words = $words })
      }
    }
    $stream.Dispose()
    @{ file = [string]$path; lines = $lines } | ConvertTo-Json -Depth 6 -Compress
  } catch {
    @{ file = [string]$path; lines = @(); error = $_.Exception.Message } | ConvertTo-Json -Compress
  }
}
