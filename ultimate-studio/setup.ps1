# One-time setup on Prime (Windows). Installs only into this folder; touches nothing else.
#   - Rhubarb Lip Sync 1.14.0 (MIT) -> tools\rhubarb\
#   - copies MediaPipe face_landmarker.task (Apache-2.0) from Claude's StudioModels if present -> models\
# Python: uses Claude's Studio Python (has mediapipe, av, numpy) read-only. If it is missing, makes .venv here.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
New-Item -ItemType Directory -Force "$root\tools","$root\models","$root\takes","$root\renders" | Out-Null
if (-not (Test-Path "$root\tools\rhubarb\rhubarb.exe")) {
  $zip = "$root\tools\rhubarb.zip"
  Invoke-WebRequest -UseBasicParsing 'https://github.com/DanielSWolf/rhubarb-lip-sync/releases/download/v1.14.0/Rhubarb-Lip-Sync-1.14.0-Windows.zip' -OutFile $zip
  Expand-Archive $zip "$root\tools\rhubarb-x" -Force
  Move-Item (Get-ChildItem "$root\tools\rhubarb-x" -Directory | Select -First 1).FullName "$root\tools\rhubarb"
  Remove-Item $zip, "$root\tools\rhubarb-x" -Recurse -Force
}
$fm = "$env:LOCALAPPDATA\McCluster\StudioModels\face-landmarker\face_landmarker.task"
if (-not (Test-Path "$root\models\face_landmarker.task")) {
  if (Test-Path $fm) { Copy-Item $fm "$root\models\face_landmarker.task" }
  else { Invoke-WebRequest -UseBasicParsing 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task' -OutFile "$root\models\face_landmarker.task" }
}
$sp = "$env:LOCALAPPDATA\McCluster\StudioPython\Scripts\python.exe"
if (-not (Test-Path $sp) -and -not (Test-Path "$root\.venv\Scripts\python.exe")) {
  py -3 -m venv "$root\.venv"; & "$root\.venv\Scripts\python.exe" -m pip install mediapipe==1.2.3 av==19.0.2 numpy==2.5.5
}
"setup ok: rhubarb=$(Test-Path "$root\tools\rhubarb\rhubarb.exe") model=$(Test-Path "$root\models\face_landmarker.task")"
