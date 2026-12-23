# Runs a command on a Windows desktop of its own, so the windows it opens never show or take focus:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/headless.ps1 node --test tests/e2e/board.test.cjs
# WebView2 has no headless mode. Everything the command started ends with it.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class HiddenDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Startup { public int size; public string reserved, desktop, title; public int x, y, w, h, cw, ch, fill, flags; public short show, reserved2; public IntPtr reserved3, input, output, error; }
    [StructLayout(LayoutKind.Sequential)]
    struct Process { public IntPtr process, thread; public int pid, tid; }
    [StructLayout(LayoutKind.Sequential)]
    struct Limits { public long processTime, jobTime; public uint flags; public UIntPtr minimum, maximum; public uint active; public UIntPtr affinity; public uint priority, scheduling;
        public ulong r1, r2, r3, r4, r5, r6; public UIntPtr m1, m2, m3, m4; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr environment, string directory, ref Startup startup, out Process process);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint time);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, int code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    static void Check(bool done) { if (!done) throw new Win32Exception(); }
    public static int Run(string command, string directory) {
        string name = "tc-tests-" + Guid.NewGuid().ToString("N");
        IntPtr desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
        Check(desktop != IntPtr.Zero);
        // Ends every process in it when this one ends, even if it is killed.
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        Check(job != IntPtr.Zero);
        var limits = new Limits { flags = 0x2000 };
        Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)));
        var startup = new Startup { desktop = "WinSta0\\" + name, flags = 0x100, input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
        startup.size = Marshal.SizeOf(startup);
        foreach (IntPtr handle in new[] { startup.input, startup.output, startup.error }) SetHandleInformation(handle, 1, 1);
        Process process;
        // Suspended until it is in the job, with a console that has no window.
        Check(CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true, 0x08000004, IntPtr.Zero, directory, ref startup, out process));
        if (!AssignProcessToJobObject(job, process.process)) { var error = new Win32Exception(); TerminateProcess(process.process, 1); throw error; }
        ResumeThread(process.thread);
        WaitForSingleObject(process.process, 0xFFFFFFFF);
        int code;
        GetExitCodeProcess(process.process, out code);
        CloseHandle(process.thread); CloseHandle(process.process); CloseHandle(job); CloseDesktop(desktop);
        return code;
    }
}
'@
if (!$args.Count) { throw 'Give the command to run.' }
$command = ($args | ForEach-Object { if ("$_" -match '[\s"]') { '"' + ("$_" -replace '"', '\"') + '"' } else { "$_" } }) -join ' '
exit [HiddenDesktop]::Run($command, (Get-Location).ProviderPath)
