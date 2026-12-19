# Urban Sync — Windows 11 Local Startup Script
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Backend = Join-Path $Root "src\backend"

Write-Host "Starting Urban Sync Backend (http://localhost:5000)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Backend'; npm start"

Write-Host "Starting Urban Sync Frontend (http://localhost:5173)..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root'; npm run dev"

Write-Host ""
Write-Host "Urban Sync servers launched in separate windows:" -ForegroundColor Yellow
Write-Host "  Frontend: http://localhost:5173"
Write-Host "  Backend:  http://localhost:5000"
Write-Host "  Submit:   http://localhost:5173/submit"
Write-Host "  Track:    http://localhost:5173/track"
Write-Host "  Admin:    http://localhost:5173/authority"
Write-Host "  Public:   http://localhost:5173/analytics"
