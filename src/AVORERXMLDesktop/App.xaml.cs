using System;
using System.Windows;
using System.Windows.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace AVORERXMLDesktop;

public partial class App : Application
{
    private static Mutex? _instanceMutex;
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr handle, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr handle);
    private delegate bool EnumWindowsCallback(IntPtr handle, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr state);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);

    private static IntPtr FindWindowForProcess(int targetProcessId)
    {
        var found = IntPtr.Zero;
        EnumWindows((handle, state) =>
        {
            GetWindowThreadProcessId(handle, out var processId);
            if (processId == targetProcessId) { found = handle; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    protected override void OnStartup(StartupEventArgs e)
    {
        _instanceMutex = new Mutex(true, @"Local\AVORERXMLDesktop-SingleInstance", out var createdNew);
        if (!createdNew)
        {
            _instanceMutex.Dispose();
            _instanceMutex = null;
            ActivateExistingInstance();
            Shutdown();
            return;
        }
        base.OnStartup(e);
        var window = new MainWindow();
        MainWindow = window;
        window.Show();
    }

    private static void ActivateExistingInstance()
    {
        try
        {
            var currentId = Environment.ProcessId;
            for (var attempt = 0; attempt < 20; attempt++)
            {
                var process = Process.GetProcessesByName("AXML").FirstOrDefault(p => p.Id != currentId && !p.HasExited);
                if (process != null)
                {
                    var handle = FindWindowForProcess(process.Id);
                    if (handle != IntPtr.Zero)
                    {
                        ShowWindow(handle, 9);
                        SetForegroundWindow(handle);
                        return;
                    }
                }
                Thread.Sleep(100);
            }
        }
        catch (Exception ex) { global::AVORERXMLDesktop.MainWindow.WriteLog("Не удалось активировать уже запущенное окно: " + ex); }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try { _instanceMutex?.ReleaseMutex(); } catch { }
        _instanceMutex?.Dispose();
        _instanceMutex = null;
        base.OnExit(e);
    }

}
