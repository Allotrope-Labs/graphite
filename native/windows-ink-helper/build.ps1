$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$project = Join-Path $root "WindowsInkHelper.csproj"
$release = Join-Path $root "bin\Release\net48"
$output = Join-Path $root "WindowsInkHelper.exe"
$config = Join-Path $root "WindowsInkHelper.exe.config"

dotnet build $project -c Release
if (-not (Test-Path -LiteralPath (Join-Path $release "WindowsInkHelper.exe"))) {
  throw "WindowsInkHelper.exe was not produced."
}

Copy-Item -LiteralPath (Join-Path $release "WindowsInkHelper.exe") -Destination $output -Force
$releaseConfig = Join-Path $release "WindowsInkHelper.exe.config"
if (Test-Path -LiteralPath $releaseConfig) {
  Copy-Item -LiteralPath $releaseConfig -Destination $config -Force
}

Write-Output "Built $output"
