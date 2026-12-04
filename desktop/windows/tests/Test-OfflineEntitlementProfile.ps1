# Runs only against disposable, synthetic key material in this process. No app store or node is opened.
# Windows PowerShell 5.1, including Windows' in-box .NET Framework and CurrentUser DPAPI.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security

function New-RandomBytes([int]$Count) {
    $bytes = New-Object byte[] $Count
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ,$bytes
}

function New-TemporarySigner {
    $options = New-Object Security.Cryptography.CngKeyCreationParameters
    $options.ExportPolicy = [Security.Cryptography.CngExportPolicies]::AllowPlaintextExport
    # A CLR null selects an ephemeral key. PowerShell converts an ordinary $null to an empty string here.
    $name = [Management.Automation.Language.NullString]::Value
    $key = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::ECDsaP256, $name, $options)
    try {
        if (!$key.IsEphemeral) {
            $key.Delete()
            throw 'The fixture requires a new ephemeral key.'
        }
        return [Security.Cryptography.ECDsaCng]::new($key)
    } finally { $key.Dispose() }
}

function Get-HolderProof([byte[]]$Envelope, [byte[]]$Entropy, [byte[]]$Challenge) {
    if (!$Envelope -or !$Challenge) { throw [Security.Cryptography.CryptographicException]::new('Missing fixture key or challenge.') }
    $plain = [Security.Cryptography.ProtectedData]::Unprotect($Envelope, $Entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    try {
        $key = [Security.Cryptography.CngKey]::Import($plain, [Security.Cryptography.CngKeyBlobFormat]::EccPrivateBlob)
        try {
            $signer = [Security.Cryptography.ECDsaCng]::new($key)
            try { return ,$signer.SignData($Challenge) } finally { $signer.Dispose() }
        } finally { $key.Dispose() }
    } finally { [Array]::Clear($plain, 0, $plain.Length) }
}

function Test-RejectedEnvelope([byte[]]$Envelope, [byte[]]$Entropy, [byte[]]$Challenge) {
    try { $null = Get-HolderProof $Envelope $Entropy $Challenge; return $false }
    catch [Security.Cryptography.CryptographicException] { return $true }
}

$holder = New-TemporarySigner
$issuer = New-TemporarySigner
$other = New-TemporarySigner
$sha = [Security.Cryptography.SHA256]::Create()
$plain = $null
$restored = $null
try {
    $plain = $holder.Key.Export([Security.Cryptography.CngKeyBlobFormat]::EccPrivateBlob)
    $entropy = New-RandomBytes 32
    $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
    $envelope = [Security.Cryptography.ProtectedData]::Protect($plain, $entropy, $scope)
    $restored = [Security.Cryptography.ProtectedData]::Unprotect($envelope, $entropy, $scope)
    $roundTrip = [Convert]::ToBase64String($sha.ComputeHash($plain)) -ceq [Convert]::ToBase64String($sha.ComputeHash($restored))
    [Array]::Clear($plain, 0, $plain.Length)
    [Array]::Clear($restored, 0, $restored.Length)

    $challenge = New-RandomBytes 32
    $signature = Get-HolderProof $envelope $entropy $challenge
    $changed = [byte[]]$envelope.Clone()
    $changed[$changed.Length - 1] = $changed[$changed.Length - 1] -bxor 1
    $forgedProof = [byte[]]$signature.Clone()
    $forgedProof[0] = $forgedProof[0] -bxor 1

    $public = $holder.Key.Export([Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
    $fingerprint = [Convert]::ToBase64String($sha.ComputeHash($public))
    $grant = [Text.Encoding]::UTF8.GetBytes("fixture-only|local-chat|synthetic-owner|synthetic-org|$fingerprint")
    $checks = [ordered]@{
        current_user_dpapi_round_trip = $roundTrip
        protected_holder_answers_fresh_challenge = $holder.VerifyData($challenge, $signature)
        missing_holder_envelope_refused = (Test-RejectedEnvelope $null $entropy $challenge)
        tampered_envelope_refused = (Test-RejectedEnvelope $changed $entropy $challenge)
        random_envelope_refused = (Test-RejectedEnvelope (New-RandomBytes 128) $entropy $challenge)
        wrong_optional_entropy_refused = (Test-RejectedEnvelope $envelope (New-RandomBytes 32) $challenge)
        wrong_holder_key_refused = !$holder.VerifyData($challenge, $other.SignData($challenge))
        forged_holder_signature_refused = !$holder.VerifyData($challenge, $forgedProof)
        previous_proof_refused_on_fresh_challenge = !$holder.VerifyData((New-RandomBytes 32), $signature)
        synthetic_issuer_signature_verified = $issuer.VerifyData($grant, $issuer.SignData($grant))
        holder_self_issued_grant_refused = !$issuer.VerifyData($grant, $holder.SignData($grant))
    }
    foreach ($check in $checks.GetEnumerator()) {
        if (!$check.Value) { throw "Failed synthetic profile probe: $($check.Key)" }
    }
    [pscustomobject]@{
        scope = 'In-memory Windows CurrentUser DPAPI and software P-256 fixture'
        checks = $checks
        second_windows_account_tested = $false
        hardware_attestation_tested = $false
        reboot_or_snapshot_freshness_tested = $false
        production_issuer_or_node_tested = $false
    } | ConvertTo-Json -Depth 3
} finally {
    if ($null -ne $plain) { [Array]::Clear($plain, 0, $plain.Length) }
    if ($null -ne $restored) { [Array]::Clear($restored, 0, $restored.Length) }
    $sha.Dispose()
    $other.Dispose()
    $issuer.Dispose()
    $holder.Dispose()
}
