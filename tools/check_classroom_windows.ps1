#requires -Version 5.1
<#
.SYNOPSIS
    在 Windows x64 普通账号下验收学校提供的课堂 ZIP。默认浏览器会打开课堂首页。
.EXAMPLE
    .\tools\check_classroom_windows.ps1 -ZipPath C:\课程\课堂版.zip -ExpectedSha256 <学校公布的64位校验值>
#>
param(
    [Parameter(Mandatory = $true)] [string] $ZipPath,
    [Parameter(Mandatory = $true)] [ValidatePattern('^[a-fA-F0-9]{64}$')] [string] $ExpectedSha256
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$architecture = $env:PROCESSOR_ARCHITECTURE
if ($env:PROCESSOR_ARCHITEW6432) { $architecture = $env:PROCESSOR_ARCHITEW6432 }
if ($env:OS -ne 'Windows_NT' -or $architecture -ne 'AMD64') {
    throw '请在 Windows x64 学生机上运行。'
}
$zip = (Get-Item -LiteralPath $ZipPath).FullName
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
if ($hash -ne $ExpectedSha256) { throw 'ZIP 校验值与学校公布的值不同。' }

# Probe with an exclusive bind. An occupied or restricted port ends this check.
$probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 5318)
try {
    $probe.ExclusiveAddressUse = $true
    $probe.Start()
} catch {
    throw '本机 5318 端口已被占用或受限。请在空闲的试点机上运行。'
} finally {
    $probe.Stop()
}

function Read-ClassroomPage([string] $Route) {
    $request = [Net.HttpWebRequest]::Create('http://127.0.0.1:5318/' + $Route)
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = 2000
    $response = $request.GetResponse()
    try {
        if ($response.StatusCode -ne 200) { throw "HTTP $($response.StatusCode)" }
        $reader = [IO.StreamReader]::new($response.GetResponseStream(), [Text.Encoding]::UTF8)
        try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
    } finally {
        $response.Dispose()
    }
}

function Start-TestBatch {
    $batch = Start-Process -FilePath $env:ComSpec -ArgumentList '/d /c .\启动仿真.bat' `
        -WorkingDirectory $releaseRoot -PassThru
    $shells.Add($batch)
    return $batch
}

function Wait-ClassroomReady($Batch) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt 60) {
        if ($Batch.HasExited) { throw "启动窗口提前退出，退出码 $($Batch.ExitCode)。" }
        try {
            $statusText = Read-ClassroomPage '__classroom/status'
        } catch [Net.WebException] {
            Start-Sleep -Milliseconds 200
            continue
        }
        $status = $statusText | ConvertFrom-Json
        if ($status.product -cne 'yalong-offline-classroom' -or $status.release_id -cne $manifest.release_id -or
            $status.version -cne $manifest.version) {
            throw '固定地址上的产品、版本或发行标识与本次解压的包不一致。'
        }
        $page = Read-ClassroomPage ''
        if ($page -notmatch 'bpx/' -or $page -notmatch 'wrist/') { throw '课堂首页缺少课程入口。' }
        return [Math]::Round($timer.Elapsed.TotalSeconds, 2)
    }
    throw '启动后 60 秒内未收到课堂状态。请查看启动窗口与 %TEMP%\yalong-classroom.log。'
}

# The unique extraction path identifies only this script's embedded interpreter.
function Get-TestPython {
    Get-Process -Name python -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $pythonExe }
}

function Stop-TestProcesses {
    foreach ($batch in $shells) {
        if (-not $batch.HasExited) {
            $batch.Kill()
            if (-not $batch.WaitForExit(5000)) { throw '试跑的 BAT 窗口关闭超时。' }
        }
    }
    foreach ($python in @(Get-TestPython)) {
        $python.Kill()
        if (-not $python.WaitForExit(5000)) { throw '试跑的 Python 服务关闭超时。' }
    }
}

$stage = Join-Path ([IO.Path]::GetTempPath()) ('课堂 验收 ' + [guid]::NewGuid().ToString('N'))
$shells = [Collections.Generic.List[Diagnostics.Process]]::new()
$pythonExe = ''
try {
    Expand-Archive -LiteralPath $zip -DestinationPath $stage
    $folders = @(Get-ChildItem -LiteralPath $stage -Directory)
    if ($folders.Count -ne 1) { throw 'ZIP 顶层应有一个版本目录。' }
    $releaseRoot = $folders[0].FullName
    $pythonExe = (Get-Item -LiteralPath (Join-Path $releaseRoot 'launcher\python\python.exe')).FullName
    $manifest = Get-Content -LiteralPath (Join-Path $releaseRoot 'manifest.json') -Encoding UTF8 -Raw | ConvertFrom-Json

    $first = Start-TestBatch
    $firstSeconds = Wait-ClassroomReady $first
    $server = @(Get-TestPython)
    if ($server.Count -ne 1) { throw '服务未使用本次解压目录内的 Python。' }
    $duplicate = Start-TestBatch
    if (-not $duplicate.WaitForExit(60000) -or $duplicate.ExitCode -ne 0) {
        throw '第二次启动未正常复用课堂服务。'
    }
    $active = @(Get-TestPython)
    if ($active.Count -ne 1 -or $active[0].Id -ne $server[0].Id -or $first.HasExited) {
        throw '重复启动后，本次试跑的服务进程发生变化。'
    }
    Stop-TestProcesses

    $restart = Start-TestBatch
    $restartSeconds = Wait-ClassroomReady $restart
    if (@(Get-TestPython).Count -ne 1) { throw '重启后未发现本包的 Python 服务。' }
    [pscustomobject]@{
        Result = '通过'
        Version = $manifest.version
        ReleaseId = $manifest.release_id
        ZipSha256 = $hash
        Windows = [Environment]::OSVersion.VersionString
        FirstHttpReadySeconds = $firstSeconds
        RestartHttpReadySeconds = $restartSeconds
        CheckedAt = [DateTimeOffset]::Now.ToString('o')
    }
} finally {
    if ($pythonExe) { Stop-TestProcesses }
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
