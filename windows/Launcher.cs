using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class Launcher
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length > 1 || (args.Length == 1 && args[0] != "--settings"))
            return 2;

        try
        {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string script = Path.Combine(root, "windows", "launch.ps1");
            string powershell = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.System),
                "WindowsPowerShell", "v1.0", "powershell.exe");

            if (!File.Exists(script))
                throw new FileNotFoundException("Restore the project folder and run install.cmd again.", script);

            var startup = new ProcessStartInfo
            {
                FileName = powershell,
                Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"" +
                    (args.Length == 1 ? " -OpenSettings" : ""),
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true
            };

            // Select the Windows PowerShell module paths even when launched from PowerShell 7.
            startup.EnvironmentVariables.Remove("PSModulePath");
            using (Process.Start(startup)) { }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Codex Startup Animation", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
