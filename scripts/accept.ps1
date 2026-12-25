[CmdletBinding()]
param(
    [string]$Sdk = $env:ANDROID_HOME,
    [ValidateRange(5554,5682)][int]$Port = 5574,
    [ValidateSet('baseline','vision','all','custom','live','healing','studio','replay-python','flows','agent','sdk')][string]$Suite = 'baseline',
    [string]$Plan
)
$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$PSHOME\Modules;" + $env:PSModulePath
if ($Suite -eq 'custom') {
    if (!$Plan) { throw 'Use -Plan with a path to a YAML or JSON test plan' }
    $Plan = (Resolve-Path -LiteralPath $Plan).Path
} elseif ($Plan) { throw '-Plan requires -Suite custom' }
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$sdkFile = Join-Path $root '.local/android-sdk.txt'
if (!$Sdk -and (Test-Path -LiteralPath $sdkFile)) {
    $Sdk = (Get-Content -LiteralPath $sdkFile -Raw -Encoding UTF8).Trim()
}
if (!$Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA 'specroam-android-lab' }
if ($Port % 2) { throw 'Choose an even emulator port' }
$Sdk = (Resolve-Path -LiteralPath $Sdk).Path
$homeDir = Join-Path $root '.local'
$automation = Join-Path $PSScriptRoot 'android'
if (!(Test-Path "$automation\node_modules\appium\build\lib\main.js")) {
    $automation = Join-Path $Sdk 'automation'
}
foreach ($file in @("$Sdk\emulator\emulator.exe", "$Sdk\platform-tools\adb.exe",
    "$Sdk\system-images\android-28\default\x86_64\system.img", "$Sdk\platforms\android-34\android.jar",
    "$Sdk\build-tools\34.0.0\aapt2.exe", "$automation\node_modules\appium\build\lib\main.js")) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing $file. See README.md for prerequisites." }
}
if (!$env:JAVA_HOME) { $env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent (Get-Command javac.exe).Source) }
$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk
$env:ANDROID_USER_HOME = Join-Path $homeDir 'android-user'
$env:ANDROID_AVD_HOME = Join-Path $homeDir 'avd'
$env:Path = "$Sdk\platform-tools;$Sdk\emulator;$env:JAVA_HOME\bin;$env:Path"
$env:SPECROAM_SERIAL = "emulator-$Port"
$env:SPECROAM_REPORTS = Join-Path $root 'reports'
$env:SPECROAM_ROOT = $root
$env:PYTHONUTF8 = '1'
$avd = Join-Path $env:ANDROID_AVD_HOME 'SpecRoam28.avd'
New-Item -ItemType Directory -Force -Path $avd,$env:ANDROID_USER_HOME,$env:SPECROAM_REPORTS | Out-Null
if (!(Test-Path "$avd\config.ini")) { Copy-Item "$PSScriptRoot\android\SpecRoam28.ini" "$avd\config.ini" }
[IO.File]::WriteAllLines("$env:ANDROID_AVD_HOME\SpecRoam28.ini", @('avd.ini.encoding=UTF-8',"path=$avd",'target=android-28'),[Text.UTF8Encoding]::new($false))

function Test-EmulatorOnline {
    return [bool]((adb.exe devices) -match "^$env:SPECROAM_SERIAL\s+device\s*$")
}
function Test-ProjectDevice {
    if (!(Test-EmulatorOnline)) { return $false }
    $name = adb.exe -s $env:SPECROAM_SERIAL emu avd name | Select-Object -First 1
    return ($name -and $name.Trim() -eq 'SpecRoam28')
}
function Invoke-ProjectTask([string]$Task) {
    npm.cmd run $Task
    if ($LASTEXITCODE -ne 0) { throw "npm run $Task failed" }
}

if ($Suite -ne 'sdk') {
    Invoke-ProjectTask 'build'
    Invoke-ProjectTask 'build:apk'
}
if ((adb.exe devices) -match "^$env:SPECROAM_SERIAL\s") { throw "Port $Port already in use. Use -Port with a free even port." }
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$appiumPort = $listener.LocalEndpoint.Port
$listener.Stop()
$env:SPECROAM_APPIUM = "http://127.0.0.1:$appiumPort"
$emulator = $null
$appium = $null
try {
    $options = "-avd SpecRoam28 -port $Port -no-window -no-snapshot -no-audio -no-boot-anim -no-metrics -gpu swiftshader -camera-back none -camera-front none -feature -Vulkan"
    $emulator = Start-Process -WindowStyle Hidden -PassThru -FilePath "$Sdk\emulator\emulator.exe" -ArgumentList $options `
        -WorkingDirectory $Sdk -RedirectStandardOutput "$homeDir\emu.log" -RedirectStandardError "$homeDir\emu.err"
    $appium = Start-Process -WindowStyle Hidden -PassThru -FilePath (Get-Command node.exe).Source -WorkingDirectory $automation `
        -ArgumentList "node_modules\appium\build\lib\main.js --address 127.0.0.1 --port $appiumPort --log-no-colors --log-level info" `
        -RedirectStandardOutput "$homeDir\appium.log" -RedirectStandardError "$homeDir\appium.err"
    Write-Host "Waiting for SpecRoam28 and Appium on $env:SPECROAM_APPIUM ..."
    $ready = $false
    $limit = (Get-Date).AddSeconds(180)
    do {
        Start-Sleep -Seconds 2
        if ($appium.HasExited -or $emulator.HasExited) { throw 'Startup failed. See .local/*.log and .local/*.err' }
        if (!(Test-EmulatorOnline)) { continue }
        if ((adb.exe -s $env:SPECROAM_SERIAL shell getprop sys.boot_completed) -ne '1') { continue }
        try { $ready = (Invoke-RestMethod "$env:SPECROAM_APPIUM/status" -TimeoutSec 3).value.ready } catch { $ready = $false }
    } until ($ready -or (Get-Date) -gt $limit)
    if (!$ready -or !(Test-ProjectDevice)) { throw 'SpecRoam28 or Appium not ready. See .local/*.log and .local/*.err' }
    if ($Suite -eq 'sdk') {
        python -X utf8 tests/installed_sdks.py --android
        if ($LASTEXITCODE -ne 0) { throw 'Installed SDK acceptance failed' }
    }
    if ($Suite -in 'baseline','all') { Invoke-ProjectTask 'test:android' }
    if ($Suite -in 'vision','all') { Invoke-ProjectTask 'test:vision' }
    if ($Suite -eq 'agent') {
        python -X utf8 scripts/python.py tests/agent_accept.py
        if ($LASTEXITCODE -ne 0) { throw 'Agent acceptance failed' }
    }
    if ($Suite -eq 'flows') {
        python -X utf8 scripts/python.py tests/flow_accept.py
        if ($LASTEXITCODE -ne 0) { throw 'Flow acceptance failed' }
    }
    if ($Suite -eq 'replay-python') {
        python -X utf8 scripts/python.py tests/verified_replay.py
        if ($LASTEXITCODE -ne 0) { throw 'Python strict replay failed' }
    }
    if ($Suite -eq 'studio') {
        node.exe dist/packages/studio/job.js
        if ($LASTEXITCODE -ne 0) { throw 'Studio job failed' }
    }
    if ($Suite -eq 'healing') {
        if (!$env:SPECROAM_STUDIO_DIR) { $env:SPECROAM_STUDIO_DIR = Join-Path $env:SPECROAM_REPORTS ('healing-' + [Guid]::NewGuid().ToString('N')) }
        Write-Host "Acceptance evidence: $env:SPECROAM_STUDIO_DIR"
        node.exe dist/tests/healing.js
        if ($LASTEXITCODE -ne 0) { throw 'Healing acceptance failed' }
    }
    if ($Suite -eq 'live') { Invoke-ProjectTask 'test:live:matrix' }
    if ($Suite -eq 'custom') {
        node.exe dist/packages/cli/index.js run $Plan
        if ($LASTEXITCODE -ne 0) { throw "Plan failed with exit code $LASTEXITCODE" }
    }
} finally {
    if ($appium -and !$appium.HasExited) { $appium | Stop-Process }
    if ($emulator -and !$emulator.HasExited) {
        if (Test-ProjectDevice) {
            adb.exe -s $env:SPECROAM_SERIAL emu kill | Out-Null
            [void]$emulator.WaitForExit(20000)
        } else { $emulator | Stop-Process }
    }
}
