$ErrorActionPreference = 'Stop'

$webRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent $webRoot
$tauriRoot = Join-Path $webRoot 'src-tauri'
$installerScript = Join-Path $tauriRoot 'target\release\nsis\x64\installer.nsi'
$compiledInstaller = Join-Path $tauriRoot 'target\release\nsis\x64\nsis-output.exe'
$releaseInstaller = $null
$makensis = Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'

Push-Location $webRoot
try {
    $version = (Get-Content -LiteralPath (Join-Path $repoRoot 'VERSION') -Raw).Trim().TrimStart('v')
    $packageVersion = (Get-Content -LiteralPath (Join-Path $webRoot 'package.json') -Raw | ConvertFrom-Json).version
    $tauriVersion = (Get-Content -LiteralPath (Join-Path $tauriRoot 'tauri.conf.json') -Raw | ConvertFrom-Json).version
    $cargoVersion = [regex]::Match((Get-Content -LiteralPath (Join-Path $tauriRoot 'Cargo.toml') -Raw), '(?m)^version\s*=\s*"([^"]+)"').Groups[1].Value
    $lockVersion = [regex]::Match((Get-Content -LiteralPath (Join-Path $tauriRoot 'Cargo.lock') -Raw), '(?s)\[\[package\]\]\s*name\s*=\s*"infinite-canvas-desktop"\s*version\s*=\s*"([^"]+)"').Groups[1].Value
    $lockfileVersion = [regex]::Match((Get-Content -LiteralPath (Join-Path $webRoot 'package-lock.json') -Raw), '(?m)^\s*"version"\s*:\s*"([^"]+)"').Groups[1].Value
    $versions = @($packageVersion, $tauriVersion, $cargoVersion, $lockVersion, $lockfileVersion)
    if ($versions | Where-Object { $_ -ne $version }) {
        throw "Version mismatch: VERSION=$version; package/config/Cargo/lock versions=$($versions -join ', ')."
    }
    $releaseInstaller = Join-Path $tauriRoot "target\release\bundle\nsis\Infinite-Canvas-Robin-Version_${version}_x64-setup.exe"

    $agentSource = Join-Path $repoRoot 'canvas-agent'
    $stagingName = "canvas-agent-bundle-" + [Guid]::NewGuid().ToString("N")
    $staging = Join-Path $tauriRoot "target\release\$stagingName"
    $runtime = Join-Path $staging 'canvas-agent-runtime'
    New-Item -ItemType Directory -Path $runtime | Out-Null
    Push-Location $agentSource
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'Canvas Agent build failed.' }
    } finally { Pop-Location }
    foreach ($entry in @('dist', 'package.json', 'package-lock.json', 'agent-instructions.md', 'managed-desktop.mjs')) {
        Copy-Item -LiteralPath (Join-Path $agentSource $entry) -Destination $runtime -Recurse
    }
    Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination (Join-Path $runtime 'node.exe')
    $buildInputs = Get-ChildItem -LiteralPath $runtime -File -Recurse | Sort-Object FullName
    $hasher = [Security.Cryptography.SHA256]::Create()
    try {
        $buildId = ($buildInputs | ForEach-Object {
            $stream = [IO.File]::OpenRead($_.FullName)
            try { [Convert]::ToBase64String($hasher.ComputeHash($stream)) }
            finally { $stream.Dispose() }
        }) -join ''
    } finally { $hasher.Dispose() }
    [IO.File]::WriteAllText((Join-Path $runtime 'build-id'), $buildId)
    Push-Location $runtime
    try {
        npm ci --omit=dev --omit=optional --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Canvas Agent runtime dependency installation failed.' }
    } finally { Pop-Location }
    $archive = Join-Path $staging 'canvas-agent-runtime.zip'
    & (Join-Path $env:SystemRoot 'System32\tar.exe') --exclude './node_modules/@openai/codex' -a -cf $archive -C $runtime .
    if ($LASTEXITCODE -ne 0) { throw 'Canvas Agent archive creation failed.' }
    $overridePath = Join-Path $staging 'release.json'
    $resourcePaths = @{}
    $resourcePaths["target/release/$stagingName/canvas-agent-runtime.zip"] = 'canvas-agent-runtime.zip'
    $resourcePaths["target/release/$stagingName/canvas-agent-runtime/build-id"] = 'canvas-agent-build'
    $override = @{ bundle = @{ resources = $resourcePaths } } | ConvertTo-Json -Depth 5
    [IO.File]::WriteAllText($overridePath, $override)
    npm run desktop:build -- --config $overridePath
    if ($LASTEXITCODE -ne 0) { throw 'Tauri release build failed.' }

    if (-not (Test-Path -LiteralPath $installerScript)) {
        throw "NSIS installer script was not generated: $installerScript"
    }
    if (-not (Test-Path -LiteralPath $makensis)) {
        throw "NSIS compiler was not found: $makensis"
    }

    $content = [IO.File]::ReadAllText($installerScript)
    $reinstallPattern = '(?s)    ; Check the first radio button.*?    \$\{NSD_SetFocus\} \$R2'
    $reinstallMatches = [regex]::Matches($content, $reinstallPattern)
    if ($reinstallMatches.Count -ne 1) {
        throw "Expected one generated reinstall-page default block, found $($reinstallMatches.Count)."
    }

    $reinstallReplacement = @'
    ; Preserve existing canvas and API settings by default during upgrades.
    ; Users can still choose to uninstall the previous version explicitly.
    ${If} $ReinstallPageCheck <> 1
      SendMessage $R3 ${BM_SETCHECK} ${BST_CHECKED} 0
    ${Else}
      SendMessage $R2 ${BM_SETCHECK} ${BST_CHECKED} 0
    ${EndIf}

    ${NSD_SetFocus} $R3
'@
    $content = [regex]::Replace($content, $reinstallPattern, $reinstallReplacement.TrimEnd(), 1)

    $onInitMarker = 'Function .onInit'
    if (-not $content.Contains($onInitMarker)) {
        throw 'The generated NSIS .onInit function was not found.'
    }
    if ($content.Contains('MUI_LANGDLL_WINDOWTITLE')) {
        throw 'The generated installer already contains custom language dialog text. Review before changing it.'
    }

    $languageDefaults = @'
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_WINDOWTITLE "Installer Language / 安装程序语言"
!define MUI_LANGDLL_INFO "Select Chinese or English / 请选择中文或英文"

Function .onInit
  ; Use Simplified Chinese as the default on each run, including upgrades.
  StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
'@
    $content = $content.Replace($onInitMarker, $languageDefaults.TrimEnd())

    $languageDialogMarker = '    !insertmacro MUI_LANGDLL_DISPLAY'
    if (-not $content.Contains($languageDialogMarker)) {
        throw 'The generated NSIS language selector call was not found.'
    }
    $languageDialogSetup = @'
    ; Ignore the previous installer's saved language so each setup starts in Simplified Chinese.
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"
    StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
    !insertmacro MUI_LANGDLL_DISPLAY
'@
    $content = $content.Replace($languageDialogMarker, $languageDialogSetup.TrimEnd())

    if (-not $content.Contains('!insertmacro MUI_LANGUAGE "SimpChinese"') -or
        -not $content.Contains('!insertmacro MUI_LANGUAGE "English"')) {
        throw 'The generated installer does not contain both Simplified Chinese and English language tables.'
    }
    if (-not $content.Contains('SendMessage $R3 ${BM_SETCHECK} ${BST_CHECKED} 0')) {
        throw 'The generated installer was not updated to default to Do not uninstall.'
    }

    [IO.File]::WriteAllText($installerScript, $content, [Text.UTF8Encoding]::new($false))
    & $makensis '-INPUTCHARSET' 'UTF8' $installerScript
    if ($LASTEXITCODE -ne 0) {
        throw "makensis failed with exit code $LASTEXITCODE"
    }
    if (-not (Test-Path -LiteralPath $compiledInstaller)) {
        throw "The patched installer was not produced: $compiledInstaller"
    }

    Copy-Item -LiteralPath $compiledInstaller -Destination $releaseInstaller -Force
}
finally {
    Pop-Location
}
