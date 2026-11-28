// Both C# sources are readable in main.js and sent unchanged over stdin.
// Windows PowerShell compiles them once per helper process; no binary is shipped.
const HOST_COMMAND = `
$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
  $ownerId = 0
  if (-not [int]::TryParse([Console]::ReadLine(), [ref]$ownerId) -or $ownerId -lt 1) {
    throw 'Invalid pen-pressure owner process.'
  }
  $owner = [System.Diagnostics.Process]::GetProcessById($ownerId)
  [void]$owner.Handle
  # This independent runspace is active even during the first Add-Type. It waits
  # on the opened process handle, so PID reuse cannot extend the helper's life.
  $ownerWatch = [PowerShell]::Create()
  [void]$ownerWatch.AddScript('param($owner) try { $owner.WaitForExit() } finally { [Environment]::Exit(0) }').AddArgument($owner)
  [void]$ownerWatch.BeginInvoke()
  # Establish the kill-on-close job BEFORE either Add-Type can create csc.exe.
  # Reflection.Emit declares only these Win32 imports; it needs no compiler.
  $assembly = [AppDomain]::CurrentDomain.DefineDynamicAssembly(
    (New-Object System.Reflection.AssemblyName('GraphitePenPressureJob')), [Reflection.Emit.AssemblyBuilderAccess]::Run)
  $native = $assembly.DefineDynamicModule('Native').DefineType('GraphiteJobNative',
    [Reflection.TypeAttributes]::Public -bor [Reflection.TypeAttributes]::Abstract -bor [Reflection.TypeAttributes]::Sealed)
  function Add-NativeCall([string]$name, [Type]$result, [Type[]]$parameters) {
    $method = $native.DefinePInvokeMethod($name, 'kernel32.dll',
      [Reflection.MethodAttributes]::Public -bor [Reflection.MethodAttributes]::Static -bor [Reflection.MethodAttributes]::PinvokeImpl,
      [Reflection.CallingConventions]::Standard, $result, $parameters,
      [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)
    $method.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)
  }
  Add-NativeCall 'CreateJobObjectW' ([IntPtr]) @([IntPtr], [string])
  Add-NativeCall 'SetInformationJobObject' ([bool]) @([IntPtr], [int], [IntPtr], [uint32])
  Add-NativeCall 'AssignProcessToJobObject' ([bool]) @([IntPtr], [IntPtr])
  $jobApi = $native.CreateType()
  $jobPointer = $jobApi::CreateJobObjectW([IntPtr]::Zero, $null)
  if ($jobPointer -eq [IntPtr]::Zero) { throw 'Cannot create the pen-pressure lifetime job.' }
  $job = New-Object Microsoft.Win32.SafeHandles.SafeFileHandle($jobPointer, $true)
  $limitsSize = if ([IntPtr]::Size -eq 8) { 144 } else { 112 }
  $limits = [Runtime.InteropServices.Marshal]::AllocHGlobal($limitsSize)
  try {
    [Runtime.InteropServices.Marshal]::Copy((New-Object byte[] $limitsSize), 0, $limits, $limitsSize)
    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION: BasicLimitInformation.LimitFlags.
    [Runtime.InteropServices.Marshal]::WriteInt32($limits, 16, 0x2000)
    if (-not $jobApi::SetInformationJobObject($jobPointer, 9, $limits, [uint32]$limitsSize) -or
        -not $jobApi::AssignProcessToJobObject($jobPointer, [Diagnostics.Process]::GetCurrentProcess().Handle)) {
      throw 'Cannot protect the pen-pressure process tree with a lifetime job.'
    }
  } finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($limits) }
  function Read-Source {
    $lineCount = 0
    if (-not [int]::TryParse([Console]::ReadLine(), [ref]$lineCount) -or $lineCount -lt 1 -or $lineCount -gt 10000) {
      throw 'Invalid pen-pressure source line count.'
    }
    $text = New-Object System.Text.StringBuilder
    for ($i = 0; $i -lt $lineCount; $i++) {
      $line = [Console]::ReadLine()
      if ($null -eq $line) { throw 'Pen-pressure source ended before compilation.' }
      [void]$text.AppendLine($line)
    }
    return $text.ToString()
  }
  $lifetimeSource = Read-Source
  $source = Read-Source
  Add-Type -TypeDefinition $lifetimeSource -Language CSharp -ErrorAction Stop
  if ($owner.HasExited) { [Environment]::Exit(0) }
  [PenPressureLifetime]::Start($job)
  [Console]::WriteLine('{"type":"compiling"}')
  Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies System.Windows.Forms -ErrorAction Stop
  $code = [PenPressureWindow]::Run([string[]]@())
  [Environment]::Exit($code)
} catch {
  [Console]::Error.WriteLine($_.Exception.ToString())
  # PowerShell's ordinary exit can wait for the owner-watch runspace. Terminate
  # the host directly on every terminal path, closing its job and descendants.
  [Environment]::Exit(1)
}
`.trim();

function getPenPressureHelperLaunch(options = {}) {
  // This guard must precede source preparation and any Windows/Node access.
  const platform = options.platform ?? (typeof process === "undefined" ? "" : process.platform);
  if (platform !== "win32") return null;
  const source = options.source === undefined
    ? (typeof GRAPHITE_PEN_PRESSURE_SOURCE === "undefined" ? null : GRAPHITE_PEN_PRESSURE_SOURCE) : options.source;
  const lifetimeSource = options.lifetimeSource === undefined
    ? (typeof GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE === "undefined" ? null : GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE) : options.lifetimeSource;
  const ownerPid = options.ownerPid ?? process.pid;
  if (!Number.isSafeInteger(ownerPid) || ownerPid <= 0) throw new Error("The pen-pressure owner process is unavailable.");
  const path = require("path");
  const windowsDirectory = options.windowsDirectory ?? process.env.SystemRoot;
  if (!windowsDirectory || !path.isAbsolute(windowsDirectory)) throw new Error("The Windows system directory is unavailable.");
  const encodeSource = text => {
    if (typeof text !== "string" || !text.trim() || text.length > 131072 || text.includes("\0")) {
      throw new Error("The bundled pen-pressure source is missing or invalid; rebuild Graphite.");
    }
    const normalized = text.replace(/\r\n?/g, "\n"), lineCount = normalized.split("\n").length;
    if (lineCount > 10000) throw new Error("The bundled pen-pressure source has too many lines.");
    return `${lineCount}\n${normalized}\n`;
  };
  return { file: path.join(windowsDirectory, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", HOST_COMMAND],
    input: `${ownerPid}\n${encodeSource(lifetimeSource)}${encodeSource(source)}` };
}

module.exports = { getPenPressureHelperLaunch };
