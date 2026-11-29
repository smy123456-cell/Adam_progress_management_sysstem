# ============================================================
#  本地改完 → 一键部署到 192.168.1.121
#
#  为什么不用仓库里的 deploy.ps1：
#    那个脚本依赖 scripts\stop.bat + app.pid 停服务，但这台远端的
#    服务是计划任务 \RoboMasterDashboard 托管（SYSTEM 身份），
#    app.pid 里的 PID 是过期的，stop.bat 会"假停成功"，
#    随后 start.bat 再起一个实例 → 端口冲突 → 误判部署成功。
#    这里改成用计划任务本身来停/起，和实际监管方式一致。
#
#  用法（在仓库根目录下）：
#    powershell -ExecutionPolicy Bypass -File .\scripts\deploy_121.ps1
#    powershell -ExecutionPolicy Bypass -File .\scripts\deploy_121.ps1 -SkipDist
# ============================================================
param(
    [string]$RemoteHost = '192.168.1.121',
    [string]$RemoteUser = 'Administrator',
    [string]$Key        = "$env:USERPROFILE\.ssh\id_ed25519",
    [string]$RemoteDir  = 'C:\RoboMasterDashboard',
    [string]$TaskName   = '\RoboMasterDashboard',
    [switch]$SkipDist
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sshOpts = @('-o','BatchMode=yes','-o','ConnectTimeout=10','-o','UpdateHostKeys=no')

function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }
function Step($m) { Write-Host ""; Write-Host "==== $m ====" -ForegroundColor Cyan }

function Invoke-Remote([string]$Cmd) {
    $out = ssh @sshOpts -i $Key "$RemoteUser@$RemoteHost" $Cmd 2>&1
    return @{ Ok = ($LASTEXITCODE -eq 0); Code = $LASTEXITCODE; Out = ($out -join "`n") }
}

function Send-Files([string[]]$Paths) {
    $a = @('-o','BatchMode=yes','-o','UpdateHostKeys=no','-i',$Key,'-r') + $Paths +
         @("$RemoteUser@${RemoteHost}:$($RemoteDir -replace '\\','/')/")
    $out = scp @a 2>&1
    return @{ Ok = ($LASTEXITCODE -eq 0); Out = ($out -join "`n") }
}

# ---------------------------------------------------------------- 0. 前置检查
Step "0/5 检查前置条件"

if (-not (Test-Path $Key)) { throw "找不到私钥：$Key（先确认 ssh -i 能登录）" }
if (-not (Test-Path (Join-Path $root 'backend\app.py'))) { throw "当前目录不像仓库根目录：$root" }

$r = Invoke-Remote 'hostname'
if (-not $r.Ok) { throw "SSH 连不上 $RemoteHost：$($r.Out)" }
Say "  远端主机 : $($r.Out.Trim())" 'Green'
Say "  本地 app.py : $((Get-Item (Join-Path $root 'backend\app.py')).Length) 字节"

# ---------------------------------------------------------------- 1. 暂存
Step "1/5 生成暂存目录（排除 .env / tests / __pycache__）"

$stage = Join-Path $env:TEMP ("deploy121_" + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Force (Join-Path $stage 'backend') | Out-Null
Copy-Item (Join-Path $root 'backend\*') (Join-Path $stage 'backend') -Recurse -Force
Remove-Item (Join-Path $stage 'backend\.env') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $stage 'backend\tests') -Recurse -Force -ErrorAction SilentlyContinue
# 排除远端运行状态：这些 JSON 是"谁在用谁自己的"，传上去会冲掉远端手改的内容
$stateExcluded = @(Get-ChildItem (Join-Path $stage 'backend\data') -Filter '*.json' -File -ErrorAction SilentlyContinue)
Remove-Item (Join-Path $stage 'backend\data\*.json') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $stage 'backend\config\all_docs_content.json') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $stage 'backend\config\team_roster.json') -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $stage 'backend') -Recurse -Directory -Filter '__pycache__' -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Say "  backend 文件数 : $((Get-ChildItem (Join-Path $stage 'backend') -Recurse -File).Count)"
Say "  .env 已排除    : $(-not (Test-Path (Join-Path $stage 'backend\.env')))"
Say "  运行状态已排除 : $($stateExcluded.Count) 个 json（不覆盖远端的修改）"

$targets = @((Join-Path $stage 'backend'))
if (-not $SkipDist) {
    if (-not (Test-Path (Join-Path $root 'dist'))) { throw "dist 目录不存在，前端产物缺失" }
    Copy-Item (Join-Path $root 'dist') (Join-Path $stage 'dist') -Recurse -Force
    Say "  dist 文件数    : $((Get-ChildItem (Join-Path $stage 'dist') -Recurse -File).Count)"
    $targets += (Join-Path $stage 'dist')
}

# ---------------------------------------------------------------- 2. 上传
Step "2/5 上传到 $RemoteDir"

$up = Send-Files $targets
if (-not $up.Ok) { throw "上传失败：$($up.Out)" }
Say "  上传完成" 'Green'

# 校验远端 app.py 大小与本地一致
$localSize = (Get-Item (Join-Path $root 'backend\app.py')).Length
$chk = Invoke-Remote "for %I in ($RemoteDir\backend\app.py) do @echo %~zI"
$remoteSize = ($chk.Out -replace '\D', '')
if ($remoteSize -and ($remoteSize -ne "$localSize")) {
    Say "  [警告] 远端 app.py 为 $remoteSize 字节，本地 $localSize 字节，不一致！" 'Yellow'
} else {
    Say "  远端 app.py 大小校验通过（$localSize 字节）" 'Green'
}

# ---------------------------------------------------------------- 3. 重启
Step "3/5 重启远端服务（计划任务 $TaskName）"

$stop = Invoke-Remote "schtasks /end /tn $TaskName"
Say ("  停止: " + $(if ($stop.Ok) { "已发出停止指令" } else { "失败 -> " + ($stop.Out -replace "\s+"," ") }))
# 给 Windows 一点时间释放 8080
$wait = Invoke-Remote 'ping -n 5 127.0.0.1 >nul & echo WAITED'
# schtasks /end 有时杀不掉 python 子进程；而 Windows 的 SO_REUSEADDR 允许新旧两个进程
# 同时监听 8080，请求就会随机落到旧代码上（症状：接口一会儿是新的一会儿是旧的）。
# 所以这里按端口把残留的监听进程彻底清掉，再启动。
$portsOut = (Invoke-Remote 'netstat -ano').Out
$leftPids = @()
foreach ($line in ($portsOut -split "`n")) {
    if ($line -match ':8080\s' -and $line -match 'LISTENING') {
        $pidText = ($line.Trim() -split '\s+')[-1]
        if ($pidText -match '^\d+$') { $leftPids += $pidText }
    }
}
$leftPids = $leftPids | Sort-Object -Unique
if ($leftPids.Count -gt 0) {
    foreach ($lp in $leftPids) { $null = Invoke-Remote "taskkill /F /PID $lp /T" }
    Say ("  已清理残留进程: " + ($leftPids -join ', ')) 'Yellow'
    $null = Invoke-Remote 'ping -n 4 127.0.0.1 >nul'
} else {
    Say '  端口已释放'
}

$start = Invoke-Remote "schtasks /run /tn $TaskName"
Say ("  启动: " + $(if ($start.Ok) { "已发出启动指令" } else { "失败 -> " + ($start.Out -replace "\s+"," ") }))

# ---------------------------------------------------------------- 4. 健康检查
Step "4/5 健康检查"

$url = "http://${RemoteHost}:8080/api/health"
$health = $null
for ($i = 1; $i -le 12; $i++) {
    Start-Sleep -Seconds 2
    try {
        $health = Invoke-RestMethod $url -TimeoutSec 4
        Say "  第 $i 次尝试：拿到响应" 'Green'
        break
    } catch {
        Say "  第 $i 次尝试：还没起来..." 'DarkGray'
    }
}

if (-not $health) {
    Say ""
    Say "部署失败：服务没有响应 $url" 'Red'
    Say "查看远端日志（把这条复制到终端跑）：" 'Yellow'
    Say "  ssh -i `"$Key`" $RemoteUser@$RemoteHost `"powershell -c `"`"Get-Content $RemoteDir\logs\console.log -Tail 30`"`"`"" 'White'
    Say ""
    Say "回滚到本次部署前的备份：" 'Yellow'
    Say "  ssh -i `"$Key`" $RemoteUser@$RemoteHost `"robocopy C:\RoboMasterDashboard_bak_20261129 $RemoteDir /E /XD logs __pycache__ & schtasks /end /tn $TaskName & ping -n 6 127.0.0.1 >nul & schtasks /run /tn $TaskName`"" 'White'
    exit 1
}

# ---------------------------------------------------------------- 5. 完成
# 确认 8080 上只剩一个监听进程（防止旧实例残留导致新旧代码混跑）
$listenLines = @(((Invoke-Remote 'netstat -ano').Out -split "`n") |
    Where-Object { $_ -match ':8080\s' -and $_ -match 'LISTENING' })
if ($listenLines.Count -gt 1) {
    Say ("  [警告] 8080 上有 $($listenLines.Count) 个监听进程，可能还有旧实例残留") 'Yellow'
} else {
    Say ("  8080 监听进程数: $($listenLines.Count)（正常）") 'Green'
}

Step "5/5 部署完成"

Say "  地址     : http://${RemoteHost}:8080/"
Say "  status   : $($health.status)"
Say "  dataSource: $($health.dataSource)"
Say "  version  : $($health.version)"
Say ""
Say "浏览器请按 Ctrl+F5 强刷（否则可能还是旧页面）。" 'Yellow'
Say ""
Say "本地预览仍在 http://localhost:8080/ —— 记住这是另一个独立实例。" 'DarkGray'

Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
