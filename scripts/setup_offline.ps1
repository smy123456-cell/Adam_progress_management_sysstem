# ============================================================
# RM CONTROL - offline setup (ASCII only, safe on any code page)
# Usage:  powershell -ExecutionPolicy Bypass -File .\scripts\setup_offline.ps1
# Idempotent: existing .venv / .env / team.yaml are kept.
# ============================================================
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "== RM CONTROL offline setup ==" -ForegroundColor Cyan
Write-Host "Project root: $root"
Write-Host ""

# ---------- 1. Python ----------
$pythonCmd = $null
foreach ($c in @("python", "py", "python3")) {
    try {
        $v = & $c --version 2>&1
        if ($LASTEXITCODE -eq 0) { $pythonCmd = $c; Write-Host "[ok] Python: $v"; break }
    } catch { }
}
if (-not $pythonCmd) {
    Write-Host "[ERROR] Python not found." -ForegroundColor Red
    Write-Host "        Install Python 3.11+ and tick 'Add python.exe to PATH'" -ForegroundColor Yellow
    Write-Host "        https://www.python.org/downloads/" -ForegroundColor Yellow
    exit 1
}

# ---------- 2. venv ----------
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[..] creating .venv ..."
    & $pythonCmd -m venv .venv
    if ($LASTEXITCODE -ne 0) { Write-Host "[ERROR] venv creation failed" -ForegroundColor Red; exit 1 }
}
$venvPy = Join-Path $root ".venv\Scripts\python.exe"
Write-Host "[ok] venv: $venvPy"

# ---------- 3. dependencies ----------
$offline = Join-Path $root "wheels"
if (Test-Path $offline) {
    Write-Host "[..] installing from local wheels (offline) ..."
    & $venvPy -m pip install --no-index --find-links "$offline" -r backend\requirements.txt
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[ok] dependencies installed from local wheels"
    } else {
        Write-Host "[warn] offline install failed, trying mirror ..." -ForegroundColor Yellow
        & $venvPy -m pip install -r backend\requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[ERROR] dependency install failed" -ForegroundColor Red
            Write-Host "        Check the Python version: local wheels are for 3.12" -ForegroundColor Yellow
            exit 1
        }
    }
} else {
    Write-Host "[..] installing backend requirements (mirror first) ..."
    & $venvPy -m pip install --upgrade pip --quiet
    & $venvPy -m pip install -r backend\requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[warn] mirror failed, retry with default index ..." -ForegroundColor Yellow
        & $venvPy -m pip install -r backend\requirements.txt
        if ($LASTEXITCODE -ne 0) { Write-Host "[ERROR] dependency install failed" -ForegroundColor Red; exit 1 }
    }
}

# ---------- 4. config files ----------
if (-not (Test-Path "backend\.env")) {
    Copy-Item "backend\.env.example" "backend\.env"
    Write-Host "[warn] backend\.env created from example - fill Feishu credentials" -ForegroundColor Yellow
} else {
    Write-Host "[ok] backend\.env present (Feishu credentials included)"
}
if (-not (Test-Path "backend\config\team.yaml")) {
    Copy-Item "backend\config\team.example.yaml" "backend\config\team.yaml"
    Write-Host "[ok] team.yaml created"
}
if (-not (Test-Path "backend\data")) { New-Item -ItemType Directory -Path "backend\data" | Out-Null }
if (-not (Test-Path "logs")) { New-Item -ItemType Directory -Path "logs" | Out-Null }

# ---------- 5. frontend build output ----------
if (Test-Path "dist\index.html") {
    Write-Host "[ok] dist/ present (Node.js not required)"
} else {
    Write-Host "[warn] dist/ missing - install Node.js and run: npm ci ; npm run build" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "== SETUP OK ==" -ForegroundColor Green
Write-Host "Start with:  scripts\start_venv.bat"
Write-Host "Open:        http://localhost:8080"
Write-Host "Allow LAN:   New-NetFirewallRule -DisplayName 'RM Control 8080' -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow"