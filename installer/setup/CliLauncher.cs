// installer/setup/CliLauncher.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;

[assembly: AssemblyTitle("CrimeCode CLI")]
[assembly: AssemblyDescription("CrimeCode Native Command-Line Launcher")]
[assembly: AssemblyCompany("CrimeCode")]
[assembly: AssemblyProduct("CrimeCode")]
[assembly: AssemblyVersion("2.3.0.0")]
[assembly: AssemblyFileVersion("2.3.0.0")]

namespace CrimeCodeCliLauncher
{
    internal static class Program
    {
        public static int Main(string[] args)
        {
            string selfExe = Process.GetCurrentProcess().MainModule.FileName;
            string binDir = Path.GetDirectoryName(selfExe) ?? AppDomain.CurrentDomain.BaseDirectory;
            string appRoot = Path.GetFullPath(Path.Combine(binDir, ".."));

            string cliExe = Path.Combine(appRoot, "resources", "opencode-cli.exe");
            if (!File.Exists(cliExe))
            {
                cliExe = Path.Combine(binDir, "opencode-cli.exe");
            }

            if (!File.Exists(cliExe))
            {
                Console.Error.WriteLine("CrimeCode CLI binary was not found at: " + cliExe);
                return 1;
            }

            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string xdgRoot = Path.Combine(appData, "ai.crimecode.desktop", "xdg");
            EnsureEnvDir("XDG_DATA_HOME", Path.Combine(xdgRoot, "data"));
            EnsureEnvDir("XDG_CONFIG_HOME", Path.Combine(xdgRoot, "config"));
            EnsureEnvDir("XDG_CACHE_HOME", Path.Combine(xdgRoot, "cache"));
            EnsureEnvDir("XDG_STATE_HOME", Path.Combine(xdgRoot, "state"));

            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = cliExe,
                Arguments = QuoteArguments(args),
                UseShellExecute = false
            };

            using (Process child = Process.Start(psi))
            {
                if (child == null) return 1;
                child.WaitForExit();
                return child.ExitCode;
            }
        }

        private static void EnsureEnvDir(string envVar, string fallbackPath)
        {
            string val = Environment.GetEnvironmentVariable(envVar);
            if (string.IsNullOrWhiteSpace(val))
            {
                val = fallbackPath;
                Environment.SetEnvironmentVariable(envVar, val);
            }
            try
            {
                Directory.CreateDirectory(val);
            }
            catch { }
        }

        private static string QuoteArguments(string[] args)
        {
            if (args == null || args.Length == 0) return "";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < args.Length; i++)
            {
                if (i > 0) sb.Append(' ');
                string arg = args[i] ?? "";
                if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0)
                {
                    sb.Append(arg);
                }
                else
                {
                    sb.Append('"');
                    int backslashes = 0;
                    for (int j = 0; j < arg.Length; j++)
                    {
                        char c = arg[j];
                        if (c == '\\')
                        {
                            backslashes++;
                        }
                        else if (c == '"')
                        {
                            sb.Append('\\', backslashes * 2 + 1);
                            sb.Append('"');
                            backslashes = 0;
                        }
                        else
                        {
                            if (backslashes > 0)
                            {
                                sb.Append('\\', backslashes);
                                backslashes = 0;
                            }
                            sb.Append(c);
                        }
                    }
                    if (backslashes > 0)
                        sb.Append('\\', backslashes * 2);
                    sb.Append('"');
                }
            }
            return sb.ToString();
        }
    }
}
