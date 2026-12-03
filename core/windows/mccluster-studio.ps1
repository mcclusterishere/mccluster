#Requires -Version 5.1
<#
.SYNOPSIS
McCluster Studio setup for the Windows laptop: one script, nothing happens unless you pass a switch.

.DESCRIPTION
Runbook: docs/control-plane/STUDIO.md. Every tool is free and runs on this machine; nothing here
signs in anywhere or uses a cloud service.

  -Report    (default) Reads only. Shows which studio tools are installed, where, and what is missing.
  -Install   Downloads and installs, in this order (each step is skipped when already there):
               1. FFmpeg (winget Gyan.FFmpeg)              encodes, joins, captions
               2. Python 3.12 (winget Python.Python.3.12)  runs the voice model
               3. Blender 5.2.1 LTS (download.blender.org, checked against Blender's own .sha256)
               4. Real-ESRGAN ncnn Vulkan 20220424          720p -> 1080p sharpening on the GPU
               5. RIFE ncnn Vulkan 20221029 (rife-v4.6)     12 fps -> 24 fps smoothing on the GPU
               6. Kokoro voice model v1.0 (int8) + voices   character voices on the CPU
               7. Python venv with kokoro-onnx 0.6.1 and soundfile 0.14.0 (pypi.org)
             then writes <StateRoot>\studio\studio.json, which tells the studio where each tool is.
             Steps 4-6 are checked against SHA-256 values pinned below; a mismatch stops the install.
             winget's --accept-package-agreements accepts FFmpeg's and Python's licence terms.
  -Enable    Lets this machine take studio work from the McCluster network: adds the
             video.generate/studio.episode.local entry (core\node-manifests\studio-capability.json) to
             <StateRoot>\capabilities.json, writes the studio.cmd launcher and registers the scheduled
             task "McCluster Node Studio" (loopback executor on 127.0.0.1:4793), then restarts the node
             agent so it publishes the new entry. Run it again after mccluster-node.ps1 -Install, which
             rewrites capabilities.json.
  -Nightly   Registers "McCluster Studio Nightly": every day at -At (default 01:00) it works through
             the studio queue until -Until (default 07:00).
  -Bench     Times one short shot and writes <StateRoot>\studio\measured-studio.json.

-WhatIf shows every step and changes nothing. Run in PowerShell as administrator.
Tests: core\windows\tests\mccluster-studio.tests.ps1 (MCCLUSTER_STUDIO_PS_LIBRARY=1 loads only the functions).
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [switch]$Report,
  [switch]$Install,
  [switch]$Enable,
  [switch]$Nightly,
  [switch]$Bench,
  [string]$RepoPath,
  [string]$StateRoot,
  [string]$WorkDir,
  [string]$At = '01:00',
  [string]$Until = '07:00'
)

# ---- pinned sources ----------------------------------------------------------------------------
$script:StudioBlenderVersion = '5.2.1'
$script:StudioBlenderBase = 'https://download.blender.org/release/Blender5.2'
$script:StudioPinned = @(
  [pscustomobject]@{ Key = 'realesrgan'; Name = 'Real-ESRGAN 20220424'; File = 'realesrgan.zip'; Bytes = 45474481
    Url = 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip'
    Sha256 = 'ABC02804E17982A3BE33675E4D471E91EA374E65B70167ABC09E31ACB412802D' },
  [pscustomobject]@{ Key = 'rife'; Name = 'RIFE 20221029'; File = 'rife.zip'; Bytes = 431540241
    Url = 'https://github.com/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-windows.zip'
    Sha256 = 'D8E4D772D26CD8006EF0AD0BC82EB191B53C68677D1AE2F42506D74CBBBEA606' },
  [pscustomobject]@{ Key = 'kokoro_model'; Name = 'Kokoro model v1.0 int8'; File = 'kokoro-v1.0.int8.onnx'; Bytes = 92361271
    Url = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx'
    Sha256 = '6E742170D309016E5891A994E1CE1559C702A2CCD0075E67EF7157974F6406CB' },
  [pscustomobject]@{ Key = 'kokoro_voices'; Name = 'Kokoro voices v1.0'; File = 'voices-v1.0.bin'; Bytes = 28214398
    Url = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin'
    Sha256 = 'BCA610B8308E8D99F32E6FE4197E7EC01679264EFED0CAC9140FE9C29F1FBF7D' }
)
$script:StudioPipPackages = @('kokoro-onnx==0.6.1', 'soundfile==0.14.0')
$script:StudioPort = 4793
$script:StudioTaskName = 'McCluster Node Studio'
$script:StudioNightlyTaskName = 'McCluster Studio Nightly'
$script:StudioAgentTaskName = 'McCluster Node Agent'
$script:StudioImplementation = 'studio.episode.local'
$script:StudioUnsafePattern = '[&|<>^"%!]'

# ---- pure helpers (tested) ---------------------------------------------------------------------
function Get-StudioPaths {
  param([string]$StateRoot)
  $studio = [System.IO.Path]::Combine($StateRoot, 'studio')
  $tools = [System.IO.Path]::Combine($studio, 'tools')
  $rife = [System.IO.Path]::Combine($tools, 'rife-ncnn-vulkan-20221029-windows')
  $esrgan = [System.IO.Path]::Combine($tools, 'realesrgan')
  $kokoro = [System.IO.Path]::Combine($studio, 'models', 'kokoro')
  return [pscustomobject]@{
    Studio = $studio
    Tools = $tools
    Downloads = [System.IO.Path]::Combine($studio, 'downloads')
    Config = [System.IO.Path]::Combine($studio, 'studio.json')
    Blender = [System.IO.Path]::Combine($tools, ('blender-{0}-windows-x64' -f $script:StudioBlenderVersion), 'blender.exe')
    RealEsrgan = [System.IO.Path]::Combine($esrgan, 'realesrgan-ncnn-vulkan.exe')
    RealEsrganDir = $esrgan
    RealEsrganModels = [System.IO.Path]::Combine($esrgan, 'models')
    Rife = [System.IO.Path]::Combine($rife, 'rife-ncnn-vulkan.exe')
    RifeModel = [System.IO.Path]::Combine($rife, 'rife-v4.6')
    KokoroDir = $kokoro
    KokoroModel = [System.IO.Path]::Combine($kokoro, 'kokoro-v1.0.int8.onnx')
    KokoroVoices = [System.IO.Path]::Combine($kokoro, 'voices-v1.0.bin')
    Venv = [System.IO.Path]::Combine($studio, 'venv')
    VenvPython = [System.IO.Path]::Combine($studio, 'venv', 'Scripts', 'python.exe')
    Launcher = [System.IO.Path]::Combine($StateRoot, 'studio.cmd')
    NightlyLauncher = [System.IO.Path]::Combine($StateRoot, 'studio-nightly.cmd')
    Logs = [System.IO.Path]::Combine($StateRoot, 'logs')
    Manifest = [System.IO.Path]::Combine($StateRoot, 'capabilities.json')
  }
}

function Get-StudioBlenderSha {
  # The line for the Windows zip in blender.org's blender-<version>.sha256 file.
  param([string]$ShaText, [string]$Version)
  $name = 'blender-{0}-windows-x64.zip' -f $Version
  foreach ($line in ($ShaText -split "`r?`n")) {
    $parts = $line.Trim() -split '\s+'
    if ($parts.Count -ge 2 -and $parts[1].TrimStart('*') -eq $name -and $parts[0] -match '^[0-9a-fA-F]{64}$') { return $parts[0].ToUpperInvariant() }
  }
  throw ('no checksum for {0} in Blender''s checksum file' -f $name)
}

function Get-StudioConfigObject {
  param($Paths, [string]$FfmpegPath, [string]$FfprobePath, [string]$WorkDir)
  $tools = [ordered]@{
    blender = $Paths.Blender
    ffmpeg = $FfmpegPath
    ffprobe = $FfprobePath
    realesrgan = $Paths.RealEsrgan
    realesrgan_models = $Paths.RealEsrganModels
    rife = $Paths.Rife
    rife_model = $Paths.RifeModel
    kokoro_python = $Paths.VenvPython
    kokoro_model = $Paths.KokoroModel
    kokoro_voices = $Paths.KokoroVoices
  }
  return [ordered]@{
    role = 'hp'
    engine = 'eevee'
    encoder = 'auto'
    work_dir = $WorkDir
    assets_dir = [System.IO.Path]::Combine($WorkDir, 'assets')
    tts = @('kokoro', 'system', 'silent')
    tools = $tools
  }
}

function Merge-StudioManifest {
  # Adds the studio entry to a capabilities.json text (or a fresh manifest); unchanged when present.
  param([string]$ManifestJson, [string]$FragmentJson)
  $fragment = $FragmentJson | ConvertFrom-Json
  $entry = @($fragment.capabilities)[0]
  if ([string]::IsNullOrWhiteSpace($ManifestJson)) {
    $manifest = [pscustomobject]@{ max_leases = 1; labels = [pscustomobject]@{}; capabilities = @() }
  } else {
    $manifest = $ManifestJson | ConvertFrom-Json
  }
  $present = @($manifest.capabilities | Where-Object { $_.implementation -eq $entry.implementation })
  if ($present.Count -gt 0) { return ($manifest | ConvertTo-Json -Depth 32) }
  $manifest.capabilities = @($manifest.capabilities) + @($entry)
  return ($manifest | ConvertTo-Json -Depth 32)
}

function Test-StudioSafeValue {
  param([string]$Value)
  return -not ($Value -match $script:StudioUnsafePattern) -and ($Value -eq $Value.Trim())
}

function Get-StudioLauncherText {
  # cmd.exe runs these from a startup task, so no value may carry a cmd metacharacter.
  param([string]$Kind, [string]$RepoPath, [string]$ConfigPath, [string]$LogPath, [string]$Until = '07:00')
  foreach ($v in @($RepoPath, $ConfigPath, $LogPath, $Until)) {
    if (-not (Test-StudioSafeValue $v)) { throw ('launcher value "{0}" contains a cmd metacharacter or an edge space' -f $v) }
  }
  if ($Until -notmatch '^\d{1,2}:\d{2}$') { throw '-Until wants a time like 07:00' }
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('@echo off')
  $lines.Add('rem Generated by core\windows\mccluster-studio.ps1. Re-run it to regenerate.')
  $lines.Add(('set MCCLUSTER_STUDIO_CONFIG={0}' -f $ConfigPath))
  $lines.Add(('set MCCLUSTER_STUDIO_EXECUTOR_PORT={0}' -f $script:StudioPort))
  $lines.Add(('cd /d "{0}"' -f [System.IO.Path]::Combine($RepoPath, 'core')))
  if ($Kind -eq 'nightly') { $lines.Add(('node src\studio\cli.mjs queue run --until {0} >> "{1}" 2>&1' -f $Until, $LogPath)) }
  else { $lines.Add(('node src\compute\studio-executor.mjs >> "{0}" 2>&1' -f $LogPath)) }
  return (($lines -join "`r`n") + "`r`n")
}

function Get-StudioStateRoot {
  param([string]$StateRoot)
  if ($StateRoot) { return $StateRoot }
  if ($env:MCCLUSTER_NODE_STATE_ROOT) { return $env:MCCLUSTER_NODE_STATE_ROOT }
  $base = $env:ProgramData
  if (-not $base) { $base = 'C:\ProgramData' }
  return [System.IO.Path]::Combine($base, 'mccluster-node')
}

function Get-StudioRepoPath {
  param([string]$RepoPath)
  if ($RepoPath) { return (Resolve-Path $RepoPath).Path }
  # core\windows\mccluster-studio.ps1 -> repository root
  return (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}

if ($env:MCCLUSTER_STUDIO_PS_LIBRARY -eq '1') { return }

# ---- actions ----------------------------------------------------------------------------------
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Get-StudioStateRoot $StateRoot
$repo = Get-StudioRepoPath $RepoPath
$paths = Get-StudioPaths $root
if (-not $WorkDir) { $WorkDir = [System.IO.Path]::Combine([Environment]::GetFolderPath('MyVideos'), 'McCluster Studio') }
if (-not ($Install -or $Enable -or $Nightly -or $Bench)) { $Report = $true }

function Update-StudioPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Find-StudioCommand {
  param([string]$Name)
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { return $cmd.Source }
  return $null
}

function Find-StudioPython312 {
  $py = Find-StudioCommand 'py'
  if ($py) {
    $exe = & $py -3.12 -c 'import sys; print(sys.executable)' 2>$null
    if ($LASTEXITCODE -eq 0 -and $exe) { return $exe.Trim() }
  }
  $local = [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'Python', 'Python312', 'python.exe')
  if (Test-Path $local) { return $local }
  return $null
}

function Save-StudioPinned {
  param($Item, [string]$Target)
  if ((Test-Path $Target) -and ((Get-FileHash $Target -Algorithm SHA256).Hash -eq $Item.Sha256)) { return }
  Write-Host ('  downloading {0} ({1:N1} MB)' -f $Item.Name, ($Item.Bytes / 1MB))
  Invoke-WebRequest -Uri $Item.Url -OutFile $Target -UseBasicParsing
  $hash = (Get-FileHash $Target -Algorithm SHA256).Hash
  if ($hash -ne $Item.Sha256) { Remove-Item $Target -Force; throw ('checksum mismatch for {0}: got {1}' -f $Item.Name, $hash) }
}

function Invoke-StudioReport {
  Write-Host '=== MCCLUSTER STUDIO REPORT ==='
  Write-Host ('state root: {0}' -f $root)
  Write-Host ('repository: {0}' -f $repo)
  $rows = @(
    @('FFmpeg', (Find-StudioCommand 'ffmpeg')), @('Python 3.12', (Find-StudioPython312)), @('Blender', $paths.Blender),
    @('Real-ESRGAN', $paths.RealEsrgan), @('RIFE', $paths.Rife), @('RIFE model', $paths.RifeModel),
    @('Kokoro model', $paths.KokoroModel), @('Kokoro voices', $paths.KokoroVoices), @('Voice venv', $paths.VenvPython), @('studio.json', $paths.Config)
  )
  foreach ($row in $rows) {
    $ok = $row[1] -and (Test-Path $row[1])
    $state = 'missing'
    if ($ok) { $state = 'ok     ' }
    Write-Host ('  {0} {1,-14} {2}' -f $state, $row[0], $row[1])
  }
  $task = Get-ScheduledTask -TaskName $script:StudioTaskName -ErrorAction SilentlyContinue
  $taskState = 'not registered'
  if ($task) { $taskState = [string]$task.State }
  Write-Host ('  task "{0}": {1}' -f $script:StudioTaskName, $taskState)
  try {
    $ready = Invoke-RestMethod -Uri ('http://127.0.0.1:{0}/ready' -f $script:StudioPort) -TimeoutSec 3
    Write-Host ('  executor 127.0.0.1:{0}: ready {1}' -f $script:StudioPort, $ready.ready)
  } catch { Write-Host ('  executor 127.0.0.1:{0}: not answering' -f $script:StudioPort) }
  Write-Host '=== END REPORT ==='
}

function Invoke-StudioInstall {
  $winget = Find-StudioCommand 'winget'
  foreach ($dir in @($paths.Studio, $paths.Tools, $paths.Downloads, $paths.KokoroDir, $paths.Logs)) {
    if ($PSCmdlet.ShouldProcess($dir, 'create folder')) { New-Item -ItemType Directory -Force $dir | Out-Null }
  }

  Write-Host '1. FFmpeg'
  if (-not (Find-StudioCommand 'ffmpeg')) {
    if (-not $winget) { throw 'winget is not available; install "App Installer" from the Microsoft Store, then run this again' }
    if ($PSCmdlet.ShouldProcess('Gyan.FFmpeg', 'winget install')) {
      & $winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
      Update-StudioPath
    }
  } else { Write-Host '  already installed' }

  Write-Host '2. Python 3.12'
  if (-not (Find-StudioPython312)) {
    if (-not $winget) { throw 'winget is not available; install "App Installer" from the Microsoft Store, then run this again' }
    if ($PSCmdlet.ShouldProcess('Python.Python.3.12', 'winget install')) {
      & $winget install --id Python.Python.3.12 -e --accept-package-agreements --accept-source-agreements
      Update-StudioPath
    }
  } else { Write-Host '  already installed' }

  Write-Host ('3. Blender {0}' -f $script:StudioBlenderVersion)
  if (-not (Test-Path $paths.Blender)) {
    if ($PSCmdlet.ShouldProcess($script:StudioBlenderBase, 'download and unpack Blender')) {
      $shaFile = [System.IO.Path]::Combine($paths.Downloads, 'blender.sha256')
      Invoke-WebRequest -Uri ('{0}/blender-{1}.sha256' -f $script:StudioBlenderBase, $script:StudioBlenderVersion) -OutFile $shaFile -UseBasicParsing
      $item = [pscustomobject]@{ Name = ('Blender {0}' -f $script:StudioBlenderVersion); Bytes = 400MB
        Url = ('{0}/blender-{1}-windows-x64.zip' -f $script:StudioBlenderBase, $script:StudioBlenderVersion)
        Sha256 = (Get-StudioBlenderSha -ShaText (Get-Content $shaFile -Raw) -Version $script:StudioBlenderVersion) }
      $zip = [System.IO.Path]::Combine($paths.Downloads, 'blender.zip')
      Save-StudioPinned $item $zip
      Expand-Archive -Path $zip -DestinationPath $paths.Tools -Force
    }
  } else { Write-Host '  already installed' }

  Write-Host '4. Real-ESRGAN'
  if (-not (Test-Path $paths.RealEsrgan)) {
    if ($PSCmdlet.ShouldProcess('Real-ESRGAN', 'download and unpack')) {
      $zip = [System.IO.Path]::Combine($paths.Downloads, 'realesrgan.zip')
      Save-StudioPinned ($script:StudioPinned | Where-Object Key -eq 'realesrgan') $zip
      Expand-Archive -Path $zip -DestinationPath $paths.RealEsrganDir -Force
    }
  } else { Write-Host '  already installed' }

  Write-Host '5. RIFE'
  if (-not (Test-Path $paths.Rife)) {
    if ($PSCmdlet.ShouldProcess('RIFE', 'download and unpack')) {
      $zip = [System.IO.Path]::Combine($paths.Downloads, 'rife.zip')
      Save-StudioPinned ($script:StudioPinned | Where-Object Key -eq 'rife') $zip
      Expand-Archive -Path $zip -DestinationPath $paths.Tools -Force
    }
  } else { Write-Host '  already installed' }

  Write-Host '6. Kokoro voice model'
  foreach ($key in @('kokoro_model', 'kokoro_voices')) {
    $item = $script:StudioPinned | Where-Object Key -eq $key
    $target = [System.IO.Path]::Combine($paths.KokoroDir, $item.File)
    if ($PSCmdlet.ShouldProcess($item.Name, 'download')) { Save-StudioPinned $item $target }
  }

  Write-Host '7. Voice environment'
  if (-not (Test-Path $paths.VenvPython)) {
    $python = Find-StudioPython312
    if (-not $python -and -not $WhatIfPreference) { throw 'Python 3.12 was not found after step 2; open a new administrator PowerShell and run -Install again' }
    if ($PSCmdlet.ShouldProcess($paths.Venv, 'create Python venv')) { & $python -m venv $paths.Venv }
  }
  if ($PSCmdlet.ShouldProcess(($script:StudioPipPackages -join ' '), 'pip install')) {
    $packages = $script:StudioPipPackages
    & $paths.VenvPython -m pip install --disable-pip-version-check $packages
    if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }
  }

  Write-Host '8. studio.json'
  $ffmpeg = Find-StudioCommand 'ffmpeg'
  $ffprobe = Find-StudioCommand 'ffprobe'
  $config = Get-StudioConfigObject -Paths $paths -FfmpegPath $ffmpeg -FfprobePath $ffprobe -WorkDir $WorkDir
  if ($PSCmdlet.ShouldProcess($paths.Config, 'write')) {
    New-Item -ItemType Directory -Force $WorkDir, $config.assets_dir | Out-Null
    ($config | ConvertTo-Json -Depth 8) | Set-Content -Path $paths.Config -Encoding UTF8
  }

  Write-Host '9. Checks'
  if (-not $WhatIfPreference) {
    & $paths.Blender --version | Select-Object -First 1
    $amf = (& $ffmpeg -hide_banner -encoders 2>$null | Select-String 'h264_amf')
    if ($amf) { Write-Host '  FFmpeg has the AMD encoder (h264_amf); the studio tests it before use' } else { Write-Host '  no AMD encoder in this FFmpeg; libx264 will be used' }
    $sample = [System.IO.Path]::Combine($paths.RealEsrganDir, 'input.jpg')
    if (Test-Path $sample) {
      & $paths.RealEsrgan -i $sample -o ([System.IO.Path]::Combine($env:TEMP, 'studio-sharpen-test.png')) -n realesr-animevideov3 -s 2 | Out-Null
      if ($LASTEXITCODE -eq 0) { Write-Host '  Real-ESRGAN ran on the GPU' } else { Write-Host '  Real-ESRGAN could not run (the studio falls back to plain scaling)' }
    }
    & $paths.VenvPython -c "import kokoro_onnx, soundfile; print('  voice packages load')"
    Push-Location ([System.IO.Path]::Combine($repo, 'core'))
    try { $env:MCCLUSTER_STUDIO_CONFIG = $paths.Config; & node src\studio\cli.mjs doctor } finally { Pop-Location }
    if ($PSCmdlet.ShouldProcess($paths.Downloads, 'remove downloads')) { Remove-Item $paths.Downloads -Recurse -Force -ErrorAction SilentlyContinue }
  }
  Write-Host 'Installed. Try: cd core; $env:MCCLUSTER_STUDIO_CONFIG = "<StateRoot>\studio\studio.json"; node src\studio\cli.mjs demo'
}

function Register-StudioTask {
  param([string]$Name, [string]$Launcher, $Triggers, [switch]$NoTimeLimit)
  $userId = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c "{0}"' -f $Launcher)
  $principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType S4U -RunLevel Limited
  $limit = New-TimeSpan -Hours 8
  if ($NoTimeLimit) { $limit = [TimeSpan]::Zero }
  $settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit $limit -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $Name -Action $action -Trigger $Triggers -Principal $principal -Settings $settings -Force | Out-Null
}

function Invoke-StudioEnable {
  if (-not (Test-Path $paths.Config)) { throw ('{0} is missing; run -Install first' -f $paths.Config) }
  $fragment = Get-Content ([System.IO.Path]::Combine($repo, 'core', 'node-manifests', 'studio-capability.json')) -Raw
  $current = ''
  if (Test-Path $paths.Manifest) { $current = Get-Content $paths.Manifest -Raw }
  $merged = Merge-StudioManifest -ManifestJson $current -FragmentJson $fragment
  if ($PSCmdlet.ShouldProcess($paths.Manifest, ('add video.generate/{0}' -f $script:StudioImplementation))) { $merged | Set-Content -Path $paths.Manifest -Encoding UTF8 }
  $log = [System.IO.Path]::Combine($paths.Logs, 'studio.log')
  $text = Get-StudioLauncherText -Kind 'executor' -RepoPath $repo -ConfigPath $paths.Config -LogPath $log
  if ($PSCmdlet.ShouldProcess($paths.Launcher, 'write launcher')) {
    New-Item -ItemType Directory -Force $paths.Logs | Out-Null
    [System.IO.File]::WriteAllText($paths.Launcher, $text, (New-Object System.Text.UTF8Encoding($false)))
  }
  if ($PSCmdlet.ShouldProcess($script:StudioTaskName, 'register and start scheduled task')) {
    $userId = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    Register-StudioTask -Name $script:StudioTaskName -Launcher $paths.Launcher -Triggers @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -AtLogOn -User $userId)) -NoTimeLimit
    Start-ScheduledTask -TaskName $script:StudioTaskName
  }
  $agent = Get-ScheduledTask -TaskName $script:StudioAgentTaskName -ErrorAction SilentlyContinue
  if ($agent -and $PSCmdlet.ShouldProcess($script:StudioAgentTaskName, 'restart so it publishes the studio entry')) {
    Stop-ScheduledTask -TaskName $script:StudioAgentTaskName
    Start-ScheduledTask -TaskName $script:StudioAgentTaskName
  }
  Write-Host ('Enabled: video.generate/{0} on 127.0.0.1:{1}' -f $script:StudioImplementation, $script:StudioPort)
}

function Invoke-StudioNightly {
  if (-not (Test-Path $paths.Config)) { throw ('{0} is missing; run -Install first' -f $paths.Config) }
  if ($At -notmatch '^\d{1,2}:\d{2}$') { throw '-At wants a time like 01:00' }
  $log = [System.IO.Path]::Combine($paths.Logs, 'studio-nightly.log')
  $text = Get-StudioLauncherText -Kind 'nightly' -RepoPath $repo -ConfigPath $paths.Config -LogPath $log -Until $Until
  if ($PSCmdlet.ShouldProcess($paths.NightlyLauncher, 'write launcher')) {
    New-Item -ItemType Directory -Force $paths.Logs | Out-Null
    [System.IO.File]::WriteAllText($paths.NightlyLauncher, $text, (New-Object System.Text.UTF8Encoding($false)))
  }
  if ($PSCmdlet.ShouldProcess($script:StudioNightlyTaskName, ('register daily at {0}, stopping new jobs at {1}' -f $At, $Until))) {
    Register-StudioTask -Name $script:StudioNightlyTaskName -Launcher $paths.NightlyLauncher -Triggers @(New-ScheduledTaskTrigger -Daily -At $At)
  }
  Write-Host ('Nightly queue: every day at {0} until {1}. Add work with: node src\studio\cli.mjs queue add <episode.json>' -f $At, $Until)
}

function Invoke-StudioBench {
  Push-Location ([System.IO.Path]::Combine($repo, 'core'))
  try { $env:MCCLUSTER_STUDIO_CONFIG = $paths.Config; & node src\studio\cli.mjs bench } finally { Pop-Location }
}

if ($Report) { Invoke-StudioReport }
if ($Install) { Invoke-StudioInstall }
if ($Enable) { Invoke-StudioEnable }
if ($Nightly) { Invoke-StudioNightly }
if ($Bench) { Invoke-StudioBench }
