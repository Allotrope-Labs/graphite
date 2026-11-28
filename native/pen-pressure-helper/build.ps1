$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$compiler = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path -LiteralPath $compiler)) {
  $compiler = Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe"
}
if (-not (Test-Path -LiteralPath $root) -or -not (Test-Path -LiteralPath $compiler)) {
  throw "The helper directory and the .NET Framework C# compiler are required."
}
$output = Join-Path $root "PenPressureHelper.exe"
& $compiler /nologo /optimize+ /target:exe /platform:anycpu /define:STANDALONE "/out:$output" /reference:System.Windows.Forms.dll (Join-Path $root "Lifetime.cs") (Join-Path $root "Program.cs")
if ($LASTEXITCODE -ne 0) { throw "PenPressureHelper compilation failed." }
Write-Output "Built $output"
