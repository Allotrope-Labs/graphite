using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// A message-only window observes digitizer HID reports without taking focus or
// changing the tablet driver's configuration. stdout is JSON Lines;
// PenPressureLifetime independently owns shutdown and the compiler process tree.
public sealed class PenPressureWindow : NativeWindow, IDisposable
{
    private const int Success = 0x110000;
    private const uint PreparsedData = 0x20000005;
    private readonly Dictionary<IntPtr, Digitizer> devices = new Dictionary<IntPtr, Digitizer>();

    [StructLayout(LayoutKind.Sequential)]
    private struct Device { public IntPtr Handle; public uint Type; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Registration { public ushort Page, Usage; public uint Flags; public IntPtr Target; }

    // HIDP_VALUE_CAPS and HIDP_BUTTON_CAPS are both 72 bytes on x86 and x64.
    [StructLayout(LayoutKind.Explicit, Size = 72)]
    private struct Capability
    {
        [FieldOffset(0)] public ushort Page;
        [FieldOffset(2)] public byte ReportId;
        [FieldOffset(6)] public ushort Link;
        [FieldOffset(8)] public ushort LinkUsage;
        [FieldOffset(10)] public ushort LinkPage;
        [FieldOffset(12)] public byte IsRange;
        [FieldOffset(40)] public int Min;
        [FieldOffset(44)] public int Max;
        [FieldOffset(56)] public ushort Usage;
        [FieldOffset(58)] public ushort UsageMax;
        public bool Includes(ushort usage) { return Usage == usage || IsRange != 0 && Usage <= usage && UsageMax >= usage; }
    }

    private sealed class Digitizer : IDisposable
    {
        public IntPtr Data;
        public Capability[] Values, Buttons;
        public void Dispose() { if (Data != IntPtr.Zero) Marshal.FreeHGlobal(Data); Data = IntPtr.Zero; }
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputDeviceList([In, Out] Device[] list, ref uint count, uint size);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputDeviceInfo(IntPtr device, uint command, IntPtr data, ref uint size);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterRawInputDevices(Registration[] devices, uint count, uint size);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputData(IntPtr input, uint command, IntPtr data, ref uint size, uint headerSize);
    [DllImport("user32.dll")]
    private static extern int GetMessageTime();
    [DllImport("hid.dll")]
    private static extern int HidP_GetCaps(IntPtr data, IntPtr caps);
    [DllImport("hid.dll")]
    private static extern int HidP_GetValueCaps(int type, [Out] Capability[] caps, ref ushort count, IntPtr data);
    [DllImport("hid.dll")]
    private static extern int HidP_GetButtonCaps(int type, [Out] Capability[] caps, ref ushort count, IntPtr data);
    [DllImport("hid.dll")]
    private static extern int HidP_GetUsageValue(int type, ushort page, ushort link, ushort usage,
        out uint value, IntPtr data, byte[] report, uint size);
    [DllImport("hid.dll")]
    private static extern int HidP_GetUsages(int type, ushort page, ushort link, [Out] ushort[] usages,
        ref uint count, IntPtr data, byte[] report, uint size);

    public PenPressureWindow()
    {
        CreateHandle(new CreateParams { Caption = "Graphite pen pressure", Parent = new IntPtr(-3) });
        // PAGEONLY observes digitizers only. INPUTSINK receives pressure-only
        // reports while Obsidian owns the contact; no exclusive/no-legacy flags.
        var registration = new[] { new Registration { Page = 13, Usage = 0, Flags = 0x100 | 0x20 | 0x2000, Target = Handle } };
        if (!RegisterRawInputDevices(registration, 1, (uint)Marshal.SizeOf(typeof(Registration))))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        Scan();
    }

    private void Scan()
    {
        uint count = 0, size = (uint)Marshal.SizeOf(typeof(Device));
        if (GetRawInputDeviceList(null, ref count, size) == uint.MaxValue) return;
        var list = new Device[count];
        if (GetRawInputDeviceList(list, ref count, size) == uint.MaxValue) return;
        for (int i = 0; i < count; i++) if (list[i].Type == 2) AddDevice(list[i].Handle);
    }

    private void AddDevice(IntPtr handle)
    {
        if (devices.ContainsKey(handle)) return;
        uint length = 0;
        GetRawInputDeviceInfo(handle, PreparsedData, IntPtr.Zero, ref length);
        if (length == 0 || length > 1024 * 1024) return;
        var device = new Digitizer { Data = Marshal.AllocHGlobal((int)length) };
        IntPtr caps = Marshal.AllocHGlobal(64);
        bool keep = false;
        try
        {
            if (GetRawInputDeviceInfo(handle, PreparsedData, device.Data, ref length) == uint.MaxValue ||
                HidP_GetCaps(device.Data, caps) != Success || Marshal.ReadInt16(caps, 2) != 13) return;
            // Only pen/stylus collections can provide pressure to a pen contact.
            ushort topUsage = (ushort)Marshal.ReadInt16(caps, 0);
            if (topUsage != 1 && topUsage != 2 && topUsage != 0x20) return;
            ushort valueCount = (ushort)Marshal.ReadInt16(caps, 48), buttonCount = (ushort)Marshal.ReadInt16(caps, 46);
            device.Values = new Capability[valueCount];
            if (HidP_GetValueCaps(0, device.Values, ref valueCount, device.Data) != Success) return;
            bool pressure = false;
            foreach (var value in device.Values)
                if (IsPressure(value)) pressure = true;
            if (!pressure) return;
            device.Buttons = new Capability[buttonCount];
            if (buttonCount > 0 && HidP_GetButtonCaps(0, device.Buttons, ref buttonCount, device.Data) != Success)
                device.Buttons = new Capability[0];
            devices.Add(handle, device);
            keep = true;
        }
        finally { Marshal.FreeHGlobal(caps); if (!keep) device.Dispose(); }
    }

    private static bool IsPressure(Capability value)
    {
        return value.Page == 13 && value.Includes(0x30) && value.Max > value.Min &&
            (value.LinkPage != 13 || value.LinkUsage == 0x20 || value.LinkUsage == 1 || value.LinkUsage == 2);
    }

    private void ReadInput(IntPtr inputHandle)
    {
        uint length = 0, header = (uint)(IntPtr.Size == 8 ? 24 : 16);
        if (GetRawInputData(inputHandle, 0x10000003, IntPtr.Zero, ref length, header) == uint.MaxValue ||
            length < header + 8 || length > 1024 * 1024) return;
        IntPtr input = Marshal.AllocHGlobal((int)length);
        try
        {
            if (GetRawInputData(inputHandle, 0x10000003, input, ref length, header) == uint.MaxValue || Marshal.ReadInt32(input) != 2) return;
            IntPtr handle = Marshal.ReadIntPtr(input, 8);
            if (!devices.ContainsKey(handle)) AddDevice(handle);
            Digitizer device;
            if (!devices.TryGetValue(handle, out device)) return;
            uint reportSize = (uint)Marshal.ReadInt32(input, (int)header), count = (uint)Marshal.ReadInt32(input, (int)header + 4);
            if (reportSize == 0 || count == 0 || (ulong)reportSize * count > length - header - 8) return;
            // GetMessageTime is in boot ticks, not wall time. Preserve packet age
            // so a queued report cannot be mistaken for a new pen contact.
            uint age = unchecked((uint)Environment.TickCount - (uint)GetMessageTime());
            long time = (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000 - age;
            var report = new byte[reportSize];
            for (uint i = 0; i < count; i++)
            {
                Marshal.Copy(IntPtr.Add(input, (int)(header + 8 + i * reportSize)), report, 0, (int)reportSize);
                foreach (var value in device.Values)
                {
                    if (!IsPressure(value) || value.ReportId != report[0]) continue;
                    uint pressure;
                    if (HidP_GetUsageValue(0, 13, value.Link, 0x30, out pressure, device.Data, report, reportSize) != Success) continue;
                    bool hasTip = false, tip = false, barrel = false, eraser = false;
                    foreach (var button in device.Buttons)
                    {
                        if (button.Page != 13 || button.ReportId != value.ReportId || button.Link != value.Link) continue;
                        var usages = new ushort[64]; uint usageCount = (uint)usages.Length;
                        if (HidP_GetUsages(0, 13, button.Link, usages, ref usageCount, device.Data, report, reportSize) != Success) continue;
                        hasTip |= button.Includes(0x42);
                        for (int j = 0; j < usageCount; j++)
                        {
                            tip |= usages[j] == 0x42;
                            barrel |= usages[j] == 0x44 || usages[j] == 0x5a;
                            eraser |= usages[j] == 0x45 || usages[j] == 0x3c;
                        }
                    }
                    string id = handle.ToInt64().ToString("x", CultureInfo.InvariantCulture) + ":" + value.ReportId + ":" + value.Link;
                    Console.WriteLine("{\"type\":\"pressure\",\"device\":\"" + id + "\",\"pressure\":" + pressure +
                        ",\"min\":" + value.Min + ",\"max\":" + value.Max + ",\"time\":" + time +
                        ",\"tip\":" + (hasTip ? (tip ? "true" : "false") : "null") +
                        ",\"barrel\":" + (barrel ? "true" : "false") + ",\"eraser\":" + (eraser ? "true" : "false") + "}");
                }
            }
        }
        finally { Marshal.FreeHGlobal(input); }
    }

    protected override void WndProc(ref Message message)
    {
        try
        {
            if (message.Msg == 0xff) ReadInput(message.LParam);
            else if (message.Msg == 0xfe)
            {
                if (message.WParam.ToInt64() == 1) AddDevice(message.LParam);
                else
                {
                    Digitizer device;
                    if (devices.TryGetValue(message.LParam, out device)) { device.Dispose(); devices.Remove(message.LParam); }
                    Console.WriteLine("{\"type\":\"reset\"}");
                }
            }
            else if (message.Msg == 0x10) { Application.ExitThread(); return; }
        }
        catch (System.IO.IOException) { Application.ExitThread(); }
        catch (Exception error) { Console.Error.WriteLine(error.Message); Application.ExitThread(); }
        base.WndProc(ref message);
    }

    public void Dispose()
    {
        foreach (var device in devices.Values) device.Dispose();
        devices.Clear();
        DestroyHandle();
    }

    [STAThread]
    private static int Main(string[] args)
    {
#if STANDALONE
        PenPressureLifetime.Start();
#endif
        return Run(args);
    }

    // Public entry point for Add-Type in the already-STA Windows PowerShell host.
    public static int Run(string[] args)
    {
        try
        {
            using (var window = new PenPressureWindow())
            {
                Console.WriteLine("{\"type\":\"ready\",\"devices\":" + window.devices.Count + "}");
                if (args.Length == 1 && args[0] == "--list") return 0;
                Application.Run();
            }
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
    }
}
