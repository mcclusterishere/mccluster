#Requires -Version 5.1
<#
.SYNOPSIS
Scratch dialogue for an episode: every line read by an installed Windows voice (offline), one WAV per line.

.DESCRIPTION
Reads episode.json (schema mccluster-episode/1) and writes <OutDir>\line_<id>.wav at 48 kHz 16-bit mono plus
scratch_voices.json. Characters are told apart by pitch and rate. These are placeholders for timing and lip
motion only; captured performances replace them line by line.
#>
param(
  [Parameter(Mandatory)][string]$Episode,
  [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$ep = Get-Content -LiteralPath $Episode -Raw -Encoding UTF8 | ConvertFrom-Json
New-Item -ItemType Directory -Force $OutDir | Out-Null
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = @($synth.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo })
$male = $voices | Where-Object { $_.Gender -eq 'Male' } | Select-Object -First 1
$female = $voices | Where-Object { $_.Gender -eq 'Female' } | Select-Object -First 1
if (-not $male) { $male = $voices[0] }
if (-not $female) { $female = $voices[0] }
# per character: pitch and rate offsets so one installed voice can still read several people
$style = @{ matthew = @('-4%', '+0%'); dave = @('-14%', '-6%'); alex = @('-22%', '-10%'); yaya = @('+6%', '+4%'); stranger = @('-10%', '-4%') }
$rates = @{ angry = '+10%'; sad = '-10%'; tender = '-8%'; happy = '+4%'; neutral = '+0%' }
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$made = @()
foreach ($line in $ep.lines) {
  $v = if ($line.voice -eq 'female') { $female } else { $male }
  $s = $style[$line.speaker]; if (-not $s) { $s = @('+0%', '+0%') }
  $rate = $rates[$line.emotion]; if (-not $rate) { $rate = '+0%' }
  $text = [System.Security.SecurityElement]::Escape($line.text)
  $ssml = "<speak version=`"1.0`" xmlns=`"http://www.w3.org/2001/10/synthesis`" xml:lang=`"en-US`"><voice name=`"$($v.Name)`"><prosody pitch=`"$($s[0])`" rate=`"$rate`">$text</prosody></voice></speak>"
  $path = Join-Path $OutDir ("line_{0}.wav" -f $line.id)
  $synth.SetOutputToWaveFile($path, $format)
  $synth.SpeakSsml($ssml)
  $synth.SetOutputToNull()
  $made += [ordered]@{ id = $line.id; speaker = $line.speaker; voice = $v.Name; pitch = $s[0]; rate = $rate; file = (Split-Path $path -Leaf); bytes = (Get-Item $path).Length }
}
$synth.Dispose()
[ordered]@{ schema = 'mccluster-scratch-voices/1'; status = 'scratch placeholder reads by Windows speech; replace with captured performances'; lines = $made } |
  ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $OutDir 'scratch_voices.json') -Encoding UTF8
"{0} scratch lines -> {1}" -f $made.Count, $OutDir
