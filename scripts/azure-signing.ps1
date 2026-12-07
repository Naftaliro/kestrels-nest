# Sets up Microsoft Artifact Signing (Azure) for the Windows builds with as little portal clicking
# as Microsoft allows. Two runs, with Microsoft's identity check in between (the one part that
# can only be done in the portal, on your phone):
#
#   .\scripts\azure-signing.ps1 -Step start    makes the signing account (asks first: billing
#                                              starts then) and tells you where to verify
#   .\scripts\azure-signing.ps1 -Step finish   once the check says Completed: the certificate
#                                              profile, the GitHub login and the repo secrets
#
# Both are safe to run again: what's there already is reused. Running finish again later makes a
# new GitHub secret and updates the repos (do that before the old one expires, ~2 years).
# The secret goes straight from Azure into GitHub; it's never shown or written to a file.
# Needs: Azure CLI 2.75+ (winget install -e --id Microsoft.AzureCLI) and gh, signed in.
# Long form with the why of each step: docs/SIGNING.md.

param(
  [ValidateSet('start', 'finish')][string]$Step = 'start',
  # repos that get the three secrets (owner/name)
  [string[]]$Repos = @('Naftaliro/worldbox-suite'),
  # the defaults are the names the release workflows expect
  [string]$Account = 'knoxlauncher',
  [string]$CertProfile = 'knoxlauncher',
  [string]$ResourceGroup = 'code-signing',
  [ValidateSet('eastus', 'westus', 'westus2', 'westcentralus', 'northeurope', 'westeurope')][string]$Location = 'eastus',
  [string]$AppName = 'github-code-signing',
  # from the portal's Identity validations page (finish asks if it isn't given)
  [string]$ValidationId = '',
  # the directory (tenant) to sign in to; found by itself when az names a two-factor one
  [string]$Tenant = ''
)

$ErrorActionPreference = 'Continue'
# 'a,b' arrives as one string when run with powershell -File
$Repos = @($Repos -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$endpoints = @{ eastus = 'eus'; westus = 'wus'; westus2 = 'wus2'; westcentralus = 'wcus'; northeurope = 'neu'; westeurope = 'weu' }

function Write-Step([string]$text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Stop-Setup([string]$text) { Write-Host ''; Write-Host $text -ForegroundColor Yellow; exit 1 }

# az, stopping on failure. A plain function on purpose: az's own -g/-n flags go through $args
# untouched (an advanced function would try to bind them itself)
function Invoke-AzCli {
  $out = & az @args --only-show-errors
  if ($LASTEXITCODE -ne 0) { Stop-Setup "This Azure step failed: az $($args -join ' ')`nThe message above says why. Fix that, then run the same command again (it picks up where it stopped)." }
  return $out
}

# A GitHub secret, its exact bytes on gh's stdin (never on a command line). When the console's
# input encoding is UTF-8 with a byte-order mark (some terminals set that), both a PowerShell pipe
# and .NET's stdin writer put the mark in front of the value, and Azure then rejects the tenant
# id as invalid. So the encoding is UTF-8 without a mark while the secret goes out, then put back
function Set-GhSecret([string]$name, [string]$repo, [string]$value) {
  $before = [Console]::InputEncoding
  try {
    [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = (Get-Command gh).Source
    $psi.Arguments = "secret set $name -R $repo"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $bytes = (New-Object System.Text.UTF8Encoding $false).GetBytes($value)
    $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    $p.StandardInput.Close()
    $p.WaitForExit()
    return $p.ExitCode
  } finally { [Console]::InputEncoding = $before }
}

# the signer name the apps check updates against (shared/brand.ts)
$brand = Join-Path $PSScriptRoot '..\shared\brand.ts'
$signer = if (Test-Path $brand) { ([regex]"releaseSigner:\s*'([^']+)'").Match((Get-Content -Raw $brand)).Groups[1].Value } else { '' }
if (-not $signer) { Stop-Setup "Couldn't read releaseSigner from shared/brand.ts." }

# ── tools and sign-ins ──
Write-Step 'Checking the tools'
if (-not (Get-Command az -ErrorAction SilentlyContinue)) {
  Stop-Setup "The Azure CLI isn't installed. Install it, open a new PowerShell window, and run this again:`n  winget install -e --id Microsoft.AzureCLI"
}
$azVersion = (& az version --only-show-errors | ConvertFrom-Json).'azure-cli'
if ([version]$azVersion -lt [version]'2.75.0') { Stop-Setup "The Azure CLI is $azVersion; Artifact Signing needs 2.75 or newer: az upgrade" }
Write-Host "Adding the CLI's artifact-signing commands (once)..."
Invoke-AzCli extension add --name artifact-signing --upgrade | Out-Null
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Stop-Setup "GitHub's gh isn't installed: winget install -e --id GitHub.cli" }
& gh auth status *> $null
if ($LASTEXITCODE -ne 0) { Stop-Setup 'gh is not signed in: gh auth login' }

# no "pick a subscription" menu at sign-in (this script finds the right one itself), so az's
# messages can be read as they're shown
$env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = 'off'
$acct = & az account show --only-show-errors 2>$null | ConvertFrom-Json
if ($acct -and $Tenant -and $acct.tenantId -ne $Tenant) { $acct = $null }
if (-not $acct) {
  Write-Host 'Signing in to Azure (a browser window opens; pick your account there)...'
  $skipped = @()
  if (-not $Tenant) {
    $said = & az login -o none 2>&1 | ForEach-Object { $line = "$_" -replace '^System\.Management\.Automation\.RemoteException$', ''; Write-Host $line -ForegroundColor DarkGray; $line }
    $acct = & az account show --only-show-errors 2>$null | ConvertFrom-Json
    # directories az skipped because they need two-factor: it names each as  <id> '<name>'
    $skipped = @([regex]::Matches(($said -join "`n"), "([0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}) '([^']*)'") | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)
  } else { $skipped = @($Tenant) }
  foreach ($t in $skipped) {
    if ($acct) { break }
    Write-Host ''
    Write-Host "Your subscription's directory ($t) needs two-factor, so signing in to it directly."
    Write-Host 'Approve it in the browser / Microsoft Authenticator as usual...'
    & az login --tenant $t -o none
    $acct = & az account show --only-show-errors 2>$null | ConvertFrom-Json
  }
}
if (-not $acct) {
  Stop-Setup @"
Azure signed you in but shows no subscription to this script, even after trying the two-factor
directories it named. Paste me what this shows (names and ids only, nothing secret):
  az account list --all -o table
(Only if you truly have none: make a pay-as-you-go subscription as an Individual, legal name as on
your ID, at https://azure.microsoft.com/pricing/purchase-options/pay-as-you-go)
"@
}

# A signing account with this name somewhere in your subscriptions (Knox Launcher's, say) is
# reused as it is: its resource group and region are read from it, and the account, its identity
# check and its certificate profile are never made twice
$loc = $Location
$found = $null
$subs = @(& az account list --query "[?state=='Enabled'].id" -o tsv --only-show-errors 2>$null)
foreach ($s in (@($acct.id) + $subs | Select-Object -Unique)) {
  $hit = & az resource list --subscription $s --resource-type Microsoft.CodeSigning/codeSigningAccounts --name $Account --query '[0].{rg:resourceGroup,loc:location}' -o json --only-show-errors 2>$null | ConvertFrom-Json
  if ($hit -and $hit.rg) { $found = $hit; break }
}
if ($found) {
  if ($s -ne $acct.id) { Invoke-AzCli account set --subscription $s | Out-Null; $acct = & az account show --only-show-errors | ConvertFrom-Json }
  $ResourceGroup = $found.rg
  $loc = $found.loc
  Write-Host "Found the signing account '$Account' (resource group $ResourceGroup, $loc): reusing it." -ForegroundColor Green
}
if (-not $endpoints.ContainsKey($loc)) { Stop-Setup "The signing account is in '$loc', which this script doesn't know the address for. Tell me and I'll add it." }
$endpoint = "https://$($endpoints[$loc]).codesigning.azure.net"
Write-Host "Azure: $($acct.user.name), subscription '$($acct.name)'"
$sub = $acct.id
$accountId = "/subscriptions/$sub/resourceGroups/$ResourceGroup/providers/Microsoft.CodeSigning/codeSigningAccounts/$Account"
$portal = "https://portal.azure.com/#resource$accountId"

# ── start: the signing account, and the way to Microsoft's identity check ──
if ($Step -eq 'start') {
  if ($found) {
    $ready = & az artifact-signing certificate-profile list -g $ResourceGroup --account-name $Account --query "[?name=='$CertProfile'].name" -o tsv --only-show-errors 2>$null
    if ($ready) {
      Write-Step 'Nothing to set up here'
      Write-Host "The account and its certificate profile '$CertProfile' already exist and your identity check is done"
      Write-Host '(this is the one Knox Launcher signs with). No new charge. Go straight to:'
      Write-Host '  .\scripts\azure-signing.ps1 -Step finish'
      exit 0
    }
  }
  Write-Step 'Turning Artifact Signing on for the subscription (once; can take a minute)'
  Invoke-AzCli provider register --namespace Microsoft.CodeSigning --wait | Out-Null

  Write-Step "Resource group $ResourceGroup ($loc)"
  Invoke-AzCli group create --name $ResourceGroup --location $loc | Out-Null

  Write-Step "Signing account $Account"
  $have = Invoke-AzCli artifact-signing list -g $ResourceGroup --query "[?name=='$Account'].name" -o tsv
  if ($have) {
    Write-Host 'Already there.'
  } else {
    $free = Invoke-AzCli artifact-signing check-name-availability --type Microsoft.CodeSigning/codeSigningAccounts --name $Account --query nameAvailable -o tsv
    if ($free -ne 'true') {
      Stop-Setup "The name '$Account' is taken (names are global). Run again with another, e.g. -Account $($Account)signing -CertProfile $($Account)signing`n(finish then tells the repos the new names)."
    }
    Write-Host 'Creating it starts a monthly charge for the Basic plan (about US$10 a month when last checked;'
    Write-Host 'the bill is for whole months). Basic covers 5,000 signatures a month, far more than these apps use.'
    if ((Read-Host 'Create it now? (y/N)') -notmatch '^[yY]') { Stop-Setup 'Nothing was created.' }
    Invoke-AzCli artifact-signing create -n $Account -g $ResourceGroup -l $loc --sku Basic | Out-Null
    Write-Host 'Created.'
  }

  Write-Step 'Letting you start the identity check (Artifact Signing Identity Verifier role)'
  $me = Invoke-AzCli ad signed-in-user show --query id -o tsv
  $role = 'Artifact Signing Identity Verifier'
  $already = Invoke-AzCli role assignment list --assignee $me --role $role --scope $accountId --query '[0].id' -o tsv
  if ($already) { Write-Host 'Already done.' }
  else {
    & az role assignment create --assignee-object-id $me --assignee-principal-type User --role $role --scope $accountId --only-show-errors | Out-Null
    if ($LASTEXITCODE -eq 0) { Write-Host 'Done.' }
    else { Write-Host "Couldn't add it from here. In the portal: the signing account > Access control (IAM) > Add role assignment > '$role' > yourself." -ForegroundColor Yellow }
  }

  Write-Step 'Your part: Microsoft checks who you are (only possible in the portal)'
  Write-Host @"
1. Open the signing account:
     $portal
   (if the page is blank, sign out of the portal and back in: the new role needs a fresh sign-in)
2. Left menu: Objects > Identity validations > + New identity > Public > Individual.
3. The name and address come from your Azure billing account and must match your ID. The name
   on the certificate has to be exactly:  $signer
   (the apps only take updates signed by that name; if Azure has it differently, stop and tell
   me rather than changing either one).
4. When it says "Action Required", open the link, pick the trusted ID verifier, and follow it on
   your phone (photo of your ID, a selfie, then Microsoft Authenticator stores the Verified ID).
5. Wait for Status: Completed. Microsoft says 1 to 30 business days; often it's quick.
6. Copy the validation's Id from that page, then run:
     .\scripts\azure-signing.ps1 -Step finish
"@
  exit 0
}

# ── finish: certificate profile, GitHub's login, and the repo secrets ──
Write-Step "Certificate profile $CertProfile"
$haveProfile = Invoke-AzCli artifact-signing certificate-profile list -g $ResourceGroup --account-name $Account --query "[?name=='$CertProfile'].name" -o tsv
if ($haveProfile) { Write-Host 'Already there.' }
else {
  if (-not $ValidationId) { $ValidationId = (Read-Host 'The identity validation Id (portal: signing account > Identity validations)').Trim() }
  if ($ValidationId -notmatch '^[0-9a-fA-F-]{36}$') { Stop-Setup "That doesn't look like a validation Id (a GUID like 1a2b3c4d-...)." }
  Invoke-AzCli artifact-signing certificate-profile create -g $ResourceGroup --account-name $Account -n $CertProfile --profile-type PublicTrust --identity-validation-id $ValidationId | Out-Null
  Write-Host 'Created.'
}
$profileJson = (Invoke-AzCli artifact-signing certificate-profile show -g $ResourceGroup --account-name $Account -n $CertProfile -o json) -join "`n"
if ($profileJson -match [regex]::Escape("CN=$signer")) { Write-Host "The certificate's name is $signer, as the apps expect." -ForegroundColor Green }
else { Write-Host "Couldn't see 'CN=$signer' in the profile yet (it can take a few minutes to issue). The release workflows check the name on every build, so a mismatch will stop a release, not slip through." -ForegroundColor Yellow }

Write-Step "GitHub's login to Azure (app registration $AppName)"
$appId = Invoke-AzCli ad app list --display-name $AppName --query '[0].appId' -o tsv
if (-not $appId) { $appId = Invoke-AzCli ad app create --display-name $AppName --sign-in-audience AzureADMyOrg --query appId -o tsv; Write-Host 'Created.' }
else { Write-Host 'Already there.' }
$spId = & az ad sp show --id $appId --query id -o tsv --only-show-errors 2>$null
if (-not $spId) { $spId = Invoke-AzCli ad sp create --id $appId --query id -o tsv }

Write-Step 'Letting it sign with the certificate profile (Artifact Signing Certificate Profile Signer role)'
$signerRole = 'Artifact Signing Certificate Profile Signer'
$profileScope = "$accountId/certificateProfiles/$CertProfile"
$already = Invoke-AzCli role assignment list --assignee $spId --role $signerRole --scope $profileScope --query '[0].id' -o tsv
if ($already) { Write-Host 'Already done.' }
else {
  # a brand-new login takes a little while to be known everywhere
  $ok = $false
  for ($i = 0; $i -lt 12 -and -not $ok; $i++) {
    & az role assignment create --assignee-object-id $spId --assignee-principal-type ServicePrincipal --role $signerRole --scope $profileScope --only-show-errors 2>$null | Out-Null
    $ok = $LASTEXITCODE -eq 0
    if (-not $ok) { Start-Sleep -Seconds 10 }
  }
  if (-not $ok) { Stop-Setup 'Azure kept refusing the role (the new login may not be known yet). Wait a few minutes and run finish again.' }
  Write-Host 'Done.'
}

Write-Step "A new secret for GitHub, straight into: $($Repos -join ', ')"
$tenant = $acct.tenantId
# --append: adds a secret and leaves the others alone (without it az deletes them all, which
# would stop whatever else signs with this login, Knox Launcher's releases for one)
$secret = Invoke-AzCli ad app credential reset --id $appId --append --years 2 --display-name github-actions --query password -o tsv
$expires = (Get-Date).AddYears(2).ToString('yyyy-MM-dd')
foreach ($repo in $Repos) {
  $failed = $false
  foreach ($pair in @(@('AZURE_TENANT_ID', $tenant), @('AZURE_CLIENT_ID', $appId), @('AZURE_CLIENT_SECRET', $secret))) {
    if ((Set-GhSecret $pair[0] $repo $pair[1]) -ne 0) { $failed = $true }
  }
  if ($failed) { Write-Host "Couldn't set the secrets on $repo (does it exist, and can gh write to it?)." -ForegroundColor Yellow; continue }
  if ($Account -ne 'knoxlauncher') { & gh variable set AZURE_SIGNING_ACCOUNT -R $repo --body $Account }
  if ($CertProfile -ne 'knoxlauncher') { & gh variable set AZURE_CERT_PROFILE -R $repo --body $CertProfile }
  if ($loc -ne 'eastus') { & gh variable set AZURE_SIGNING_ENDPOINT -R $repo --body $endpoint }
  Write-Host "$repo done."
}
$secret = $null

Write-Step 'All set'
Write-Host @"
The secret is only in GitHub now. It expires around ${expires}; before then, run
  .\scripts\azure-signing.ps1 -Step finish -Repos $($Repos -join ',')
again (it makes a new one and updates the repos). A calendar reminder is a good idea.

Check that signing works (builds and signs WorldBox Studio, makes no release):
  gh workflow run app.yml -R Naftaliro/worldbox-suite
  gh run watch -R Naftaliro/worldbox-suite
Its "Check signatures" step prints the signer, issuer and timestamp.
"@
