# Signing the Windows builds

Decided 2026-12-05: Kestrel's Nest is signed the same way and with the same name as Knox Launcher
(and WorldBox Studio): **Microsoft Artifact Signing** (formerly "Trusted Signing"), signer name
**Mitchell Berg**. One Azure signing account can sign all three apps; each GitHub repo gets the
same three secrets.

Why it matters:
- Windows SmartScreen warns less about signed files ("Windows protected your PC" fades as the
  name builds a reputation).
- The app's Windows updater only installs an update whose exe is validly signed and timestamped
  by `BRAND.releaseSigner` (`shared/brand.ts`, checked in `core/main/platform/winScripts.ts`
  `signedByUs`). Without signing, Windows copies can't update themselves, so the release
  workflow refuses to make a release without the secrets.

Status: **not set up yet** (the Azure part is the user's to do; the repo side is ready).

## What's already done in the repo

- `.github/workflows/release.yml`: a `v*` tag builds Windows (signed) and Linux, checks every
  Windows exe is signed by the name in `BRAND.releaseSigner`, timestamped, by Microsoft's
  "Microsoft ID Verified CS" issuer, writes `SHA256SUMS.txt`, and makes a **draft** release
  (nothing goes public until someone presses Publish on GitHub).
- It reads three secrets and, optionally, three variables (defaults are Knox Launcher's
  names):

  | Name | Kind | Default |
  |---|---|---|
  | `AZURE_TENANT_ID` | secret | |
  | `AZURE_CLIENT_ID` | secret | |
  | `AZURE_CLIENT_SECRET` | secret | |
  | `AZURE_SIGNING_ENDPOINT` | variable | `https://eus.codesigning.azure.net` (East US) |
  | `AZURE_SIGNING_ACCOUNT` | variable | `knoxlauncher` |
  | `AZURE_CERT_PROFILE` | variable | `knoxlauncher` |

- Test the workflow without Azure: Actions > release > Run workflow, tick "Build without
  signing". It builds and tests both platforms and makes no release.

## The quick way: `scripts/azure-signing.ps1`

Does everything below from PowerShell except the identity check, which Microsoft only allows in
the portal. Needs the Azure CLI 2.75+ (`winget install -e --id Microsoft.AzureCLI`) and `gh`.

1. `.\scripts\azure-signing.ps1 -Step start`: signs you in to Azure, makes the resource group
   and the signing account (it asks before creating it, because billing starts then), gives you
   the Identity Verifier role, and prints the portal link and what to click.
2. In the portal, do the identity check (step 5 below). Microsoft says it takes 1 to 30
   business days.
3. Once it says Completed: `.\scripts\azure-signing.ps1 -Step finish -Repos <owner>/<repo>,...`
   (it asks for the validation Id). It makes the certificate profile, checks its name is
   `BRAND.releaseSigner`, makes GitHub's login (app registration) with the Signer role, and puts
   the three secrets straight into each repo. The client secret is never shown or saved.
4. Check it with WorldBox Studio's manual run (step 10 below; the script prints the commands).

Both steps can be run again safely. Run `finish` again before the secret expires (2 years): it
makes a new one and updates the repos. If `knoxlauncher` is taken, `start` says so: run both
steps with `-Account <name> -CertProfile <name>` and `finish` sets the repo variables.

## The Azure part, step by step (about an hour of clicking, then waiting for validation)

Names below match what WorldBox Studio's workflow already expects (`knoxlauncher`, East US),
which was copied from Knox Launcher's. If you pick other names, update those workflows too;
Kestrel's Nest only needs the variables above.

1. **Azure account and subscription.** Sign in at portal.azure.com with the Microsoft account
   you want to own this. A pay-as-you-go subscription is needed (a card on file), with an
   **Individual** billing account whose legal name and address match your ID: Microsoft takes
   the certificate's name from it. Artifact Signing's Basic plan is a small monthly fee (about
   US$10 when last checked; the portal shows the current price), billed from the day the
   signing account is made, for whole months, and covers 5,000 signatures a month, far more than
   these apps need.
2. **Resource group.** Create one, e.g. `code-signing`, region **East US**.
3. **Artifact Signing account.** Create resource > search "Artifact Signing" (it may still say
   "Trusted Signing") > Create. Name `knoxlauncher`, region East US, plan Basic. If the name is
   taken, pick another and set `AZURE_SIGNING_ACCOUNT` to it.
4. **Give yourself the verifier role.** On that signing account: Access control (IAM) > Add
   role assignment > **Artifact Signing Identity Verifier** > your own user. Assign it on the
   signing account itself (not only the subscription), or the next step is greyed out.
5. **Identity validation.** On the signing account: Identity validations > New identity >
   **Public** trust, **Individual** (you, as a developer, not a company). Fill in your legal name
   and address exactly as on your ID; Microsoft checks it (usually by an ID-and-selfie flow on
   your phone: a trusted ID verifier checks your ID and a selfie, and Microsoft Authenticator
   stores the Verified ID). Microsoft says validation takes 1 to 30 business days. Individual
   developers have to be in the US or Canada (checked 2026-12-06).
6. **Certificate profile.** Once the validation shows Completed: Certificate profiles > Create >
   **Public Trust**, name `knoxlauncher`, pick the validation from step 5.
   - The name on the certificate comes from the validation. It must be exactly
     `Mitchell Berg` (that's `BRAND.releaseSigner`, the name Knox Launcher's signing was set up with). If Azure
     shows it differently (a middle name, say), change `BRAND.releaseSigner` before the first
     release: the apps' signer value has to match it exactly.
7. **An app registration for GitHub.** Microsoft Entra ID > App registrations > New
   registration, name `github-code-signing`, single tenant, no redirect URI. From its Overview
   copy the **Application (client) ID** and **Directory (tenant) ID**. Certificates & secrets >
   New client secret (pick the longest expiry, put a calendar reminder before it ends) and copy
   the secret **Value** right away (it's shown once).
8. **Let it sign.** Back on the signing account (or just the certificate profile): Access
   control (IAM) > Add role assignment > **Artifact Signing Certificate Profile Signer** >
   members: the `github-code-signing` app.
9. **GitHub secrets.** In each repo (Kestrel's Nest, Knox Launcher, WorldBox Suite): Settings >
   Secrets and variables > Actions > New repository secret: `AZURE_TENANT_ID`,
   `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`. Only add the variables if you used other names.
   Or from a terminal: `gh secret set AZURE_CLIENT_SECRET -R <owner>/<repo>` (it asks for the
   value, so it never lands in your shell history).
10. **Check it.** Run WorldBox Studio's `app` workflow by hand (Actions > app > Run workflow; it
    signs on manual runs). Its "Check signatures" step prints the signer, issuer and timestamp.
    When that passes, the same secrets work for Kestrel's Nest and Knox Launcher.

Keep the client secret only in GitHub. If it leaks: delete it under the app registration,
make a new one, update the three repos.

## The Linux release key (two minutes, no Azure)

**Status (2026-12-07): made.** The public half is in `shared/brand.ts`; the private half is the
`CHECKSUMS_SIGNING_KEY` secret in Naftaliro/worldbox-suite and the file
`%USERPROFILE%\.keys\kestrels-nest-release-key.pem` (only your Windows account can read it). Left:
copy that file into a password manager, put it into this repo's secrets once the repo is on GitHub
(step 3), then delete the file. Until a signed WorldBox Suite release is out, this app's WorldBox
tab keeps the suite mods it has and says the latest release isn't signed.

Linux has no code signing like Windows', so the AppImage updater checks something else: every
release's `SHA256SUMS.txt` is signed with a key only the release workflow has, and the app
carries the public half (`BRAND.checksumsKey`). It installs no update whose checksums aren't
signed by that key, so someone who could change a release's files still couldn't make Linux
copies install them. The release workflow stops while the key isn't set up.

1. In the repo folder: `node scripts/checksums-key.mjs new ../kestrels-nest-release-key.pem`
   (any path outside the repo). It prints a line like `checksumsKey: 'Xy...',`.
2. Put that line into `shared/brand.ts` in place of `checksumsKey: null as null | string,` and
   commit it (the public half is meant to be public).
3. `gh secret set CHECKSUMS_SIGNING_KEY -R <owner>/kestrels-nest < ../kestrels-nest-release-key.pem`
   and the same into the WorldBox Suite repo:
   `gh secret set CHECKSUMS_SIGNING_KEY -R Naftaliro/worldbox-suite < ../kestrels-nest-release-key.pem`.
   The suite's release signs its mods checksum with it (`WorldBoxSuite-mods-<version>.zip.sha256.sig`),
   and Kestrel's Nest, once it carries the key, installs only suite mods signed by it
   (`games/worldbox/main/packs.ts`). Do this before the first Kestrel's Nest release that has the
   key, and make one suite release after it: until the suite has a signed release, copies with the
   key keep the mods they have and say the latest release isn't signed.
4. Keep a copy of the `.pem` file somewhere safe and offline (a password manager's secure note
   is fine), then delete the file. If it's lost, installed Linux copies can't take updates
   signed with a new key until people download one release by hand; if it leaks, make a new key
   and ship the change in a release signed with the old one, like changing the signer below.

## Before the first Kestrel's Nest release

- Go through [GO_PUBLIC.md](GO_PUBLIC.md) first: the repo has to be public, with its license,
  before the first release.
- `shared/brand.ts`: set `releases` to the public repo (`{ owner, repo }`) and `projectUrl`;
  until then the workflow stops ("BRAND.releases is null").
- The Linux release key (above): `checksumsKey` in `shared/brand.ts` and the
  `CHECKSUMS_SIGNING_KEY` secret, in this repo and in Naftaliro/worldbox-suite, with a suite
  release signed by it out first.
- `package.json` version and the tag must match (`v0.1.0` for 0.1.0).
- The first signed release is the one people install by hand; every later one arrives through
  the updater.

## Changing the signer later

Installed copies only take Windows updates signed with the name they shipped with (and Linux
updates whose checksums are signed with the key they shipped with; the same applies to it). To change
the name: make one release still signed with the old name whose `releaseSigner` is the new
name; after people have that, sign with the new name.
