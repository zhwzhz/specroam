[CmdletBinding()]
param(
 [switch]$WebOnly,
 [switch]$Generate,
 [switch]$AgentService,
 [switch]$StudioJob,
 [switch]$HealingTest,
 [ValidateSet(768,1024)][int]$ImageTokens=1024,
 [string]$Plan,
 [ValidateSet('normal','renamed','moved','seller-renamed')][string]$Layout='normal',
 [string]$Sdk = $env:ANDROID_HOME,
 [ValidateRange(5554,5682)][int]$Port = 5574
)
$ErrorActionPreference='Stop'
# npm may inherit PowerShell 7's module search path while launching Windows PowerShell.
$env:PSModulePath = "$PSHOME\Modules;" + $env:PSModulePath
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1" -Force
if ($Plan) { $Plan=(Resolve-Path -LiteralPath $Plan).Path }
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$loc=Join-Path (Get-Location) '.local\vlm'
if (!(Test-Path "$loc\bin\llama-server.exe")) { throw 'Run python scripts/install-vlm.py first.' }
$weights='Qwen3VL-2B-Instruct-Q4_K_M.gguf'
$projector='mmproj-Qwen3VL-2B-Instruct-F16.gguf'
$expected='089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae'
$vision='c3d5afbef5287953acd57b4043d2269456e5761a4eaccb3b71b062996970aea5'
if ((Get-FileHash "$loc\$weights").Hash -ne $expected -or (Get-FileHash "$loc\$projector").Hash -ne $vision) {
    throw 'Unexpected model hash. Check the pinned artifacts and rerun the installer.'
}
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$vlmPort=$listener.LocalEndpoint.Port
$listener.Stop()
$env:VISION_BASE_URL="http://127.0.0.1:$vlmPort/v1"
$env:SPECROAM_VISION_REVISION="Qwen3VL-b13665-$ImageTokens-$expected-$vision"
$env:SPECROAM_ALLOW_REMOTE_VISION='0'
$env:SPECROAM_VISION_PLUGIN=''
$env:VISION_API_KEY=[Guid]::NewGuid().ToString('N')+[Guid]::NewGuid().ToString('N')
if ($AgentService) { $env:VISION_API_KEY=$env:SPECROAM_AGENT_KEY }
$env:LLAMA_API_KEY=$env:VISION_API_KEY
$env:SPECROAM_REPORTS=Join-Path (Get-Location) 'reports'
$env:SPECROAM_LAYOUT=$Layout
$flags="-m $weights --mmproj $projector -a qwen3-vl-2b-local --host 127.0.0.1 --port $vlmPort -t 5 -tb 5 -c 4096 -np 1 -ngl 0 --no-webui --image-max-tokens $ImageTokens --no-warmup"
$flags += ' --cors-origins localhost'
if ($ImageTokens -eq 1024) { $flags += ' --image-min-tokens 1024' }
$server=$null
try {
    $server=Start-Process -WindowStyle Hidden -WorkingDirectory $loc -FilePath "$loc\bin\llama-server.exe" -ArgumentList $flags `
        -RedirectStandardError "$loc\live.log" -RedirectStandardOutput "$loc\live.out" -PassThru
    $ready=$false
    $limit=(Get-Date).AddSeconds(90)
    while (!$ready -and (Get-Date) -lt $limit) {
        Start-Sleep -Seconds 1
        if ($server.HasExited) { throw 'llama-server failed to start. See .local/vlm/live.log' }
        try { $ready=(Invoke-RestMethod "http://127.0.0.1:$vlmPort/health" -Headers @{Authorization="Bearer $env:VISION_API_KEY"} -TimeoutSec 2).status -eq 'ok' } catch { $ready=$false }
    }
    if (!$ready) { throw 'Model load deadline exceeded.' }
    Write-Host "Local Qwen3-VL-2B ready at $env:VISION_BASE_URL"
    if ($AgentService) {
        [Console]::WriteLine("AGENT_READY $env:VISION_BASE_URL")
        [void][Console]::ReadLine()
    } elseif ($Generate) {
        node.exe dist/packages/flow/qwen.js
        if ($LASTEXITCODE -ne 0) { throw 'Generation failed' }
    } elseif ($HealingTest) {
        & "$PSScriptRoot\accept.ps1" -Suite healing -Port $Port -Sdk $Sdk
    } elseif ($StudioJob) {
        if ($WebOnly) {
            node.exe dist/packages/studio/job.js
            if ($LASTEXITCODE -ne 0) { throw 'Studio job failed' }
        } else { & "$PSScriptRoot\accept.ps1" -Suite studio -Port $Port -Sdk $Sdk }
    } elseif ($WebOnly) {
        npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Compilation failed' }
        if ($Plan) { node.exe dist/examples/checkout.js $Plan --web }
        else { node.exe dist/tests/live.js --web }
        if ($LASTEXITCODE -ne 0) { throw 'Web acceptance failed' }
    } elseif ($Plan) {
        & "$PSScriptRoot\accept.ps1" -Suite custom -Plan $Plan -Port $Port -Sdk $Sdk
    } else {
        & "$PSScriptRoot\accept.ps1" -Suite live -Port $Port -Sdk $Sdk
    }
    if (!$AgentService -and !$Generate -and !$Plan -and !$StudioJob -and !$HealingTest) {
        if ($WebOnly) { node.exe scripts/live-report.cjs --web }
        else { node.exe scripts/live-report.cjs }
        if ($LASTEXITCODE -ne 0) { throw 'Report generation failed' }
        $summary = if ($WebOnly) { 'web' } else { 'acceptance' }
        $batch=(Get-Content "reports/live/$summary.json" -Raw | ConvertFrom-Json).batch
        if ($batch -notmatch '^[a-f0-9-]{36}$') { throw 'Invalid batch ID' }
        Get-Content "$loc\live.log" | Select-String 'total time|prompt eval|mmproj|version:|build:' | ForEach-Object { $_.Line } | Set-Content "reports/live/$batch/runtime-timings.txt" -Encoding UTF8
    }
} finally {
    if ($server -and !$server.HasExited) { $server | Stop-Process }
}
