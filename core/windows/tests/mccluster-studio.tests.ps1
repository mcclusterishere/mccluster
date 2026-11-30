#Requires -Version 5.1
<#
Pester-free tests for core\windows\mccluster-studio.ps1 (its pure helpers). Run anywhere with PowerShell:

  pwsh -NoProfile -NonInteractive -File core/windows/tests/mccluster-studio.tests.ps1

The setup script is dot-sourced with MCCLUSTER_STUDIO_PS_LIBRARY=1, so nothing installs or registers.
Exit code 0 means every check passed.
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$scriptPath = Join-Path (Split-Path -Parent $here) 'mccluster-studio.ps1'
$repoRoot = (Resolve-Path (Join-Path $here '..' | Join-Path -ChildPath '..' | Join-Path -ChildPath '..')).Path
$env:MCCLUSTER_STUDIO_PS_LIBRARY = '1'
. $scriptPath

$script:Passed = 0
$script:Failed = 0
function Assert-Equal {
  param($Expected, $Actual, [string]$Name)
  if ("$Expected" -ceq "$Actual") { $script:Passed++; Write-Output ('ok   ' + $Name) }
  else { $script:Failed++; Write-Output ('FAIL ' + $Name + ': expected <' + "$Expected" + '> got <' + "$Actual" + '>') }
}
function Assert-Throws {
  param([scriptblock]$Block, [string]$Name)
  try { & $Block; $script:Failed++; Write-Output ('FAIL ' + $Name + ': did not throw') }
  catch { $script:Passed++; Write-Output ('ok   ' + $Name) }
}

# Paths
$p = Get-StudioPaths -StateRoot 'C:\ProgramData\mccluster-node'
Assert-Equal ([System.IO.Path]::Combine('C:\ProgramData\mccluster-node', 'studio', 'studio.json')) $p.Config 'config lives under <StateRoot>\studio'
Assert-Equal 'blender.exe' ([System.IO.Path]::GetFileName($p.Blender)) 'blender path ends in blender.exe'
Assert-Equal 'rife-v4.6' ([System.IO.Path]::GetFileName($p.RifeModel)) 'RIFE model folder is rife-v4.6'

# Pinned downloads are all https and carry a 64-hex SHA-256
foreach ($item in $script:StudioPinned) {
  Assert-Equal $true ($item.Url.StartsWith('https://')) ('{0} downloads over https' -f $item.Name)
  Assert-Equal $true ($item.Sha256 -match '^[0-9A-F]{64}$') ('{0} has a pinned SHA-256' -f $item.Name)
}

# Blender checksum file parsing
$shaText = "1111111111111111111111111111111111111111111111111111111111111111  blender-5.2.1-linux-x64.tar.xz`n" +
  "abcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd  blender-5.2.1-windows-x64.zip`n"
Assert-Equal 'ABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD' (Get-StudioBlenderSha -ShaText $shaText -Version '5.2.1') 'reads the Windows zip line'
Assert-Throws { Get-StudioBlenderSha -ShaText 'nothing here' -Version '5.2.1' } 'no Windows line is an error'

# Manifest merge: added once, existing entries kept
$fragment = Get-Content ([System.IO.Path]::Combine($repoRoot, 'core', 'node-manifests', 'studio-capability.json')) -Raw
$template = Get-Content ([System.IO.Path]::Combine($repoRoot, 'core', 'node-manifests', 'owner-windows-gpu.json')) -Raw
$merged = Merge-StudioManifest -ManifestJson $template -FragmentJson $fragment
$m = $merged | ConvertFrom-Json
$before = @(($template | ConvertFrom-Json).capabilities).Count
Assert-Equal ($before + 1) (@($m.capabilities).Count) 'studio entry added to the node manifest'
Assert-Equal 'http://127.0.0.1:4792/execute' (@($m.capabilities | Where-Object { $_.implementation -eq 'studio.episode.local' })[0].executor.url) 'executor stays on loopback 4792'
$twice = Merge-StudioManifest -ManifestJson $merged -FragmentJson $fragment | ConvertFrom-Json
Assert-Equal ($before + 1) (@($twice.capabilities).Count) 'merging twice adds nothing'
$fresh = Merge-StudioManifest -ManifestJson '' -FragmentJson $fragment | ConvertFrom-Json
Assert-Equal 1 (@($fresh.capabilities).Count) 'no manifest yet gives a manifest with the studio entry'

# Launchers refuse cmd metacharacters
$launcher = Get-StudioLauncherText -Kind 'executor' -RepoPath 'C:\src\mccluster' -ConfigPath 'C:\ProgramData\mccluster-node\studio\studio.json' -LogPath 'C:\ProgramData\mccluster-node\logs\studio.log'
Assert-Equal $true ($launcher -match 'node src\\compute\\studio-executor\.mjs') 'executor launcher runs the studio executor'
Assert-Equal $true ($launcher -match 'set MCCLUSTER_STUDIO_EXECUTOR_PORT=4792') 'launcher pins the port'
$nightlyText = Get-StudioLauncherText -Kind 'nightly' -RepoPath 'C:\src\mccluster' -ConfigPath 'C:\x\studio.json' -LogPath 'C:\x\n.log' -Until '06:30'
Assert-Equal $true ($nightlyText -match 'queue run --until 06:30') 'nightly launcher stops at -Until'
Assert-Throws { Get-StudioLauncherText -Kind 'executor' -RepoPath 'C:\src & calc' -ConfigPath 'C:\x' -LogPath 'C:\y' } 'an & in a path is refused'
Assert-Throws { Get-StudioLauncherText -Kind 'nightly' -RepoPath 'C:\src' -ConfigPath 'C:\x' -LogPath 'C:\y' -Until 'later' } 'a bad -Until is refused'

# studio.json
$cfg = Get-StudioConfigObject -Paths $p -FfmpegPath 'C:\ff\ffmpeg.exe' -FfprobePath 'C:\ff\ffprobe.exe' -WorkDir 'D:\McCluster Studio'
Assert-Equal 'hp' $cfg.role 'config role is hp'
Assert-Equal 'eevee' $cfg.engine 'the laptop renders with Eevee'
Assert-Equal 'kokoro system silent' ($cfg.tts -join ' ') 'voice engines in order'

Write-Output ('{0} passed, {1} failed' -f $script:Passed, $script:Failed)
if ($script:Failed -gt 0) { exit 1 }
