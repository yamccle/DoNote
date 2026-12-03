<#
[INPUT]: 读取干净的 Git 提交、锁定的运行依赖包和旧版完整包。
[OUTPUT]: 生成 Windows 更新包和发布记录。记录云备份、更新链与工作台等验证结果。
[POS]: 正式发布入口。验证在独立目录运行。
[PROTOCOL]: Update this header on change, then check AGENTS.md
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidatePattern('^r[1-9][0-9]*$')][string]$Revision,
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [Parameter(Mandatory=$true)][string]$RuntimeArchive,
    [Parameter(Mandatory=$true)][string]$PreviousReleaseZip,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [switch]$KeepStage,
    [switch]$SkipSetupInstallerTest
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path.Replace('\','/')
$runtime = (Resolve-Path -LiteralPath $RuntimeArchive).Path
$previous = (Resolve-Path -LiteralPath $PreviousReleaseZip).Path
$destination = [IO.Path]::GetFullPath($OutputDirectory)
$published = Join-Path $destination $Revision
$gitArgs = @('-c', "safe.directory=$repo", '-C', $repo)
$sourceCommit = & git @gitArgs rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0) { throw '无法读取正式源码提交。' }
$changes = & git @gitArgs status --porcelain
if ($LASTEXITCODE -ne 0 -or $changes) { throw '请先提交源码改动再发布。' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$tempParent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$temp = Join-Path $tempParent ('donote-release-' + [Guid]::NewGuid().ToString('N'))
$incoming = Join-Path $destination ('.incoming-' + $Revision + '-' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
    if (Test-Path -LiteralPath $published) { throw "发布目录已存在 $published。" }
    $baseline = Join-Path $temp 'baseline'
    [void][IO.Directory]::CreateDirectory($baseline)
    $baseManifestPath = Join-Path $baseline 'release-manifest.json'
    $previousArchive = [IO.Compression.ZipFile]::OpenRead($previous)
    try {
        $entry = $previousArchive.GetEntry('release-manifest.json')
        if (!$entry) { throw '旧版完整包缺少版本清单。' }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $baseManifestPath)
    } finally { $previousArchive.Dispose() }
    $base = Get-Content -Raw -LiteralPath $baseManifestPath | ConvertFrom-Json
    if ($base.baseVersion -or [version]$Version -le [version]$base.version) {
        throw '请使用更早的完整包作为升级基线。'
    }
    $fullName = "DoNote-Windows-x64-$Revision.zip"
    $setupName = "DoNote-Setup-x64-$Revision.exe"
    $updateName = "DoNote-Update-$($base.version)-to-$Revision.zip"
    $reportName = "DoNote-$Revision-release.json"
    $archive = Join-Path $temp 'source.zip'
    $source = Join-Path $temp 'source'
    & git @gitArgs archive --format=zip "--output=$archive" $sourceCommit
    if ($LASTEXITCODE -ne 0) { throw '无法导出源码提交。' }
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $source)
    $desktop = Join-Path $source 'work/desktop'
    $tests = Join-Path $source 'tools/tests'
    $stage = Join-Path $temp 'stage'
    $patch = Join-Path $temp $updateName
    $full = Join-Path $temp $fullName
    $setup = Join-Path $temp $setupName

    & (Join-Path $desktop 'build.ps1') -RuntimeArchive $runtime -Output $stage -ReleaseVersion $Version -SourceCommit $sourceCommit
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-static-gate.mjs')
    if ($LASTEXITCODE -ne 0) { throw '前端静态符号与体量门禁验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-release-consistency.mjs')
    if ($LASTEXITCODE -ne 0) { throw '发布修订号与文档版本一致性校验失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-sync-and-crdt.mjs')
    if ($LASTEXITCODE -ne 0) { throw '批注 CRDT 与多账号附件归属隔离验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-browser-audit.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw 'CSP 严格策略、万级 DOM 检索与并发批注合并审计验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-research-studio.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw '课题研究工坊、多模态证据校验与 MCP 证据只读工具回归验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'repro-highlight.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw '真实 PDF 引用高亮与返回悬浮条回归验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-md-preview.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw 'Markdown 预览渲染回归验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-reasoning.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw '思考强度档位与推理增量回归验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-ppt-media.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw 'PPT 内嵌视频播放与交互预览回归验证失败。' }
    & (Join-Path $desktop 'make-update-patch.ps1') -Baseline $baseline -Target $stage -Destination $patch -BaseVersion $base.version -ReleaseVersion $Version
    if ($LASTEXITCODE -ne 0) { throw '增量更新补丁构建失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-workspace.mjs') (Join-Path $stage 'workspace')
    if ($LASTEXITCODE -ne 0) { throw '工作台回归验证失败。' }
    & (Join-Path $stage 'ai-bridge/node.exe') (Join-Path $tests 'test-cloud-backup.mjs')
    if ($LASTEXITCODE -ne 0) { throw '云备份传输回归验证失败。' }
    & (Join-Path $stage 'video-runtime/python.exe') (Join-Path $tests 'test-translation-acceleration.py')
    if ($LASTEXITCODE -ne 0) { throw '文献翻译加速回归验证失败。' }
    & (Join-Path $tests 'test-release-update.ps1') -PreviousReleaseZip $previous -UpdateZip $patch
    if ($LASTEXITCODE -ne 0) { throw '本地更新覆盖与回滚验证失败。' }
    & (Join-Path $tests 'test-update-chain.ps1')
    if ($LASTEXITCODE -ne 0) { throw '在线多步更新规划与回滚验证失败。' }
    & (Join-Path $desktop 'package-release.ps1') -Source $stage -Destination $full
    if ($LASTEXITCODE -ne 0) { throw '完整便携包打包与自检失败。' }
    & (Join-Path $desktop 'make-installer.ps1') -PackageZip $full -Destination $setup
    if ($LASTEXITCODE -ne 0) { throw '用户级安装器打包与自检失败。' }
    if (!$SkipSetupInstallerTest) {
        & (Join-Path $tests 'test-setup-installer.ps1')
        if ($LASTEXITCODE -ne 0) { throw '安装器覆盖升级与安全卸载验证失败。' }
    } else {
        Write-Warning '已按调用方要求跳过安装器覆盖升级测试（DoNote 正在运行）。发布记录不会包含 setup-installer。'
    }

    $manifestPath = Join-Path $stage 'release-manifest.json'
    $manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    $artifactEntries = @(foreach ($item in $patch,$full,$setup) {
        [ordered]@{ name = [IO.Path]::GetFileName($item); sha256 = (Get-FileHash -LiteralPath $item).Hash.ToLowerInvariant() }
    })
    $signingKeyPath = if ($env:DONOTE_RELEASE_SIGNING_KEY) {
        $env:DONOTE_RELEASE_SIGNING_KEY
    } else {
        Join-Path (Split-Path -Parent $repo) '.donote-signing/release-signing-private.xml'
    }
    if (!(Test-Path -LiteralPath $signingKeyPath)) {
        throw "未找到发布签名私钥：$signingKeyPath（可通过环境变量 DONOTE_RELEASE_SIGNING_KEY 指定仓库外的私钥 XML）。"
    }
    $canonicalLines = [System.Collections.Generic.List[string]]::new()
    $canonicalLines.Add('donote-release-v1')
    $canonicalLines.Add("revision=$($Revision.Trim())")
    $canonicalLines.Add("version=$($Version.Trim())")
    $canonicalLines.Add("baseVersion=$($base.version.Trim())")
    foreach ($art in ($artifactEntries | Sort-Object { $_.name.ToLowerInvariant() })) {
        $canonicalLines.Add("artifact:$($art.name.ToLowerInvariant())=$($art.sha256.ToLowerInvariant())")
    }
    $canonicalBytes = [Text.Encoding]::UTF8.GetBytes(($canonicalLines -join "`n") + "`n")
    $rsaSigner = [System.Security.Cryptography.RSACryptoServiceProvider]::new()
    try {
        $rsaSigner.PersistKeyInCsp = $false
        $rsaSigner.FromXmlString([IO.File]::ReadAllText($signingKeyPath, [Text.Encoding]::UTF8))
        $sigBytes = $rsaSigner.SignData($canonicalBytes, [System.Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'))
        $signatureBase64 = [Convert]::ToBase64String($sigBytes)
    } finally {
        $rsaSigner.Clear()
    }

    $report = [ordered]@{
        revision = $Revision
        version = $Version
        baseVersion = $base.version
        previousArchiveSha256 = (Get-FileHash -LiteralPath $previous).Hash.ToLowerInvariant()
        provenance = $manifest.provenance
        checks = @(@('static-gate', 'workspace', 'cloud-backup-transport', 'translation-acceleration', 'upgrade-and-rollback', 'online-update-chain', 'setup-installer', 'package-checksums', 'rsa-manifest-signature') | Where-Object { $_ -ne 'setup-installer' -or !$SkipSetupInstallerTest })
        artifacts = $artifactEntries
        signatureAlgorithm = 'RSA-SHA256'
        signature = $signatureBase64
    }
    [void][IO.Directory]::CreateDirectory($incoming)
    [IO.File]::Copy($full, (Join-Path $incoming $fullName))
    [IO.File]::Copy($setup, (Join-Path $incoming $setupName))
    [IO.File]::Copy($patch, (Join-Path $incoming $updateName))
    $reportPath = Join-Path $incoming $reportName
    [IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 6))
    $checksumLines = @(foreach ($item in $setup, $full, $patch, $reportPath) {
        $hash = (Get-FileHash -LiteralPath $item -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $([IO.Path]::GetFileName($item))"
    })
    [IO.File]::WriteAllText((Join-Path $incoming 'SHA256SUMS.txt'), ($checksumLines -join "`n") + "`n", [Text.UTF8Encoding]::new($false))
    [IO.Directory]::Move($incoming, $published)
    Get-ChildItem -LiteralPath $published
} finally {
    if ((Test-Path -LiteralPath $incoming) -and
        (Split-Path -Parent ([IO.Path]::GetFullPath($incoming))) -eq $destination.TrimEnd('\') -and
        (Split-Path -Leaf $incoming) -match '^\.incoming-r[1-9][0-9]*-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $incoming -Recurse -Force
    }
    if ($KeepStage) {
        Write-Host "构建目录 $temp"
    } elseif ((Test-Path -LiteralPath $temp) -and
              (Split-Path -Parent ([IO.Path]::GetFullPath($temp))) -eq $tempParent -and
              (Split-Path -Leaf $temp) -match '^donote-release-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}
