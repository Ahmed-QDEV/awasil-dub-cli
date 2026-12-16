# install.ps1 - Awasil Dub CLI installer for Windows 10/11. Run it with "Install.bat" (double-click).
# It installs only what is MISSING (Node.js, Python, FFmpeg, Git through winget), then hands over to scripts\setup.mjs.
# It never deletes or replaces anything. Running it again is safe. (ASCII only on purpose: no encoding surprises.)
$ErrorActionPreference = "Continue"
Set-Location -Path $PSScriptRoot

function Test-Cmd([string]$name) { return [bool](Get-Command $name -ErrorAction SilentlyContinue) }
function Update-SessionPath {
    $machine = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

$needed = @(
    @{ Name = "Node.js"; Cmd = "node";   Id = "OpenJS.NodeJS.LTS" },
    @{ Name = "Python";  Cmd = "py";     Id = "Python.Python.3.12" },
    @{ Name = "FFmpeg";  Cmd = "ffmpeg"; Id = "Gyan.FFmpeg" },
    @{ Name = "Git";     Cmd = "git";    Id = "Git.Git" }
)

$missing = @($needed | Where-Object { -not (Test-Cmd $_.Cmd) })
if ($missing.Count -gt 0) {
    if (-not (Test-Cmd "winget")) {
        Write-Host ""
        Write-Host "[!] winget was not found, so the programs cannot be installed automatically." -ForegroundColor Yellow
        Write-Host "    Install these by hand, then run Install.bat again:" -ForegroundColor Yellow
        foreach ($m in $missing) { Write-Host ("    - " + $m.Name + "  (winget id: " + $m.Id + ")") -ForegroundColor Yellow }
        Write-Host "    Node.js: https://nodejs.org   Python: https://www.python.org/downloads   FFmpeg: https://www.gyan.dev/ffmpeg/builds   Git: https://git-scm.com"
        exit 1
    }
    foreach ($m in $missing) {
        Write-Host ("Installing " + $m.Name + " ...") -ForegroundColor Cyan
        winget install -e --id $m.Id --accept-package-agreements --accept-source-agreements --silent
        if ($LASTEXITCODE -ne 0) { Write-Host ("[!] " + $m.Name + " could not be installed (code " + $LASTEXITCODE + ").") -ForegroundColor Yellow }
    }
    Update-SessionPath
}

if (-not (Test-Cmd "node")) {
    Write-Host ""
    Write-Host "[!] Node.js is still not available in this window. Close this window, open Install.bat again." -ForegroundColor Yellow
    exit 1
}

node scripts\setup.mjs
exit $LASTEXITCODE
