<#
[INPUT]: 编译网页采集和桌面宿主源码与 DesktopHostProbe.cs。
[OUTPUT]: 验证 DoNote.exe 完整 C# 5 编译通过，并核验崩溃日志落盘与真实 DNS 防 SSRF 拦截。
[POS]: 桌面宿主稳定性、异步 I/O 改造与安全边界的自动化门禁脚本。
[PROTOCOL]: Update this header on change, then check AGENTS.md
#>
param(
    [string]$SdkLib = 'H:\DoNote',
    [switch]$CaptureProbe,
    [string]$CaptureUrl = ""
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$desktop = Join-Path $repo 'work\desktop'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('donote-host-test-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Force $tempRoot

try {
    $core = Join-Path $SdkLib 'Microsoft.Web.WebView2.Core.dll'
    $forms = Join-Path $SdkLib 'Microsoft.Web.WebView2.WinForms.dll'
    if (!(Test-Path -LiteralPath $core)) {
        throw "WebView2 SDK assembly not found at $core"
    }

    $captionResources = @(
        "/resource:$desktop\caption-wordmark.png,DoNote.CaptionWordmark.png"
        "/resource:$desktop\caption-wordmark-dark.png,DoNote.CaptionWordmark.Dark.png"
    )
    $hostOut = Join-Path $tempRoot 'DoNote.exe'
    $sources = @(
        "$desktop\Program.cs",
        "$desktop\DesktopDiagnostics.cs",
        "$desktop\ProcessSupervisor.cs",
        "$desktop\VideoTranscribe.cs",
        "$desktop\VideoSubtitleTranslation.cs",
        "$desktop\AiCredentials.cs",
        "$desktop\AiModelServices.cs",
        "$desktop\AiPortableVault.cs",
        "$desktop\AiChatProxy.cs",
        "$desktop\AiReasoning.cs",
        "$desktop\AiCredentialStore.cs",
        "$desktop\WindowChrome.cs",
        "$desktop\ThemePackHost.cs",
        "$desktop\ThemePackSync.cs",
        "$desktop\WebCaptureHost.cs",
        "$desktop\WebCaptureStage.cs",
        "$desktop\WebPageWindow.cs",
        "$desktop\TranslationProviders.cs",
        "$desktop\LocalLlmTranslation.cs",
        "$desktop\LargeBackup.cs",
        "$desktop\FolderSync.cs",
        "$desktop\PrivateSyncHost.cs",
        "$desktop\MinerUReflow.cs",
        "$desktop\DocumentTranslation.cs",
        "$desktop\InstallationLayoutMigration.cs",
        "$desktop\LocalUpdate.cs",
        "$desktop\OnlineUpdateFeed.cs",
        "$desktop\OnlineUpdatePlan.cs",
        "$desktop\UpdatePackage.cs"
    )
    if (Test-Path -LiteralPath "$desktop\UpdateSignature.cs") {
        $sources += "$desktop\UpdateSignature.cs"
    }
    & $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$hostOut" "/win32manifest:$desktop\app.manifest" @captionResources /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll /reference:System.Security.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/reference:$core" "/reference:$forms" @sources
    if ($LASTEXITCODE -ne 0) { throw 'DoNote.exe C# 5 compilation failed.' }

    if ($CaptureProbe) {
        $captureOut = Join-Path $tempRoot 'CaptureProbe.exe'
        Copy-Item -LiteralPath $core,$forms,(Join-Path $SdkLib 'WebView2Loader.dll') -Destination $tempRoot
        & $csc /nologo /target:exe /main:WorkspaceWindow /platform:x64 /codepage:65001 "/out:$captureOut" @captionResources /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll /reference:System.Security.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/reference:$core" "/reference:$forms" @sources "$PSScriptRoot\WebCaptureProbe.cs"
        if ($LASTEXITCODE) { throw 'Web capture probe build failed.' }
        if ($CaptureUrl) {
            $probeBridge = New-Item -ItemType Directory -Path (Join-Path $tempRoot 'ai-bridge/workers') -Force
            Copy-Item -LiteralPath "$desktop/web-fetch.mjs","$desktop/site-adapters.mjs" -Destination $probeBridge.FullName
            Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination (Join-Path $tempRoot 'ai-bridge/node.exe')
            & $captureOut $tempRoot $CaptureUrl (Join-Path $repo 'outputs/web-v2-qa')
        } else { & $captureOut $tempRoot }
        if ($LASTEXITCODE) { throw 'Web capture probe failed.' }
    }
    $probeOut = Join-Path $tempRoot 'DesktopHostProbe.exe'
    & $csc /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 "/out:$probeOut" /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "$desktop\DesktopDiagnostics.cs" "$desktop\UpdateSignature.cs" "$desktop\UpdatePackage.cs" "$desktop\SetupPackage.cs" "$PSScriptRoot\DesktopHostProbe.cs"
    if ($LASTEXITCODE -ne 0) { throw 'DesktopHostProbe.exe compilation failed.' }

    $probeOutput = & $probeOut $tempRoot
    if ($LASTEXITCODE -ne 0 -or ($probeOutput -join "`n") -notmatch 'DESKTOP_HOST_PROBE_OK') {
        throw "DesktopHostProbe failed: $($probeOutput -join '; ')"
    }
    Write-Host 'PASS: test-desktop-host (C# 5 build + crash diagnostics + DNS SSRF guard)'
} finally {
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
