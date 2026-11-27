# Record 16kHz/16bit/mono wav with the built-in Windows winmm API. No network, no upload.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\record-wav.ps1 [output path]
# NOTE: keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less UTF-8 as GBK).
param([string]$Out = "$PSScriptRoot\..\samples\sample1.wav")

Add-Type -TypeDefinition @"
using System; using System.Text; using System.Runtime.InteropServices;
public class Mci {
  [DllImport("winmm.dll", CharSet=CharSet.Auto)]
  public static extern int mciSendString(string cmd, StringBuilder ret, int len, IntPtr cb);
}
"@

function Send-Mci([string]$cmd) {
  $sb = New-Object System.Text.StringBuilder 256
  $e = [Mci]::mciSendString($cmd, $sb, 256, [IntPtr]::Zero)
  if ($e -ne 0) { throw "MCI command failed (code $e): $cmd  (microphone unavailable, busy, or blocked by Windows privacy settings?)" }
}

$dir = Split-Path $Out
New-Item -ItemType Directory -Force $dir | Out-Null
$Out = [System.IO.Path]::GetFullPath($Out)
if (Test-Path $Out) { Remove-Item $Out -Force }

Send-Mci "open new Type waveaudio Alias rec"
Send-Mci "set rec time format ms bitspersample 16 channels 1 samplespersec 16000 alignment 2 bytespersec 32000"
Send-Mci "record rec"
Read-Host "RECORDING... speak now, press Enter to stop"
Send-Mci "stop rec"
Send-Mci "save rec `"$Out`""
Send-Mci "close rec"

$f = Get-Item $Out
$sec = [math]::Round(($f.Length - 44) / 32000, 1)
$kb = [math]::Round($f.Length / 1KB)
Write-Host "Saved: $($f.FullName)  size: $kb KB  duration: $sec s"
