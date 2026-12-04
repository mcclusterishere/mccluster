# Prime offline chat staging proof

This directory builds a disposable Windows test executable for the offline entitlement [proposal](../../OFFLINE-OWNER-ENTITLEMENT.md). The ordinary Windows build and installer exclude the staging runner, issuer, worker fixture and controls.

Use the Windows inbox compiler and the existing Microsoft-signed WebView2 assemblies:

```powershell
$build = & .\desktop\windows\tests\offline-staging\Build-OfflineStaging.ps1
$build
```

The script returns a new temporary executable and its SHA-256. Run the negative checks before the GPU proof. Coordinate one short GPU turn with other Prime work, check current use and select the already installed `qwen2.5:0.5b`. Keep Ollama on loopback. Use a new synthetic profile per run. This proof requires neither an account credential nor a production enrollment.

## What the proof can establish

The issuer, house-owner assignment and enrollment registry are test fixtures. The local worker holder uses a disposable Ed25519 key. The Windows profile holder uses CNG and CurrentUser DPAPI. The entitlement expires after at most 15 minutes and lives in the issuing process. Every send or private history read is bound to the named owner, organization, profile, worker and requested local operation. An explicitly chosen Prime turn runs through the ordinary local job runner and Ollama. The job receipt has its own signing key in the isolated job store.

A starter grant cannot be carried into a second process. A sign-out invalidates previously prepared operations before they can submit a job or reveal a reply. Offline clients learn of a server revocation at reconnect or at the signed expiry. Detecting a complete restored system image remains outside this software-only proof. The test does not enroll Prime, create a real owner-to-device assignment, or verify physical presence.

## Production human presence

Require **Windows Hello by default** at entry into offline use, before revealing history or admitting the first message. Display a verification request tied to the actual EquityNet window. Accept only `Verified`, then recheck the same grant, Windows session and native generation before showing content. Cancel, absence, policy disablement, timeout and a later session lock leave the private view closed. Continue to require a verified McCluster owner assignment and both enrolled holder keys. Windows user verification may use a PIN or biometric and cannot establish a McCluster identity on its own. [Microsoft desktop verification API](https://learn.microsoft.com/en-us/windows/win32/api/userconsentverifierinterop/nf-userconsentverifierinterop-iuserconsentverifierinterop-requestverificationforwindowasync)

Prime returned `Available` to the read-only Windows availability check on 2026-11-28. The staging proof never presents a Hello challenge and does not change enrollment or settings. A later supervised run must verify the user-presence result and test cancellation on the actual native window before any production activation. [Windows availability API](https://learn.microsoft.com/en-us/uwp/api/windows.security.credentials.ui.userconsentverifier.checkavailabilityasync)
