# One command on Prime:
#   .\run.ps1 -Video takes\take.webm -Script scripts\demo.txt [-Preset poc-420] [-Track commercial|research]
#             [-Character prim3-hitman] [-Seconds 4] [-Engine eevee|workbench|cycles] [-FaceReconObj head.obj] [-SaveBlend]
[CmdletBinding(PositionalBinding=$false)]
param([Parameter(Mandatory=$true)][string]$Video, [string]$Script = "", [string]$Preset = "", [string]$Track = "",
      [string]$Character = "", [double]$Seconds = 0, [string]$Engine = "", [string]$FaceReconObj = "", [switch]$SaveBlend)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = "$root\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "$env:LOCALAPPDATA\McCluster\StudioPython\Scripts\python.exe" }
$a = @('-m','us.run','--video',$Video)
if ($Script) { $a += @('--script',$Script) }; if ($Preset) { $a += @('--preset',$Preset) }; if ($Track) { $a += @('--track',$Track) }
if ($Character) { $a += @('--character',$Character) }; if ($Seconds -gt 0) { $a += @('--seconds',"$Seconds") }
if ($Engine) { $a += @('--engine',$Engine) }; if ($FaceReconObj) { $a += @('--face-recon-obj',$FaceReconObj) }; if ($SaveBlend) { $a += '--save-blend' }
Push-Location $root; try { & $py @a; exit $LASTEXITCODE } finally { Pop-Location }
