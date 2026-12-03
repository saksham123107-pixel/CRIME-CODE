// installer/setup/InstallerEngine.cs
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

namespace CrimeCodeSetup
{
    internal sealed class InstallOptions
    {
        public string InstallDir { get; set; }
        public bool CreateDesktopShortcut { get; set; }
        public bool CreateStartMenuShortcuts { get; set; }
        public bool AddToUserPath { get; set; }
        public bool LaunchAfterInstall { get; set; }
    }

    internal sealed class InstallProgress
    {
        public int Stage { get; set; }
        public double Percent { get; set; }
        public string Headline { get; set; }
        public string Detail { get; set; }
        public string LogLine { get; set; }
        public long ExtractedBytes { get; set; }
        public long TotalBytes { get; set; }
    }

    internal static class InstallerEngine
    {
        public const string AppName = "CrimeCode";
        public const string AppPublisher = "CrimeCode";
        public const string AppVersion = "2.3.0";
        public const string AppUrl = "https://github.com/Tazmyan/CrimeCode";
        public const string UninstallRegistrySubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CrimeCode";

        private const int HWND_BROADCAST = 0xffff;
        private const uint WM_SETTINGCHANGE = 0x001A;
        private const uint SMTO_ABORTIFHUNG = 0x0002;

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        private static extern IntPtr SendMessageTimeout(
            IntPtr hWnd,
            uint Msg,
            UIntPtr wParam,
            string lParam,
            uint fuFlags,
            uint uTimeout,
            out UIntPtr lpdwResult);

        // Fixed AppData destination (%LOCALAPPDATA%\CrimeCode) — never prompts for a folder.
        public static string DefaultInstallDirectory()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "CrimeCode");
        }

        public static string ExistingInstallDirectory()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(UninstallRegistrySubKey, false))
                {
                    if (key != null)
                    {
                        string loc = key.GetValue("InstallLocation") as string;
                        if (!string.IsNullOrWhiteSpace(loc))
                            return loc;
                    }
                }
            }
            catch { }
            return DefaultInstallDirectory();
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes < 0) return "Unknown";
            double gb = bytes / (1024.0 * 1024.0 * 1024.0);
            if (gb >= 1.0) return string.Format("{0:0.0} GB", gb);
            double mb = bytes / (1024.0 * 1024.0);
            return string.Format("{0:0} MB", mb);
        }

        public static Task RunInstallAsync(
            InstallOptions options,
            Action<InstallProgress> report,
            CancellationToken ct)
        {
            return Task.Run(() => ExecuteInstall(options, report, ct), ct);
        }

        public static Task RunUninstallAsync(
            string installDir,
            Action<InstallProgress> report)
        {
            return Task.Run(() => ExecuteUninstall(installDir, report));
        }

        private static void Emit(
            Action<InstallProgress> report,
            int stage,
            double percent,
            string headline,
            string detail,
            string logLine,
            long extractedBytes = 0,
            long totalBytes = 0)
        {
            if (report == null) return;
            report(new InstallProgress
            {
                Stage = stage,
                Percent = Math.Max(0.0, Math.Min(100.0, percent)),
                Headline = headline,
                Detail = detail,
                LogLine = logLine,
                ExtractedBytes = extractedBytes,
                TotalBytes = totalBytes
            });
        }

        private static void ExecuteInstall(
            InstallOptions options,
            Action<InstallProgress> report,
            CancellationToken ct)
        {
            string targetRoot = Path.GetFullPath(
                string.IsNullOrWhiteSpace(options.InstallDir)
                    ? DefaultInstallDirectory()
                    : options.InstallDir.Trim());

            Emit(report, 1, 2, "Installing CrimeCode...", "Preparing destination directory...",
                "target  " + targetRoot);

            StopProcessesUnderDirectory(targetRoot, report);

            string staleResources = Path.Combine(targetRoot, "resources");
            string staleLegacyPkg = Path.Combine(targetRoot, "desktop-pkg");
            if (Directory.Exists(staleResources) || Directory.Exists(staleLegacyPkg))
            {
                Emit(report, 1, 5, "Installing CrimeCode...", "Removing previous version files...",
                    "clean   " + staleResources);
                TryDeleteDirectory(staleResources);
                TryDeleteDirectory(staleLegacyPkg);
                TryDeleteDirectory(Path.Combine(targetRoot, "shortcuts"));
                TryDeleteDirectory(Path.Combine(targetRoot, "electron"));
            }

            Directory.CreateDirectory(targetRoot);

            long compressedBytes;
            long totalUncompressed = 0;
            using (Stream raw = PayloadArchive.OpenPayloadStream(out compressedBytes))
            using (ZipArchive zip = new ZipArchive(raw, ZipArchiveMode.Read, false))
            {
                int totalEntries = zip.Entries.Count;
                for (int i = 0; i < totalEntries; i++)
                {
                    totalUncompressed += Math.Max(0L, zip.Entries[i].Length);
                }
                if (totalUncompressed <= 0) totalUncompressed = 1;

                Emit(report, 2, 8, "Installing CrimeCode...",
                    "Extracting files...",
                    string.Format("archive {0} ({1} files)", FormatBytes(compressedBytes), totalEntries),
                    0, totalUncompressed);

                byte[] copyBuffer = new byte[131072];
                long extractedBytes = 0;
                long lastReportTick = 0;

                for (int i = 0; i < totalEntries; i++)
                {
                    ct.ThrowIfCancellationRequested();
                    ZipArchiveEntry entry = zip.Entries[i];
                    string rel = entry.FullName.Replace('/', Path.DirectorySeparatorChar);

                    if (string.IsNullOrEmpty(entry.Name) && rel.EndsWith(Path.DirectorySeparatorChar.ToString()))
                    {
                        Directory.CreateDirectory(Path.Combine(targetRoot, rel));
                        continue;
                    }

                    string destPath = Path.GetFullPath(Path.Combine(targetRoot, rel));
                    if (!destPath.StartsWith(targetRoot, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("Blocked unsafe archive path: " + entry.FullName);

                    string parent = Path.GetDirectoryName(destPath);
                    if (!string.IsNullOrEmpty(parent))
                        Directory.CreateDirectory(parent);

                    using (Stream entryStream = entry.Open())
                    using (FileStream outStream = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        int n;
                        while ((n = entryStream.Read(copyBuffer, 0, copyBuffer.Length)) > 0)
                        {
                            outStream.Write(copyBuffer, 0, n);
                            extractedBytes += n;

                            long now = Environment.TickCount;
                            if (now - lastReportTick >= 45)
                            {
                                lastReportTick = now;
                                double ratio = (double)extractedBytes / (double)totalUncompressed;
                                double pct = 8.0 + (ratio * 80.0);
                                Emit(report, 2, pct,
                                    "Installing CrimeCode...",
                                    rel,
                                    null,
                                    extractedBytes,
                                    totalUncompressed);
                            }
                        }
                    }

                    try
                    {
                        if (entry.LastWriteTime.Year >= 2000)
                            File.SetLastWriteTime(destPath, entry.LastWriteTime.DateTime);
                    }
                    catch { }

                    if (i == 0 || (i + 1) % 35 == 0 || i == totalEntries - 1)
                    {
                        double ratio = (double)extractedBytes / (double)totalUncompressed;
                        double pct = 8.0 + (ratio * 80.0);
                        Emit(report, 2, pct,
                            "Installing CrimeCode...",
                            rel,
                            "extract " + rel,
                            extractedBytes,
                            totalUncompressed);
                    }
                }

                string mainExe = Path.Combine(targetRoot, "CrimeCode.exe");
                string cliLauncherExe = Path.Combine(targetRoot, "bin", "crimecode.exe");
                string uninstallerPath = Path.Combine(targetRoot, "CrimeCode-Uninstall.exe");

                Emit(report, 3, 90, "Configuring environment...", "Writing uninstaller...",
                    "write   " + uninstallerPath, totalUncompressed, totalUncompressed);
                PayloadArchive.CopyCleanStubExecutable(uninstallerPath);

                if (options.CreateStartMenuShortcuts)
                {
                    Emit(report, 3, 93, "Configuring environment...", "Creating Start Menu shortcuts...",
                        "link    Start Menu\\Programs\\CrimeCode", totalUncompressed, totalUncompressed);
                    string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                    string groupDir = Path.Combine(programs, "CrimeCode");
                    Directory.CreateDirectory(groupDir);

                    CreateShortcut(
                        Path.Combine(groupDir, "CrimeCode.lnk"),
                        mainExe,
                        "",
                        targetRoot,
                        mainExe,
                        "CrimeCode");

                    if (File.Exists(cliLauncherExe))
                    {
                        CreateShortcut(
                            Path.Combine(groupDir, "CrimeCode CLI.lnk"),
                            Environment.ExpandEnvironmentVariables("%ComSpec%"),
                            "/k \"" + cliLauncherExe + "\"",
                            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                            cliLauncherExe,
                            "CrimeCode CLI");
                    }

                    CreateShortcut(
                        Path.Combine(groupDir, "Uninstall CrimeCode.lnk"),
                        uninstallerPath,
                        "--uninstall",
                        targetRoot,
                        uninstallerPath,
                        "Uninstall CrimeCode");
                }

                if (options.CreateDesktopShortcut)
                {
                    Emit(report, 3, 95, "Configuring environment...", "Creating desktop shortcut...",
                        "link    Desktop\\CrimeCode.lnk", totalUncompressed, totalUncompressed);
                    string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    CreateShortcut(
                        Path.Combine(desktop, "CrimeCode.lnk"),
                        mainExe,
                        "",
                        targetRoot,
                        mainExe,
                        "CrimeCode");
                }

                if (options.AddToUserPath)
                {
                    string binDir = Path.Combine(targetRoot, "bin");
                    Emit(report, 3, 97, "Configuring environment...", "Adding 'crimecode' to user PATH...",
                        "path    " + binDir, totalUncompressed, totalUncompressed);
                    RemoveSegmentFromUserPath(Path.Combine(targetRoot, "shortcuts"));
                    AddSegmentToUserPath(binDir);
                }

                Emit(report, 3, 99, "Configuring environment...", "Registering application...",
                    "reg     HKCU\\" + UninstallRegistrySubKey, totalUncompressed, totalUncompressed);
                RegisterUninstaller(targetRoot, uninstallerPath, mainExe, totalUncompressed);

                PrewarmBackgroundService(targetRoot);
                BroadcastEnvironmentChange();
            }

            Emit(report, 4, 100, "Installation complete", targetRoot,
                "done    installed successfully", totalUncompressed, totalUncompressed);
        }

        private static void ExecuteUninstall(string installDir, Action<InstallProgress> report)
        {
            string targetRoot = Path.GetFullPath(installDir.Trim());
            int currentPid = Process.GetCurrentProcess().Id;

            Emit(report, 1, 10, "Stopping running CrimeCode executables", targetRoot,
                "[stop] Checking processes under " + targetRoot);
            StopProcessesUnderDirectory(targetRoot, report, currentPid);

            string binDir = Path.Combine(targetRoot, "bin");
            Emit(report, 2, 35, "Removing crimecode.exe from user PATH", binDir,
                "[path] Removing " + binDir + " from HKCU\\Environment\\Path");
            RemoveSegmentFromUserPath(binDir);
            RemoveSegmentFromUserPath(Path.Combine(targetRoot, "shortcuts"));

            Emit(report, 2, 55, "Removing Start Menu and Desktop shortcuts", "CrimeCode",
                "[shortcut] Cleaning shortcuts");
            string desktopLnk = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                "CrimeCode.lnk");
            TryDeleteFile(desktopLnk);

            string startMenuGroup = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                "CrimeCode");
            TryDeleteDirectory(startMenuGroup);

            Emit(report, 3, 75, "Removing AppData binaries", targetRoot,
                "[files] Deleting " + targetRoot);
            for (int attempt = 0; attempt < 4; attempt++)
            {
                if (!Directory.Exists(targetRoot)) break;
                TryDeleteDirectory(targetRoot);
                if (Directory.Exists(targetRoot))
                    Thread.Sleep(450);
            }

            Emit(report, 3, 92, "Cleaning Windows registry", UninstallRegistrySubKey,
                "[registry] Removing Uninstall entry");
            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(UninstallRegistrySubKey, false);
            }
            catch { }

            BroadcastEnvironmentChange();

            Emit(report, 4, 100, "CrimeCode has been uninstalled", targetRoot,
                "[done] Uninstallation complete.");
        }

        public static void LaunchInstalledApp(string installDir)
        {
            string mainExe = Path.Combine(installDir, "CrimeCode.exe");
            if (File.Exists(mainExe))
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = mainExe,
                    WorkingDirectory = installDir,
                    UseShellExecute = true
                });
            }
        }

        private static void PrewarmBackgroundService(string installDir)
        {
            try
            {
                string cliExe = Path.Combine(installDir, "resources", "opencode-cli.exe");
                if (!File.Exists(cliExe)) return;

                string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                string xdgRoot = Path.Combine(appData, "ai.crimecode.desktop", "xdg");
                string dataDir = Path.Combine(xdgRoot, "data");
                string configDir = Path.Combine(xdgRoot, "config");
                string cacheDir = Path.Combine(xdgRoot, "cache");
                string stateDir = Path.Combine(xdgRoot, "state");
                Directory.CreateDirectory(dataDir);
                Directory.CreateDirectory(configDir);
                Directory.CreateDirectory(cacheDir);
                Directory.CreateDirectory(stateDir);

                string safeWorkspace = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    "CrimeCode");
                Directory.CreateDirectory(safeWorkspace);

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = cliExe,
                    Arguments = "serve --service --hostname 127.0.0.1 --port 3085",
                    WorkingDirectory = safeWorkspace,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                psi.EnvironmentVariables["XDG_DATA_HOME"] = dataDir;
                psi.EnvironmentVariables["XDG_CONFIG_HOME"] = configDir;
                psi.EnvironmentVariables["XDG_CACHE_HOME"] = cacheDir;
                psi.EnvironmentVariables["XDG_STATE_HOME"] = stateDir;
                psi.EnvironmentVariables["OPENCODE_CLIENT"] = "desktop";
                psi.EnvironmentVariables["OPENCODE_EXPERIMENTAL_FILEWATCHER"] = "false";
                psi.EnvironmentVariables["OPENCODE_EXPERIMENTAL_ICON_DISCOVERY"] = "false";
                psi.EnvironmentVariables["NO_PROXY"] = "127.0.0.1,localhost,::1";
                psi.EnvironmentVariables["no_proxy"] = "127.0.0.1,localhost,::1";
                Process.Start(psi);
            }
            catch { }
        }

        private static void StopProcessesUnderDirectory(string rootDir, Action<InstallProgress> report, int skipPid = -1)
        {
            string normalized = NormalizeSegment(rootDir) + "\\";
            string currentExe = NormalizeSegment(PayloadArchive.CurrentExecutablePath());

            Process[] all = Process.GetProcesses();
            int stopped = 0;
            for (int i = 0; i < all.Length; i++)
            {
                Process proc = all[i];
                try
                {
                    if (proc.Id == Process.GetCurrentProcess().Id || proc.Id == skipPid)
                        continue;

                    string exePath = null;
                    try
                    {
                        exePath = proc.MainModule != null ? proc.MainModule.FileName : null;
                    }
                    catch
                    {
                        continue;
                    }

                    if (string.IsNullOrEmpty(exePath)) continue;
                    string normExe = NormalizeSegment(exePath);
                    if (string.Equals(normExe, currentExe, StringComparison.OrdinalIgnoreCase)) continue;

                    if (normExe.StartsWith(normalized, StringComparison.OrdinalIgnoreCase))
                    {
                        Emit(report, 1, 4, "Closing running CrimeCode process",
                            string.Format("{0} (PID {1})", proc.ProcessName, proc.Id),
                            string.Format("[stop] Stopping {0} (PID {1})", proc.ProcessName, proc.Id));
                        proc.Kill();
                        proc.WaitForExit(3000);
                        stopped++;
                    }
                }
                catch { }
                finally
                {
                    proc.Dispose();
                }
            }

            if (stopped > 0)
                Thread.Sleep(500);
        }

        private static void CreateShortcut(
            string shortcutPath,
            string targetPath,
            string arguments,
            string workingDir,
            string iconExePath,
            string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;

            object shell = Activator.CreateInstance(shellType);
            try
            {
                dynamic lnk = shellType.InvokeMember(
                    "CreateShortcut",
                    System.Reflection.BindingFlags.InvokeMethod,
                    null,
                    shell,
                    new object[] { shortcutPath });

                lnk.TargetPath = targetPath;
                if (!string.IsNullOrEmpty(arguments))
                    lnk.Arguments = arguments;
                if (!string.IsNullOrEmpty(workingDir))
                    lnk.WorkingDirectory = workingDir;
                if (!string.IsNullOrEmpty(iconExePath) && File.Exists(iconExePath))
                    lnk.IconLocation = iconExePath + ",0";
                if (!string.IsNullOrEmpty(description))
                    lnk.Description = description;
                lnk.Save();
            }
            finally
            {
                if (Marshal.IsComObject(shell))
                    Marshal.ReleaseComObject(shell);
            }
        }

        private static string NormalizeSegment(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return "";
            string trimmed = value.Trim().Trim('"');
            while (trimmed.Length > 3 && trimmed.EndsWith("\\", StringComparison.Ordinal))
                trimmed = trimmed.Substring(0, trimmed.Length - 1);
            return trimmed.ToUpperInvariant();
        }

        private static void AddSegmentToUserPath(string segment)
        {
            using (RegistryKey env = Registry.CurrentUser.OpenSubKey("Environment", true)
                ?? Registry.CurrentUser.CreateSubKey("Environment"))
            {
                string raw = (env.GetValue("Path", "", RegistryValueOptions.DoNotExpandEnvironmentNames) as string) ?? "";
                string[] parts = raw.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
                string targetNorm = NormalizeSegment(segment);

                for (int i = 0; i < parts.Length; i++)
                {
                    if (NormalizeSegment(parts[i]) == targetNorm)
                        return;
                }

                string updated = raw.Length == 0
                    ? segment
                    : (raw.EndsWith(";", StringComparison.Ordinal) ? raw + segment : raw + ";" + segment);

                env.SetValue("Path", updated, RegistryValueKind.ExpandString);
            }
        }

        private static void RemoveSegmentFromUserPath(string segment)
        {
            using (RegistryKey env = Registry.CurrentUser.OpenSubKey("Environment", true))
            {
                if (env == null) return;
                string raw = (env.GetValue("Path", "", RegistryValueOptions.DoNotExpandEnvironmentNames) as string) ?? "";
                if (string.IsNullOrEmpty(raw)) return;

                string targetNorm = NormalizeSegment(segment);
                string[] parts = raw.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
                List<string> kept = new List<string>(parts.Length);
                for (int i = 0; i < parts.Length; i++)
                {
                    if (NormalizeSegment(parts[i]) != targetNorm)
                        kept.Add(parts[i]);
                }

                if (kept.Count == 0)
                    env.DeleteValue("Path", false);
                else
                    env.SetValue("Path", string.Join(";", kept.ToArray()), RegistryValueKind.ExpandString);
            }
        }

        private static void RegisterUninstaller(
            string targetRoot,
            string uninstallerPath,
            string iconExePath,
            long totalBytes)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallRegistrySubKey))
            {
                if (key == null) return;
                key.SetValue("DisplayName", AppName, RegistryValueKind.String);
                key.SetValue("DisplayVersion", AppVersion, RegistryValueKind.String);
                key.SetValue("Publisher", AppPublisher, RegistryValueKind.String);
                key.SetValue("URLInfoAbout", AppUrl, RegistryValueKind.String);
                key.SetValue("InstallLocation", targetRoot, RegistryValueKind.String);
                key.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"), RegistryValueKind.String);
                if (File.Exists(iconExePath))
                    key.SetValue("DisplayIcon", iconExePath + ",0", RegistryValueKind.String);
                key.SetValue("UninstallString", "\"" + uninstallerPath + "\" --uninstall", RegistryValueKind.String);
                key.SetValue("QuietUninstallString", "\"" + uninstallerPath + "\" --uninstall --silent", RegistryValueKind.String);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                int sizeKb = (int)Math.Max(1024L, totalBytes / 1024L);
                key.SetValue("EstimatedSize", sizeKb, RegistryValueKind.DWord);
            }
        }

        private static void BroadcastEnvironmentChange()
        {
            try
            {
                UIntPtr result;
                SendMessageTimeout(
                    (IntPtr)HWND_BROADCAST,
                    WM_SETTINGCHANGE,
                    UIntPtr.Zero,
                    "Environment",
                    SMTO_ABORTIFHUNG,
                    1500,
                    out result);
            }
            catch { }
        }

        private static void TryDeleteFile(string path)
        {
            try
            {
                if (File.Exists(path))
                {
                    File.SetAttributes(path, FileAttributes.Normal);
                    File.Delete(path);
                }
            }
            catch { }
        }

        private static void TryDeleteDirectory(string dir)
        {
            try
            {
                if (!Directory.Exists(dir)) return;
                foreach (string file in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
                {
                    try { File.SetAttributes(file, FileAttributes.Normal); } catch { }
                }
                Directory.Delete(dir, true);
            }
            catch { }
        }
    }
}
