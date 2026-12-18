using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;
using Microsoft.Toolkit.Uwp.Notifications;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Globalization;

namespace AVORERXMLDesktop;

public partial class MainWindow : Window
{
    private static readonly Uri MessengerUri = new("https://xm.avorerxml.ru/");
    private static readonly string UserDataFolder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "AVORERXMLDesktop", "WebView2");

    private System.Windows.Forms.NotifyIcon? _trayIcon;
    private System.Windows.Forms.ContextMenuStrip? _trayMenu;
    private bool _allowExit;
    private bool _pageReady;
    private string? _pendingChatId;
    private bool _fullScreen;
    private WindowState _stateBeforeFullScreen = WindowState.Normal;

    public MainWindow()
    {
        InitializeComponent();
        InitializeTrayIcon();
        ToastNotificationManagerCompat.OnActivated += toastArgs =>
        {
            try
            {
                var args = ToastArguments.Parse(toastArgs.Argument);
                if (args.TryGetValue("chatId", out var chatId) && !string.IsNullOrWhiteSpace(chatId))
                    Dispatcher.BeginInvoke(new Action(() => { RestoreFromTray(); OpenChatFromNotification(chatId); }));
            }
            catch (Exception ex) { WriteLog("Ошибка обработки нажатия уведомления: " + ex); }
        };
        Loaded += MainWindow_Loaded;
        Closing += MainWindow_Closing;
        Application.Current.SessionEnding += (_, _) => _allowExit = true;
        SourceInitialized += (_, _) => InstallWorkAreaMaximizeFix();
        StateChanged += (_, _) => UpdateMaximizeButton();
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        try
        {
            Directory.CreateDirectory(UserDataFolder);
            WriteLog("Запуск AXML. Подготовка WebView2.");
            // Аппаратное декодирование HEVC (видео с iPhone): без него такие ролики идут со звуком, но с чёрным экраном.
            var environmentOptions = new CoreWebView2EnvironmentOptions
            {
                AdditionalBrowserArguments = "--enable-features=PlatformHEVCDecoderSupport"
            };
            var environment = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null, userDataFolder: UserDataFolder, options: environmentOptions);
            await MessengerView.EnsureCoreWebView2Async(environment);

            MessengerView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;

            // Убираем сохранённый ранее отказ и явно разрешаем уведомления
            // только для официального origin мессенджера.
            // Push-подписка на сайте всё равно создаётся только по нажатию пользователя.
            try
            {
                await MessengerView.CoreWebView2.Profile.SetPermissionStateAsync(
                    CoreWebView2PermissionKind.Notifications,
                    MessengerUri.GetLeftPart(UriPartial.Authority),
                    CoreWebView2PermissionState.Allow);
                WriteLog("В профиле WebView2 установлено разрешение уведомлений для " +
                    MessengerUri.GetLeftPart(UriPartial.Authority));
            }
            catch (Exception ex)
            {
                WriteLog("Не удалось установить разрешение уведомлений профиля: " + ex);
            }
            // Разрешаем Web Notifications только для официального домена мессенджера.
            // Подписка на Web Push по-прежнему создаётся только после нажатия пользователем «Включить уведомления».
            MessengerView.CoreWebView2.PermissionRequested += (_, args) =>
            {
                if (args.PermissionKind == CoreWebView2PermissionKind.Notifications &&
                    Uri.TryCreate(args.Uri, UriKind.Absolute, out var permissionOrigin) &&
                    permissionOrigin.Scheme == Uri.UriSchemeHttps &&
                    permissionOrigin.Host.Equals(MessengerUri.Host, StringComparison.OrdinalIgnoreCase))
                {
                    args.State = CoreWebView2PermissionState.Allow;
                    WriteLog("Разрешены системные уведомления для " + permissionOrigin.GetLeftPart(UriPartial.Authority));
                }
            };
            await MessengerView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                "(() => { const send = () => { if (document.body) chrome.webview.postMessage(getComputedStyle(document.body).backgroundColor); }; const watch = () => { if (!document.body) { setTimeout(watch, 50); return; } send(); new MutationObserver(send).observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] }); }; document.addEventListener('DOMContentLoaded', watch); if (document.readyState !== 'loading') watch(); })();");
            MessengerView.CoreWebView2.WebMessageReceived += (_, args) =>
            {
                try
                {
                    using var payload = JsonDocument.Parse(args.WebMessageAsJson);
                    var root = payload.RootElement;

                    if (root.ValueKind == JsonValueKind.String)
                    {
                        var colorText = root.GetString();
                        if (TryParseCssColor(colorText, out var color))
                        {
                            TitleBar.Background = new SolidColorBrush(color);
                            var luminance = (0.299 * color.R) + (0.587 * color.G) + (0.114 * color.B);
                            var foreground = luminance > 150 ? Brushes.Black : Brushes.White;
                            if (TitleBar.Child is Grid titleGrid)
                                foreach (var child in titleGrid.Children)
                                    if (child is Button button)
                                        button.Foreground = foreground;
                        }
                    }
                    else if (root.ValueKind == JsonValueKind.Object &&
                             root.TryGetProperty("type", out var type))
                    {
                        var messageType = type.GetString();
                        if (messageType == "avorerxml-notification" &&
                            root.TryGetProperty("sender", out var senderElement) &&
                            root.TryGetProperty("chatId", out var chatIdElement))
                        {
                            var sender = senderElement.GetString()?.Trim();
                            var chatId = chatIdElement.ValueKind == JsonValueKind.String ? chatIdElement.GetString() : chatIdElement.ToString();
                            var chatName = root.TryGetProperty("chatName", out var chatNameElement) &&
                                           chatNameElement.ValueKind == JsonValueKind.String
                                ? chatNameElement.GetString()?.Trim()
                                : null;
                            if (!string.IsNullOrWhiteSpace(sender) && !string.IsNullOrWhiteSpace(chatId))
                                ShowMessageNotification(sender, chatId, chatName);
                        }
                        else if (messageType == "avorerxml-log" &&
                                 root.TryGetProperty("message", out var logMessage) &&
                                 logMessage.ValueKind == JsonValueKind.String)
                        {
                            // Диагностика от сайта (например, почему не открылось превью видео).
                            var text = logMessage.GetString() ?? "";
                            WriteLog("Сайт: " + (text.Length > 500 ? text.Substring(0, 500) : text));
                        }
                        else if (messageType == "avorerxml-dismiss-chat-notifications" &&
                                 root.TryGetProperty("chatId", out var dismissChatIdElement))
                        {
                            var chatId = dismissChatIdElement.ValueKind == JsonValueKind.String
                                ? dismissChatIdElement.GetString()
                                : dismissChatIdElement.ToString();
                            if (!string.IsNullOrWhiteSpace(chatId))
                                DismissChatNotification(chatId);
                        }
                    }
                }
                catch (Exception ex)
                {
                    WriteLog("Ошибка обработки сообщения сайта: " + ex.Message);
                }
            };
            // Полноэкранный режим видео и других элементов страницы.
            MessengerView.CoreWebView2.ContainsFullScreenElementChanged += (_, _) =>
                SetFullScreen(MessengerView.CoreWebView2.ContainsFullScreenElement);
            MessengerView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            MessengerView.CoreWebView2.Settings.AreDevToolsEnabled = false;

            MessengerView.CoreWebView2.NewWindowRequested += (_, args) =>
            {
                args.Handled = true;
                OpenExternal(args.Uri);
            };

            MessengerView.CoreWebView2.NavigationStarting += (_, args) =>
            {
                if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var target))
                {
                    args.Cancel = true;
                    return;
                }

                if (target.Scheme is "https" or "http" &&
                    target.Host.Equals(MessengerUri.Host, StringComparison.OrdinalIgnoreCase))
                    return;

                args.Cancel = true;
                OpenExternal(args.Uri);
            };

            MessengerView.CoreWebView2.DocumentTitleChanged += (_, _) =>
            {
                var pageTitle = MessengerView.CoreWebView2.DocumentTitle;
                Title = string.IsNullOrWhiteSpace(pageTitle) ? "AXML" : $"{pageTitle} — AXML";
            };

            MessengerView.CoreWebView2.ProcessFailed += (_, args) =>
            {
                WriteLog($"Сбой процесса WebView2: {args.ProcessFailedKind}");
                StatusText.Text = "Компонент отображения завершил работу. Перезапустите AXML.";
                LoadingPanel.Visibility = Visibility.Visible;
            };

            MessengerView.NavigationCompleted += (_, args) =>
            {
                if (args.IsSuccess)
                {
                    WriteLog("Страница мессенджера успешно загружена.");
                    LoadingPanel.Visibility = Visibility.Collapsed;
                    _pageReady = true;
                    if (!string.IsNullOrWhiteSpace(_pendingChatId)) OpenChatFromNotification(_pendingChatId);
                }
                else
                {
                    WriteLog($"Ошибка загрузки страницы. WebErrorStatus: {args.WebErrorStatus}");
                    StatusText.Text = $"Не удалось загрузить AXML ({args.WebErrorStatus}). Проверьте подключение к интернету.";
                }
            };

            WriteLog("WebView2 инициализирован. Открываю сайт.");
            MessengerView.CoreWebView2.Navigate(MessengerUri.ToString());
        }
        catch (WebView2RuntimeNotFoundException ex)
        {
            WriteLog("Не найден Microsoft Edge WebView2 Runtime: " + ex);
            StatusText.Text = "Не найден Microsoft Edge WebView2 Runtime.";
            MessageBox.Show(
                "Для работы AXML требуется Microsoft Edge WebView2 Runtime. Установите его и запустите приложение снова.\n\nЖурнал: " + LogPath,
                "Требуется WebView2 Runtime", MessageBoxButton.OK, MessageBoxImage.Warning);
            OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/");
            _allowExit = true;
            Close();
        }
        catch (Exception ex)
        {
            WriteLog("Ошибка запуска: " + ex);
            StatusText.Text = "Не удалось запустить приложение.";
            MessageBox.Show($"Не удалось запустить AXML.\n\n{ex.Message}\n\nПодробный журнал: {LogPath}",
                "Ошибка запуска AXML", MessageBoxButton.OK, MessageBoxImage.Error);
            Close();
        }
    }

    // WPF не понимает rgb()/rgba() из CSS, поэтому разбираем цвет сами. Полностью прозрачный цвет пропускаем.
    private static readonly Regex CssRgb = new(
        @"^\s*rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)\s*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static bool TryParseCssColor(string? text, out Color color)
    {
        color = default;
        if (string.IsNullOrWhiteSpace(text)) return false;
        var match = CssRgb.Match(text);
        if (match.Success)
        {
            if (match.Groups[4].Success)
            {
                var alphaText = match.Groups[4].Value;
                var isPercent = alphaText.EndsWith('%');
                if (double.TryParse(alphaText.TrimEnd('%'), NumberStyles.Float, CultureInfo.InvariantCulture, out var alpha) &&
                    (isPercent ? alpha : alpha * 100) < 1)
                    return false;
            }
            color = Color.FromRgb(
                (byte)Math.Min(255, int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture)),
                (byte)Math.Min(255, int.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture)),
                (byte)Math.Min(255, int.Parse(match.Groups[3].Value, CultureInfo.InvariantCulture)));
            return true;
        }
        try
        {
            if (ColorConverter.ConvertFromString(text) is Color parsed) { color = parsed; return true; }
        }
        catch (FormatException) { }
        return false;
    }

    // Видео на весь экран: прячем свою панель и растягиваем окно на монитор целиком, поверх панели задач.
    private void SetFullScreen(bool on)
    {
        if (on == _fullScreen) return;
        _fullScreen = on;
        var chrome = System.Windows.Shell.WindowChrome.GetWindowChrome(this);
        if (chrome != null) chrome.CaptionHeight = on ? 0 : 26;   // иначе верхняя полоса видео работала бы как заголовок окна
        if (on)
        {
            _stateBeforeFullScreen = WindowState;
            TitleBar.Visibility = Visibility.Collapsed;
            if (WindowState == WindowState.Maximized) WindowState = WindowState.Normal;
            WindowState = WindowState.Maximized;
        }
        else
        {
            TitleBar.Visibility = Visibility.Visible;
            WindowState = WindowState.Normal;
            if (_stateBeforeFullScreen == WindowState.Maximized) WindowState = WindowState.Maximized;
        }
    }

    // Показываем системное уведомление Windows. Текст сообщения в приложение не передаётся.
    private void ShowMessageNotification(string sender, string chatId, string? chatName)
    {
        try
        {
            var builder = new ToastContentBuilder()
                .AddArgument("chatId", chatId)
                .AddText("AVORERXML");
            // Для групп показываем название чата, чтобы было видно, откуда сообщение.
            if (!string.IsNullOrWhiteSpace(chatName) &&
                !chatName.Equals(sender, StringComparison.OrdinalIgnoreCase))
                builder.AddText(chatName);
            var toastContent = builder
                .AddText(sender)
                .GetToastContent();
            var toast = new Windows.UI.Notifications.ToastNotification(toastContent.GetXml())
            {
                Tag = chatId,
                Group = "avorerxml-messages"
            };
            ToastNotificationManagerCompat.CreateToastNotifier().Show(toast);
            WriteLog("Показано системное уведомление о новом сообщении от " + sender);
        }
        catch (Exception ex)
        {
            WriteLog("Не удалось показать системное уведомление: " + ex);
        }
    }

    // Удаляем системное уведомление чата, когда пользователь открыл его в мессенджере.
    private void DismissChatNotification(string chatId)
    {
        try
        {
            Microsoft.Toolkit.Uwp.Notifications.ToastNotificationManagerCompat.History
                .Remove(chatId, "avorerxml-messages");
            WriteLog("Уведомление Windows удалено после открытия чата: " + chatId);
        }
        catch (Exception ex)
        {
            WriteLog("Не удалось удалить уведомление чата: " + ex);
        }
    }

    // Учитываем рабочую область Windows, чтобы максимизированное окно не закрывало панель задач.
    private void InstallWorkAreaMaximizeFix()
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        HwndSource.FromHwnd(hwnd)?.AddHook(WindowMessageHook);
    }

    private IntPtr WindowMessageHook(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message == 0x0024) // WM_GETMINMAXINFO
        {
            var info = Marshal.PtrToStructure<MinMaxInfo>(lParam);
            var monitor = MonitorFromWindow(hwnd, 2);
            if (monitor != IntPtr.Zero)
            {
                var mi = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
                if (GetMonitorInfo(monitor, ref mi))
                {
                    var area = _fullScreen ? mi.Monitor : mi.Work;
                    info.MaxPosition.X = area.Left - mi.Monitor.Left;
                    info.MaxPosition.Y = area.Top - mi.Monitor.Top;
                    info.MaxSize.X = area.Right - area.Left;
                    info.MaxSize.Y = area.Bottom - area.Top;
                    info.MaxTrackSize = info.MaxSize;
                    Marshal.StructureToPtr(info, lParam, true);
                    handled = true;
                }
            }
        }
        return IntPtr.Zero;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo
    {
        public NativePoint Reserved;
        public NativePoint MaxSize;
        public NativePoint MaxPosition;
        public NativePoint MinTrackSize;
        public NativePoint MaxTrackSize;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MonitorInfo
    {
        public int Size;
        public NativeRect Monitor;
        public NativeRect Work;
        public uint Flags;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

    private void MinimizeButton_Click(object sender, RoutedEventArgs e) =>
        WindowState = WindowState.Minimized;

    private void MaximizeButton_Click(object sender, RoutedEventArgs e)
    {
        WindowState = WindowState == WindowState.Maximized
            ? WindowState.Normal
            : WindowState.Maximized;
        UpdateMaximizeButton();
    }

    private void CloseButton_Click(object sender, RoutedEventArgs e) => HideToTray();

    private void InitializeTrayIcon()
    {
        _trayMenu = new System.Windows.Forms.ContextMenuStrip();
        _trayMenu.Items.Add("Открыть AXML", null, (_, _) => RestoreFromTray());
        _trayMenu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        _trayMenu.Items.Add("Закрыть AXML", null, (_, _) => { _allowExit = true; Close(); });
        var exe = Environment.ProcessPath ?? Process.GetCurrentProcess().MainModule?.FileName ?? "";
        var icon = System.Drawing.Icon.ExtractAssociatedIcon(exe);
        _trayIcon = new System.Windows.Forms.NotifyIcon { Icon = icon ?? System.Drawing.SystemIcons.Application, Text = "AVORERXML", ContextMenuStrip = _trayMenu, Visible = true };
        _trayIcon.MouseClick += (_, args) => { if (args.Button == System.Windows.Forms.MouseButtons.Left) _trayMenu.Show(System.Windows.Forms.Cursor.Position); };
    }

    private void HideToTray()
    {
        ShowInTaskbar = false; Hide();
        if (_trayIcon != null) _trayIcon.Visible = true;
        WriteLog("Окно скрыто в системный трей; приложение продолжает работать.");
    }

    private void RestoreFromTray()
    {
        ShowInTaskbar = true; Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate(); Topmost = true; Topmost = false; Focus();
    }

    private void OpenChatFromNotification(string chatId)
    {
        if (MessengerView.CoreWebView2 is null || !_pageReady) { _pendingChatId = chatId; return; }
        _pendingChatId = null;
        try { MessengerView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "avorerxml-open-chat", chatId })); WriteLog("Открытие чата из уведомления: " + chatId); }
        catch (Exception ex) { _pendingChatId = chatId; WriteLog("Ошибка перехода в чат: " + ex); }
    }

    private void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (!_allowExit) { e.Cancel = true; HideToTray(); return; }
        if (_trayIcon != null) { _trayIcon.Visible = false; _trayIcon.Dispose(); _trayIcon = null; }
        _trayMenu?.Dispose(); _trayMenu = null;
    }

    private void UpdateMaximizeButton()
    {
        if (MaximizeButton is not null)
            MaximizeButton.Content = WindowState == WindowState.Maximized ? "\uE923" : "\uE922";
    }

    private static string LogPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "AXML", "Logs", "startup.log");

    internal static void WriteLog(string message)
    {
        try
        {
            var directory = Path.GetDirectoryName(LogPath);
            if (!string.IsNullOrEmpty(directory))
                Directory.CreateDirectory(directory);
            File.AppendAllText(LogPath, $"[{DateTimeOffset.Now:O}] {message}{Environment.NewLine}");
        }
        catch
        {
            // Logging must never prevent the application from starting.
        }
    }

    private static void OpenExternal(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            return;

        Process.Start(new ProcessStartInfo(uri.ToString()) { UseShellExecute = true });
    }
}
