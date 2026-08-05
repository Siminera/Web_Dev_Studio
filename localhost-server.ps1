param(
    [string]$Action = "start"
)

$projectDir = "C:\Users\Silvio\Desktop\Ventura Map\game-dev-studio-main"
$logFile = Join-Path $projectDir "dev-server.log"
$pidFile = Join-Path $projectDir "dev-server.pid"
$port = 8080
$localhostUrl = "http://127.0.0.1:$port"

function Start-LocalhostServer {
    if (Test-Path $pidFile) {
        $existingPid = Get-Content $pidFile
        $process = Get-Process -Id $existingPid -ErrorAction SilentlyContinue
        if ($process) {
            Write-Host "Server already running (PID: $existingPid)" -ForegroundColor Yellow
            Write-Host "Open: $localhostUrl" -ForegroundColor Cyan
            Open-Browser $localhostUrl
            exit 0
        }
        Remove-Item $pidFile -ErrorAction SilentlyContinue
    }

    Write-Host "========================================" -ForegroundColor Green
    Write-Host "  Forge Engine - Localhost Dev Server" -ForegroundColor Green
    Write-Host "========================================" -ForegroundColor Green
    Write-Host ""
    Write-Host "Starting Vite dev server on localhost..." -ForegroundColor Green

    $process = Start-Process powershell -ArgumentList @(
        "-NoExit",
        "-Command",
        "cd '$projectDir'; npm run dev 2>&1 | Tee-Object -FilePath '$logFile'"
    ) -PassThru -WindowStyle Hidden

    $process.Id | Out-File $pidFile -Encoding UTF8

    $timeout = 30
    $elapsed = 0
    $serverReady = $false

    Write-Host "Waiting for server to be ready" -NoNewline -ForegroundColor Gray
    while ($elapsed -lt $timeout) {
        Start-Sleep -Seconds 1
        Write-Host "." -NoNewline -ForegroundColor Gray
        $elapsed++

        $response = Invoke-WebRequest -Uri $localhostUrl -UseBasicParsing -ErrorAction SilentlyContinue
        if ($response.StatusCode -eq 200) {
            $serverReady = $true
            break
        }
    }

    if ($serverReady) {
        Write-Host ""
        Write-Host "Server is ready!" -ForegroundColor Green
        Write-Host "URL: $localhostUrl" -ForegroundColor Cyan
        Write-Host "PID: $($process.Id)" -ForegroundColor Gray
        Write-Host "Logs: $logFile" -ForegroundColor Gray
        Write-Host "To stop: .\stop-server.ps1" -ForegroundColor Cyan
        Open-Browser $localhostUrl
    } else {
        Write-Host ""
        Write-Host "Server failed to start within $timeout seconds." -ForegroundColor Red
        Write-Host "Check logs: $logFile" -ForegroundColor Red
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        Remove-Item $pidFile -ErrorAction SilentlyContinue
    }
}

function Stop-LocalhostServer {
    if (-not (Test-Path $pidFile)) {
        Write-Host "No PID file found. Server may not be running." -ForegroundColor Yellow
        # Kill any lingering vite/node processes on port 8080
        $portProcesses = Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
        if ($portProcesses) {
            Write-Host "Killing processes on port $port" -ForegroundColor Yellow
            foreach ($procId in $portProcesses) { taskkill /F /T /PID $procId 2>$null }
        }
        exit 0
    }

    $serverPid = Get-Content $pidFile
    $process = Get-Process -Id $serverPid -ErrorAction SilentlyContinue

    if ($process) {
        taskkill /F /T /PID $serverPid 2>$null
        Write-Host "Stopped server (PID: $serverPid)" -ForegroundColor Green
    } else {
        Write-Host "Process $serverPid not found (already stopped?)" -ForegroundColor Yellow
    }

    Remove-Item $pidFile -ErrorAction SilentlyContinue
    Write-Host "Server stopped." -ForegroundColor Green
}

function Open-Browser {
    param([string]$Url)
    try {
        Start-Process $Url
    } catch {
        Write-Host "Could not open browser automatically. Navigate to: $Url" -ForegroundColor Yellow
    }
}

function Restart-LocalhostServer {
    Stop-LocalhostServer
    Start-Sleep -Seconds 2
    Start-LocalhostServer
}

switch ($Action.ToLower()) {
    "start" { Start-LocalhostServer }
    "stop" { Stop-LocalhostServer }
    "restart" { Restart-LocalhostServer }
    default {
        Write-Host "Usage: .\localhost-server.ps1 [start|stop|restart]" -ForegroundColor Cyan
        Write-Host "  start   - Start the localhost dev server (default)" -ForegroundColor Gray
        Write-Host "  stop    - Stop the running server" -ForegroundColor Gray
        Write-Host "  restart - Stop and restart the server" -ForegroundColor Gray
    }
}