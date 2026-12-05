#Requires -Version 5.1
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

function Install-CodexStartupShortcuts([string]$Root, [string]$Desktop) {
    $shell = New-Object -ComObject WScript.Shell
    $launcher = Join-Path $Root 'CodexStartup.exe'
    $icon = Join-Path $Root 'assets\windows-codex.ico'
    $shortcuts = [ordered]@{
        'Codex Animation'      = ''
        'Codex Image Settings' = '--settings'
    }
    $marker = 'Codex Startup Animation for Windows'

    foreach ($name in $shortcuts.Keys) {
        $path = Join-Path $Desktop ($name + '.lnk')
        if (-not [IO.File]::Exists($path)) { continue }
        $shortcut = $shell.CreateShortcut($path)
        $sameLauncher = $shortcut.TargetPath -eq $launcher -and $shortcut.Arguments -eq $shortcuts[$name]
        if (-not $sameLauncher -and $shortcut.Description -ne $marker) {
            throw "A different app already uses this desktop shortcut: $path"
        }
    }

    foreach ($name in $shortcuts.Keys) {
        $path = Join-Path $Desktop ($name + '.lnk')
        $staged = Join-Path $Desktop ('.codex-startup-' + [Guid]::NewGuid().ToString('N') + '.lnk')
        try {
            $shortcut = $shell.CreateShortcut($staged)
            $shortcut.TargetPath = $launcher
            $shortcut.Arguments = $shortcuts[$name]
            $shortcut.WorkingDirectory = $Root
            $shortcut.Description = $marker
            if ([IO.File]::Exists($icon)) { $shortcut.IconLocation = $icon + ',0' }
            $shortcut.Save()
            Move-CodexStartupFile $staged $path
        } finally {
            if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) }
        }
    }
}

if ($MyInvocation.InvocationName -eq '.') { return }

if ($PSVersionTable.PSEdition -ne 'Desktop') {
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    & $powershell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath
    exit $LASTEXITCODE
}

$package = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
if (-not $package -or $package.SignatureKind -ne 'Store') {
    throw 'Install the official ChatGPT desktop app from the Microsoft Store first.'
}
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'windows\launch.ps1') -PathType Leaf)) {
    throw 'windows\launch.ps1 is missing. Run the installer from the extracted project folder.'
}

Build-CodexStartupLauncher $PSScriptRoot | Out-Null
Install-CodexStartupShortcuts $PSScriptRoot ([Environment]::GetFolderPath('Desktop'))
Write-Output 'Installed Codex Animation and Codex Image Settings on the Desktop.'
