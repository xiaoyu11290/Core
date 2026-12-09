# Opt-in, pre-replacement release gate. The public asset name may be reused; never run different bytes.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -cne 'xiaoyu11290/Core') { throw 'Only run this on the disposable Core Windows Actions runner' }

$oldName = 'Core-0.3.9-x64.exe'
$oldUrl = 'https://github.com/xiaoyu11290/Core/releases/download/v0.3.9/Core-0.3.9-x64.exe'
$oldDigest = '659ae604123ccd22bb2c192e3181c0e9f83f799b6af005da66d49d5e69d532bc'
$oldLength = 208077740
function Digest([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

$head = (git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -cnotmatch '^[a-f0-9]{40}$' -or
    $head -cne $env:GITHUB_SHA -or $head -cne $env:EXPECTED_SOURCE_SHA) { throw 'Unexpected test checkout' }
$candidate = Get-Item -LiteralPath "candidate/$oldName"
$package = Get-Content -Raw -LiteralPath candidate/windows-source.json | ConvertFrom-Json
$fresh = Get-Content -Raw -LiteralPath fresh-proof/fresh-package.json | ConvertFrom-Json
foreach ($record in @($package, $fresh)) {
  if ($record.sourceSha -cne $head -or $record.runId -ne $env:GITHUB_RUN_ID) { throw 'Artifact from another run or commit' }
}
if ($package.runAttempt -ne $fresh.runAttempt -or $package.repository -cne $env:GITHUB_REPOSITORY -or
    $package.name -cne $candidate.Name -or $package.size -ne $candidate.Length -or
    $package.sha256 -cne (Digest $candidate.FullName) -or $package.sha256 -ceq $oldDigest -or
    $fresh.installedVersion -cne '0.3.9' -or $fresh.installedCommit -cne $head.Substring(0,12) -or
    $fresh.installedAsarSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Candidate provenance mismatch' }

$root = Join-Path $env:RUNNER_TEMP ('core-upgrade-' + [guid]::NewGuid().ToString('N'))
$testHome = Join-Path $root 'test-user'
$destination = Join-Path $root 'Chosen location/Core'
New-Item -ItemType Directory -Path $testHome -Force | Out-Null
$oldPath = Join-Path $root $oldName
Invoke-WebRequest -Uri $oldUrl -OutFile $oldPath
if ((Get-Item -LiteralPath $oldPath).Length -ne $oldLength -or (Digest $oldPath) -cne $oldDigest) {
  throw 'The original v0.3.9 public EXE is no longer at the pinned URL. Refusing to execute it.'
}

function Install-Core([string]$Installer) {
  # NSIS /D must be the final, unquoted argument, including any spaces in the destination.
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $Installer
  $start.UseShellExecute = $false
  $start.Arguments = "/S /currentuser /D=$destination"
  $start.Environment.Clear()
  foreach ($key in @('Path','SystemRoot','windir','SystemDrive','ComSpec','PATHEXT','PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramW6432','COMPUTERNAME','USERNAME')) {
    $value = [Environment]::GetEnvironmentVariable($key)
    if ($value) { $start.Environment[$key] = $value }
  }
  $start.Environment['USERPROFILE'] = $testHome
  $start.Environment['HOME'] = $testHome
  foreach ($pair in @{ APPDATA='appdata'; LOCALAPPDATA='localappdata'; TEMP='temp'; TMP='temp'; CORE_HOME='core'; T3CODE_HOME='core' }.GetEnumerator()) {
    $dir = Join-Path $testHome $pair.Value
    [IO.Directory]::CreateDirectory($dir) | Out-Null
    $start.Environment[$pair.Key] = $dir
  }
  $start.Environment['T3CODE_TELEMETRY_ENABLED'] = 'false'
  $start.Environment['T3CODE_DISABLE_AUTO_UPDATE'] = 'true'
  $proc = [Diagnostics.Process]::Start($start)
  if (!$proc.WaitForExit(240000) -or $proc.ExitCode -ne 0) { throw 'NSIS failed or timed out' }
  $exe = Get-Item -LiteralPath (Join-Path $destination 'Core.exe')
  if ($exe.VersionInfo.ProductName -cne 'Core') { throw 'Unexpected installed product' }
}
$driver = node -p "require('path').join(require('path').dirname(require.resolve('playwright-core', {paths: [require.resolve('playwright', {paths: ['./apps/web']})]})), 'index.mjs')"
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $driver)) { throw 'Missing locked Playwright module' }
$env:CORE_UPGRADE_DRIVER = $driver
$env:CORE_UPGRADE_EXE = Join-Path $destination 'Core.exe'
$env:CORE_UPGRADE_PROFILE = $testHome
$env:CORE_UPGRADE_LABEL = 'Upgrade fixture ' + [guid]::NewGuid().ToString('N')
$asar = Join-Path $destination 'resources/app.asar'

# Both passes run the actual installed Electron/Core build. Seed a real Core provider setting via
# the old onboarding UI, not by editing a database; also prove Chromium profile persistence.
$probe = @'
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
const { _electron } = await import(pathToFileURL(process.env.CORE_UPGRADE_DRIVER).href);
const home = fs.realpathSync(process.env.CORE_UPGRADE_PROFILE);
const exe = fs.realpathSync(process.env.CORE_UPGRADE_EXE);
const label = process.env.CORE_UPGRADE_LABEL;
const seed = process.argv[2] === "seed";
assert.ok(seed || process.argv[2] === "check");
const core = path.join(home, "core");
const env = {};
for (const key of ["Path","SystemRoot","windir","SystemDrive","ComSpec","PATHEXT","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS","ProgramFiles","ProgramFiles(x86)","ProgramW6432","COMPUTERNAME","USERNAME"]) {
  if (process.env[key]) env[key] = process.env[key];
}
Object.assign(env, {
  USERPROFILE: home, HOME: home, CORE_HOME: core, T3CODE_HOME: core,
  CODEX_HOME: path.join(home, ".codex"), APPDATA: path.join(home, "appdata"),
  LOCALAPPDATA: path.join(home, "localappdata"), TEMP: path.join(home, "temp"), TMP: path.join(home, "temp"),
  XDG_CONFIG_HOME: path.join(home, "config"), XDG_DATA_HOME: path.join(home, "data"),
  T3CODE_TELEMETRY_ENABLED: "false", T3CODE_DISABLE_AUTO_UPDATE: "true", GIT_TERMINAL_PROMPT: "0"
});
for (const key of ["APPDATA","LOCALAPPDATA","TEMP","CODEX_HOME"]) fs.mkdirSync(env[key], {recursive:true});
const app = await _electron.launch({ executablePath: exe, chromiumSandbox: true, env,
  args: ["--user-data-dir="+path.join(home,"electron")], timeout:60000 });
try {
  const info = await app.evaluate(({app}) => ({ packaged:app.isPackaged, version:app.getVersion(),
    data:app.getPath("userData"), executable:process.execPath }));
  assert.ok(info.packaged); assert.equal(info.version,"0.3.9"); assert.equal(fs.realpathSync(info.executable).toLowerCase(),exe.toLowerCase());
  const rel = path.relative(home,fs.realpathSync(info.data));
  assert.ok(rel && rel !== ".." && !rel.startsWith(".."+path.sep) && !path.isAbsolute(rel), "Profile escaped test home");
  const page = await app.firstWindow({timeout:60000});
  await page.waitForURL(/^(?:coreworkbench:\/\/app\/|https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/)/, {timeout:60000});
  await page.getByRole("heading", {name:/^(Connect your local agents|连接本机 Agent)$/}).waitFor({timeout:60000});
  if (seed) {
    const browse=page.getByRole("button",{name:/^(Browse|浏览)$/});
    if (!(await browse.isVisible())) await page.getByRole("button",{name:/^(Set up an agent|Add more agents|设置 Agent|添加更多 Agent)$/}).click();
    await browse.click();
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("radio",{name:/Codex/i}).waitFor();
    await dialog.getByRole("button",{name:/^(Configure manually|手动配置)$/}).click();
    await dialog.locator("#add-provider-label").fill(label);
    await dialog.getByRole("button",{name:/^(Next|下一步)$/}).click();
    await dialog.getByRole("button",{name:/^(Add instance|添加实例)$/}).click();
    await dialog.waitFor({state:"hidden"});
    await app.evaluate(async ({session}, value) => {
      await session.defaultSession.cookies.set({url:"https://upgrade.invalid",name:"coreUpgradeProbe",value,expirationDate:Date.now()/1000+3600});
      await session.defaultSession.cookies.flushStore();
    }, label);
  } else {
    assert.equal(await app.evaluate(async ({session}) => (await session.defaultSession.cookies.get({
      url:"https://upgrade.invalid",name:"coreUpgradeProbe"}))[0]?.value), label);
  }
  const settingsFile = path.join(core,"userdata","settings.json");
  const saved = () => fs.existsSync(settingsFile) && Object.values(JSON.parse(fs.readFileSync(settingsFile,"utf8")).providerInstances ?? {})
    .some(p => p.driver === "codex" && p.displayName === label && p.config?.setupMode === "existing");
  for (let tries=0; tries<40 && !saved(); tries++) await delay(250);
  assert.ok(saved(), "Baseline provider setup was not preserved");
  const db = new DatabaseSync(path.join(core,"userdata","statev2.sqlite"),{readOnly:true});
  try { db.exec("PRAGMA busy_timeout=5000"); assert.equal(db.prepare("PRAGMA quick_check").get().quick_check,"ok"); } finally { db.close(); }
} finally { await app.close(); }
'@
function Probe-Core([string]$Mode) {
  $probe | node --input-type=module - $Mode
  if ($LASTEXITCODE -ne 0) { throw "Installed Core $Mode probe failed" }
}

Install-Core $oldPath
$oldAsar = Digest $asar
if ($oldAsar -ceq $fresh.installedAsarSha256) { throw 'Baseline and candidate installed payloads are identical' }
Probe-Core 'seed'
# Deliberately do not delete or uninstall anything between the two installer invocations.
Install-Core $candidate.FullName
$newAsar = Digest $asar
if ($newAsar -cne $fresh.installedAsarSha256) { throw 'Over-install did not replace the payload with the fresh candidate' }
Probe-Core 'check'

# No logs, database, settings, provider names, cookies or runner paths in the evidence artifact.
@{
  schemaVersion = 1; platform = 'Windows x64'; version = '0.3.9'; sourceSha = $head
  runId = $env:GITHUB_RUN_ID; buildAttempt = $package.runAttempt; verificationAttempt = $env:GITHUB_RUN_ATTEMPT
  baselineReleaseAssetId = 816912546; baselineInstallerSha256 = $oldDigest; candidateInstallerSha256 = $package.sha256
  baselineAsarSha256 = $oldAsar; candidateAsarSha256 = $newAsar; installedCommit = $fresh.installedCommit
  sameInstallDirectory = $true; preservedProviderSetting = $true; preservedChromiumSession = $true; databaseHealthy = $true
} | ConvertTo-Json | Set-Content -LiteralPath upgrade-proof.json -Encoding utf8
