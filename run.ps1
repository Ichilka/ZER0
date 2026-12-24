# Starts ZER0 at http://127.0.0.1:8460
Set-Location $PSScriptRoot
if (-not (Test-Path web\dist\index.html)) {
  Push-Location web
  if (-not (Test-Path node_modules)) { npm.cmd ci }
  npm.cmd run build
  Pop-Location
}
& .\.venv\Scripts\python.exe -m uvicorn zer0.app:app --app-dir server --host 127.0.0.1 --port 8460
