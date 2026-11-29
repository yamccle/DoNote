<#
[INPUT]: 编译 AiCredentialStore.cs 与 AiCredentialProbe.cs 到独立临时目录。
[OUTPUT]: 依次执行 save / check / forget 探针测试，验证外部助手令牌加密落盘且无明文残留。
[POS]: 桌面端外部助手凭证 DPAPI 加密存储的独立回归测试脚本。
[PROTOCOL]: Update this header on change, then check AGENTS.md
#>
$ErrorActionPreference = 'Stop'
$root = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path ('ai-credential-qa-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Force $root
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$probe = Join-Path $root 'probe.exe'
& $csc /nologo /target:exe /platform:x64 /codepage:65001 "/out:$probe" /reference:System.Security.dll /reference:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'AiCredentialStore.cs') (Join-Path $PSScriptRoot 'AiCredentialProbe.cs')
if ($LASTEXITCODE -ne 0) { throw 'Credential probe compilation failed.' }
$data = Join-Path $root 'Data'
foreach ($action in 'save','check','forget') {
    & $probe $data $action
    if ($LASTEXITCODE -ne 0) { throw "Credential probe failed: $action" }
}
Write-Output "Credential QA directory: $root"
