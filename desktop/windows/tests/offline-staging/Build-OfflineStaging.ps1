#Requires -Version 5.1
# Compile the separate fixture executable. No installer, network access or app profile is involved.
[CmdletBinding()]
param(
    [string]$WebView2Dir = (Join-Path $env:LOCALAPPDATA 'McClusterDesktop\App')
)
$ErrorActionPreference = 'Stop'
$windows = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$native = Join-Path $windows 'src'
$fighter = (Resolve-Path (Join-Path $windows '..\..\packages\equity-fighter\windows')).Path
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$references = @(
    'mscorlib','System','System.Core','System.Drawing','System.Windows.Forms','System.Net.Http',
    'System.Management','System.Web.Extensions','System.Runtime.Serialization','System.Security',
    'System.IO.Compression','System.IO.Compression.FileSystem'
) | ForEach-Object { '/r:' + (Join-Path $framework ($_ + '.dll')) }
$webFiles = @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')
foreach ($file in $webFiles) {
    $library = Join-Path $WebView2Dir $file
    $auth = Get-AuthenticodeSignature -LiteralPath $library
    if ($auth.Status -ne 'Valid' -or $auth.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
        throw "No trusted Microsoft signature on $file."
    }
    if ($file -ne 'WebView2Loader.dll') { $references += '/r:' + $library }
}
$sources = @($native, $fighter, $PSScriptRoot) | ForEach-Object {
    Get-ChildItem -LiteralPath $_ -File -Filter '*.cs' | Sort-Object Name | Select-Object -ExpandProperty FullName
}
$helper = Join-Path $PSScriptRoot 'worker-holder.mjs'
if (!(Test-Path -LiteralPath $helper -PathType Leaf)) { throw 'The staging worker fixture is missing.' }
$out = Join-Path ([IO.Path]::GetTempPath()) ('ef-stage-' + [Guid]::NewGuid().ToString('N').Substring(0,12))
$null = New-Item -ItemType Directory -Path $out -ErrorAction Stop
$exe = Join-Path $out 'OfflineStagingProof.exe'
& $compiler /nologo /noconfig /nostdlib+ /warnaserror+ /optimize+ /platform:x64 /langversion:5 /target:exe /define:MCCLUSTER_OFFLINE_STAGING /main:McClusterDesktop.OfflineStagingProof "/out:$exe" @references @sources
if ($LASTEXITCODE -ne 0) { throw "The staging build failed (csc $LASTEXITCODE)." }
foreach ($file in $webFiles) { Copy-Item -LiteralPath (Join-Path $WebView2Dir $file) -Destination $out }
Copy-Item -LiteralPath $helper -Destination $out
[PSCustomObject]@{ Executable = $exe; Sha256 = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash }
