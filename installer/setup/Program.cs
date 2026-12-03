// installer/setup/Program.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows;

[assembly: AssemblyTitle("CrimeCode Setup")]
[assembly: AssemblyDescription("CrimeCode Setup")]
[assembly: AssemblyCompany("CrimeCode")]
[assembly: AssemblyProduct("CrimeCode")]
[assembly: AssemblyVersion("2.3.0.0")]
[assembly: AssemblyFileVersion("2.3.0.0")]

namespace CrimeCodeSetup
{
    internal static class Program
    {
        [STAThread]
        public static int Main(string[] args)
        {
            bool silent = false;
            bool uninstall = false;
            string customDir = null;
            string uninstallFrom = null;

            string currentExe = PayloadArchive.CurrentExecutablePath();
            string exeName = Path.GetFileNameWithoutExtension(currentExe) ?? "";
            if (exeName.IndexOf("uninstall", StringComparison.OrdinalIgnoreCase) >= 0)
                uninstall = true;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? "";
                if (a.Equals("/SILENT", StringComparison.OrdinalIgnoreCase) ||
                    a.Equals("/VERYSILENT", StringComparison.OrdinalIgnoreCase) ||
                    a.Equals("--silent", StringComparison.OrdinalIgnoreCase) ||
                    a.Equals("-s", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (a.Equals("--uninstall", StringComparison.OrdinalIgnoreCase) ||
                         a.Equals("/UNINSTALL", StringComparison.OrdinalIgnoreCase))
                {
                    uninstall = true;
                }
                else if (a.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase))
                {
                    customDir = a.Substring("--dir=".Length).Trim('"');
                }
                else if (a.StartsWith("/DIR=", StringComparison.OrdinalIgnoreCase))
                {
                    customDir = a.Substring("/DIR=".Length).Trim('"');
                }
                else if (a.StartsWith("--uninstall-from=", StringComparison.OrdinalIgnoreCase))
                {
                    uninstall = true;
                    uninstallFrom = a.Substring("--uninstall-from=".Length).Trim('"');
                }
            }

            if (uninstall && string.IsNullOrEmpty(uninstallFrom))
            {
                string exeDir = Path.GetDirectoryName(currentExe) ?? "";
                string tempDir = Path.GetTempPath().TrimEnd('\\');
                if (!exeDir.StartsWith(tempDir, StringComparison.OrdinalIgnoreCase) &&
                    File.Exists(Path.Combine(exeDir, "CrimeCode-Uninstall.exe")))
                {
                    try
                    {
                        string tempRunner = Path.Combine(
                            Path.GetTempPath(),
                            "CrimeCode-Uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
                        PayloadArchive.CopyCleanStubExecutable(tempRunner);
                        string forwardedArgs = "--uninstall-from=\"" + exeDir + "\"" + (silent ? " --silent" : "");
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = tempRunner,
                            Arguments = forwardedArgs,
                            WorkingDirectory = Path.GetTempPath(),
                            UseShellExecute = false
                        });
                        return 0;
                    }
                    catch
                    {
                        uninstallFrom = exeDir;
                    }
                }
            }

            string targetDir = !string.IsNullOrEmpty(uninstallFrom)
                ? uninstallFrom
                : (!string.IsNullOrEmpty(customDir)
                    ? customDir
                    : (uninstall ? InstallerEngine.ExistingInstallDirectory() : InstallerEngine.DefaultInstallDirectory()));

            if (silent)
            {
                try
                {
                    if (uninstall)
                    {
                        InstallerEngine.RunUninstallAsync(targetDir, null).GetAwaiter().GetResult();
                    }
                    else
                    {
                        InstallOptions opts = new InstallOptions
                        {
                            InstallDir = targetDir,
                            CreateDesktopShortcut = false,
                            CreateStartMenuShortcuts = true,
                            AddToUserPath = true,
                            LaunchAfterInstall = true
                        };
                        InstallerEngine.RunInstallAsync(opts, null, System.Threading.CancellationToken.None)
                            .GetAwaiter()
                            .GetResult();
                        InstallerEngine.LaunchInstalledApp(targetDir);
                    }
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("[CrimeCode Setup] " + ex.Message);
                    return 1;
                }
            }

            Application app = new Application();
            MainWindow win = new MainWindow(uninstall, targetDir);
            app.Run(win);
            return 0;
        }
    }
}
