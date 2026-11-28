using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// The PowerShell host installs its job before compilation, then passes ownership
// here. The standalone developer probe creates its own job in Start().
public static class PenPressureLifetime
{
    private static SafeFileHandle job;

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimits Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int informationClass,
        ref ExtendedLimits limits, uint length);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);

    public static void Start()
    {
        if (job != null) throw new InvalidOperationException("Helper lifetime is already active.");
        var handle = CreateJobObject(IntPtr.Zero, null);
        if (handle.IsInvalid) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        var limits = new ExtendedLimits();
        limits.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (!SetInformationJobObject(handle, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits))) ||
            !AssignProcessToJobObject(handle, Process.GetCurrentProcess().Handle))
        {
            int error = Marshal.GetLastWin32Error();
            handle.Dispose();
            throw new System.ComponentModel.Win32Exception(error);
        }
        Start(handle);
    }

    public static void Start(SafeFileHandle protectedJob)
    {
        if (job != null) throw new InvalidOperationException("Helper lifetime is already active.");
        if (protectedJob == null || protectedJob.IsInvalid || protectedJob.IsClosed)
            throw new InvalidOperationException("The helper lifetime job is unavailable.");
        job = protectedJob; // Keep the only, non-inherited job handle in this host.

        // EOF is independent of the UI/message loop and also works during the
        // second Add-Type. Exit closes the job and kills any child compiler.
        var input = new Thread(() =>
        {
            try { while (Console.ReadLine() != null) { } }
            finally { Environment.Exit(0); }
        });
        input.IsBackground = true;
        input.Start();
    }
}
