#Requires -Version 5.1
param([switch]$Restore)

$ErrorActionPreference = 'Stop'

function Move-CodexStartupFile([string]$Staged, [string]$Destination) {
    if ([IO.File]::Exists($Destination)) {
        $backup = $Staged + '.previous'
        [IO.File]::Replace($Staged, $Destination, $backup)
        [IO.File]::Delete($backup)
    } else {
        [IO.File]::Move($Staged, $Destination)
    }
}

function Build-CodexStartupLauncher([string]$Root) {
    $source = Join-Path $Root 'windows\Launcher.cs'
    $target = Join-Path $Root 'CodexStartup.exe'
    $staged = Join-Path $Root ('launcher-' + [Guid]::NewGuid().ToString('N') + '.exe')
    try {
        Add-Type -LiteralPath $source -ReferencedAssemblies 'System.dll','System.Windows.Forms.dll' -OutputAssembly $staged -OutputType WindowsApplication
        Move-CodexStartupFile $staged $target
    } finally {
        if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) }
    }
    return $target
}

function Assert-CodexStartupInstallFiles([string]$Root) {
    $required = @(
        'windows\Launcher.cs', 'windows\Activation.cs', 'windows\launch.ps1', 'windows\verify-port.ps1',
        'extension\windows.mjs', 'extension\cdp.mjs', 'extension\payload.mjs', 'extension\renderer.mjs',
        'extension\opening-movie.mjs', 'extension\window-sizing.mjs', 'extension\responsive-rules.json',
        'extension\wallpaper.css', 'index.html', 'style.css', 'image-settings.js', 'animation.js',
        'assets\avatar.jpg', 'assets\artwork.jpg', 'assets\artwork.webp', 'assets\contours.js',
        'assets\startup.mp4', 'assets\wallpaper.mp4'
    )
    $missing = foreach ($relative in $required) {
        $file = Get-Item -LiteralPath (Join-Path $Root $relative) -ErrorAction SilentlyContinue
        if ($null -eq $file -or $file.PSIsContainer -or $file.Length -eq 0) { $relative }
    }
    if ($missing) {
        throw ('The startup animation folder is incomplete. Extract the whole archive and run install.cmd again. Missing: ' + ($missing -join ', '))
    }
}

function Test-CodexManagedShortcut($Shortcut) {
    return $Shortcut.Description -eq 'Codex Startup Animation for Windows (ChatGPT)' -and
        [IO.Path]::GetFileName($Shortcut.TargetPath) -eq 'CodexStartup.exe' -and
        -not $Shortcut.Arguments
}

function Test-OfficialCodexShortcut($Shortcut, [string]$Path, $Package) {
    $executable = Join-Path $Package.InstallLocation 'app\ChatGPT.exe'
    $appId = $Package.PackageFamilyName + '!App'
    if (-not $Shortcut.Arguments -and
        ($Shortcut.TargetPath -eq $executable -or $Shortcut.TargetPath -eq "shell:AppsFolder\$appId")) {
        return $true
    }
    if ($Shortcut.TargetPath -eq (Join-Path $env:SystemRoot 'explorer.exe') -and
        $Shortcut.Arguments.Trim().Trim('"') -eq "shell:AppsFolder\$appId") {
        return $true
    }
    if ($Shortcut.TargetPath -or $Shortcut.Arguments) { return $false }
    $folder = (New-Object -ComObject Shell.Application).NameSpace((Split-Path -Parent $Path))
    $item = if ($folder) { $folder.ParseName([IO.Path]::GetFileName($Path)) }
    if (-not $item) { return $false }
    $parsingPath = $item.ExtendedProperty('System.Link.TargetParsingPath')
    return $parsingPath -eq $appId -or $parsingPath -eq "shell:AppsFolder\$appId"
}

function Remove-LegacyCodexShortcuts($Shell, [string]$Desktop) {
    $legacy = @{ 'Codex Animation' = ''; 'Codex Image Settings' = '--settings' }
    foreach ($name in $legacy.Keys) {
        $path = Join-Path $Desktop ($name + '.lnk')
        if (-not [IO.File]::Exists($path)) { continue }
        $shortcut = $Shell.CreateShortcut($path)
        if ($shortcut.Description -eq 'Codex Startup Animation for Windows' -and
            [IO.Path]::GetFileName($shortcut.TargetPath) -eq 'CodexStartup.exe' -and
            $shortcut.Arguments -eq $legacy[$name]) {
            [IO.File]::Delete($path)
        }
    }
}

function Install-CodexStartupShortcut([string]$Root, [string]$Desktop, $Package, [string]$BackupDirectory) {
    $shell = New-Object -ComObject WScript.Shell
    $launcher = Join-Path $Root 'CodexStartup.exe'
    $path = Join-Path $Desktop 'ChatGPT.lnk'
    $officialPath = Join-Path $Package.InstallLocation 'app\ChatGPT.exe'
    $icon = $officialPath + ',0'
    $backupOriginal = $false
    if ([IO.File]::Exists($path)) {
        $original = $shell.CreateShortcut($path)
        if (-not (Test-CodexManagedShortcut $original)) {
            if (-not (Test-OfficialCodexShortcut $original $path $Package)) {
                throw "This shortcut does not point to the official ChatGPT app: $path"
            }
            $backupOriginal = $true
        }
        if ($original.IconLocation -and $original.IconLocation -notmatch '^\s*,') {
            $icon = $original.IconLocation
        }
    } elseif ([IO.File]::Exists((Join-Path $Desktop 'ChatGPT.url'))) {
        throw 'The desktop already has an Internet shortcut named ChatGPT. Rename it before installing.'
    }

    $staged = Join-Path $Desktop ('.codex-startup-' + [Guid]::NewGuid().ToString('N') + '.lnk')
    try {
        $shortcut = $shell.CreateShortcut($staged)
        $shortcut.TargetPath = $launcher
        $shortcut.Arguments = ''
        $shortcut.WorkingDirectory = $Root
        $shortcut.Description = 'Codex Startup Animation for Windows (ChatGPT)'
        $shortcut.IconLocation = $icon
        $shortcut.Save()
        if ($backupOriginal) {
            [IO.Directory]::CreateDirectory($BackupDirectory) | Out-Null
            $backup = Join-Path $BackupDirectory 'ChatGPT.lnk'
            $backupStage = Join-Path $BackupDirectory ([Guid]::NewGuid().ToString('N') + '.lnk')
            try {
                [IO.File]::Copy($path, $backupStage)
                Move-CodexStartupFile $backupStage $backup
            } finally {
                if ([IO.File]::Exists($backupStage)) { [IO.File]::Delete($backupStage) }
            }
        }
        Move-CodexStartupFile $staged $path
    } finally {
        if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) }
    }
    Remove-LegacyCodexShortcuts $shell $Desktop
}

function Restore-CodexStartupShortcut([string]$Desktop, [string]$BackupDirectory) {
    $path = Join-Path $Desktop 'ChatGPT.lnk'
    $backup = Join-Path $BackupDirectory 'ChatGPT.lnk'
    if ([IO.File]::Exists($path)) {
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
        if (-not (Test-CodexManagedShortcut $shortcut)) { return }
    } elseif ([IO.File]::Exists((Join-Path $Desktop 'ChatGPT.url'))) {
        if ([IO.File]::Exists($backup)) {
            Write-Warning 'The ChatGPT Internet shortcut was kept. Rename it before restoring the saved desktop shortcut.'
        }
        return
    }
    if ([IO.File]::Exists($backup)) {
        $staged = Join-Path $Desktop ('.codex-restore-' + [Guid]::NewGuid().ToString('N') + '.lnk')
        try {
            [IO.File]::Copy($backup, $staged)
            Move-CodexStartupFile $staged $path
            [IO.File]::Delete($backup)
        } finally {
            if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) }
        }
    } elseif ([IO.File]::Exists($path)) {
        [IO.File]::Delete($path)
    }
}

if ($MyInvocation.InvocationName -eq '.') { return }

if ($PSVersionTable.PSEdition -ne 'Desktop') {
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $forward = if ($Restore) { @('-Restore') } else { @() }
    $modulePath = $env:PSModulePath
    try {
        $env:PSModulePath = $null
        & $powershell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath @forward
    } finally {
        $env:PSModulePath = $modulePath
    }
    exit $LASTEXITCODE
}

$desktop = [Environment]::GetFolderPath('Desktop')
$backupDirectory = Join-Path $env:LOCALAPPDATA 'CodexStartupWindows\desktop-shortcut'
$mutex = [Threading.Mutex]::new($false, 'Local\CodexStartupWindowsLauncher')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(10000) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'ChatGPT is starting. Wait a moment and run this command again.' }
    if ($Restore) {
        Restore-CodexStartupShortcut $desktop $backupDirectory
        Write-Output 'ChatGPT desktop shortcut restore finished.'
        return
    }
    $package = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
    if (-not $package -or $package.SignatureKind -ne 'Store') {
        throw 'Install the official ChatGPT desktop app from the Microsoft Store first.'
    }
    Assert-CodexStartupInstallFiles $PSScriptRoot
    Build-CodexStartupLauncher $PSScriptRoot | Out-Null
    Install-CodexStartupShortcut $PSScriptRoot $desktop $package $backupDirectory
    Write-Output 'Installed. To see the startup animation, fully quit ChatGPT and use the ChatGPT desktop shortcut.'
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
