/*
 * [INPUT]: 接收桌面宿主启动的后台子进程句柄、异步事件委托以及应用安装目录路径。
 * [OUTPUT]: 提供 Windows Job Object 子进程生命周期托管（父进程退出自动清理僵尸 python/node 进程）、async void 异常安全兜底与历史热更新备份自清理。
 * [POS]: 桌面宿主进程与异步稳定性基础层，供 Program.cs、LocalUpdate.cs、WebPageWindow.cs 与各 AI/转写/排版宿主调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

internal static class ProcessSupervisor
{
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint JobObjectLimitKillOnJobClose = 0x2000;

    private static readonly object JobLock = new object();
    private static IntPtr jobHandle = IntPtr.Zero;
    private static bool jobInitAttempted;

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr hJob, int infoType, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private static IntPtr EnsureJobObject()
    {
        lock (JobLock)
        {
            if (jobInitAttempted) return jobHandle;
            jobInitAttempted = true;
            IntPtr handle = CreateJobObject(IntPtr.Zero, null);
            if (handle == IntPtr.Zero) return IntPtr.Zero;

            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JobObjectLimitKillOnJobClose;
            int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                if (!SetInformationJobObject(handle, JobObjectExtendedLimitInformation, ptr, (uint)length))
                {
                    CloseHandle(handle);
                    return IntPtr.Zero;
                }
                jobHandle = handle;
                return jobHandle;
            }
            catch (Exception ex)
            {
                CloseHandle(handle);
                DesktopDiagnostics.WriteCrashLog("ProcessSupervisor.EnsureJobObject", ex);
                return IntPtr.Zero;
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }
    }

    internal static void Attach(Process process)
    {
        if (process == null) return;
        try
        {
            if (process.HasExited) return;
            IntPtr job = EnsureJobObject();
            if (job != IntPtr.Zero)
                AssignProcessToJobObject(job, process.Handle);
        }
        catch (Exception ex)
        {
            DesktopDiagnostics.WriteCrashLog("ProcessSupervisor.Attach", ex);
        }
    }

    internal static async Task RunSafe(Func<Task> action, string context, Action<Exception> onError = null)
    {
        if (action == null) return;
        try
        {
            await action();
        }
        catch (Exception ex)
        {
            DesktopDiagnostics.WriteCrashLog(string.IsNullOrEmpty(context) ? "RunSafe" : context, ex);
            if (onError != null)
            {
                try { onError(ex); }
                catch { }
            }
        }
    }

    internal static void CleanupStaleUpdateArtifacts(string appBaseDir)
    {
        if (string.IsNullOrEmpty(appBaseDir) || !Directory.Exists(appBaseDir)) return;
        Task.Run(delegate
        {
            try
            {
                string prevExe = Path.Combine(appBaseDir, "DoNote.exe.prev");
                if (File.Exists(prevExe))
                {
                    try { File.Delete(prevExe); }
                    catch { }
                }
                foreach (string dir in Directory.GetDirectories(appBaseDir, ".hotupdate-backup-*"))
                {
                    try { Directory.Delete(dir, true); }
                    catch { }
                }
            }
            catch { }
        });
    }
}
