Write-Host "Starting OpenAlgo (:5000 + WS :8765), Indian MT Control Plane (:8000), & White+Orange Terminal UI (:5173)..."
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Start-Process -WorkingDirectory "$root\openalgo" -FilePath "$root\openalgo\.venv\Scripts\python.exe" -ArgumentList "-u", "run_openalgo.py"
Start-Process -WorkingDirectory "$root\backend" -FilePath "$root\.venv\Scripts\python.exe" -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"
Start-Process -WorkingDirectory "$root\frontend" -FilePath "npm.cmd" -ArgumentList "run", "dev", "--", "--host", "--port", "5173"
Write-Host "Open http://127.0.0.1:5173 or http://localhost:5173 in your browser (all OpenAlgo features embedded seamlessly in-app)."
