param([string]$ProfileDirectory='', [switch]$NoDialog, [switch]$OpenSettings)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
if($ProfileDirectory){$ProfileDirectory=[IO.Path]::GetFullPath($ProfileDirectory)}
$logDirectory=Join-Path $env:LOCALAPPDATA 'CodexStartupWindows'
$mutexName='Local\CodexStartupWindowsLauncher'
$profileArguments=''
$profilePattern=''
if($ProfileDirectory){
    if($ProfileDirectory.Length -gt [IO.Path]::GetPathRoot($ProfileDirectory).Length){
        $ProfileDirectory=$ProfileDirectory.TrimEnd('\','/')
    }
    # Quoted Windows arguments double trailing backslashes before the closing quote.
    $quotedProfile=[regex]::Replace($ProfileDirectory, '\\+$', '$&$&')
    $plainPattern=[regex]::Escape($ProfileDirectory)
    $quotedPattern=[regex]::Escape($quotedProfile)
    $profilePattern='(?:^|\s)(?:"--user-data-dir='+$quotedPattern+'"|--user-data-dir(?:=|\s+)(?:"'+$quotedPattern+'"|'+$plainPattern+'))(?=\s|$)'
    $profileArguments=' --user-data-dir="'+$quotedProfile+'" --no-first-run'
    $logDirectory=Join-Path $ProfileDirectory '.codex-startup'
    $sha=[Security.Cryptography.SHA256]::Create()
    try{
        $mutexSuffix=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($ProfileDirectory.ToUpperInvariant()))).Replace('-','')
    }finally{$sha.Dispose()}
    $mutexName+='.'+$mutexSuffix
}
New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
$logFile=Join-Path $logDirectory 'launcher.log'
$lock=[Threading.Mutex]::new($false,$mutexName)
$locked=$false
function Write-Log([string]$text){Add-Content -LiteralPath $logFile -Value ((Get-Date -Format s)+' '+$text) -Encoding UTF8}

function Get-ExistingCodex([string]$Executable,[string]$UserSid,[string]$ProfilePattern){
    $serverExe=Join-Path (Split-Path $Executable -Parent) 'resources\codex.exe'
    $wait=[Diagnostics.Stopwatch]::StartNew()
    $logged=$false
    while($true){
        $processes=@(Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe' OR Name='codex.exe'")
        $main=$processes | Where-Object {
            $_.ExecutablePath -eq $Executable -and $_.CommandLine -notmatch '--type=' -and
            $(if($ProfilePattern){$_.CommandLine -match $ProfilePattern}else{$_.CommandLine -notmatch '(?:^|\s)"?--user-data-dir(?:=|\s)'})
        } | Where-Object {
            try{(Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid -ErrorAction Stop).Sid -eq $UserSid}catch{$false}
        } | Select-Object -First 1
        if(-not $main -or $ProfilePattern){return $main}

        # During shutdown Electron can accept an activation after removing its
        # local host. Only reuse the default instance while its local backend lives.
        $childIds=@($processes | Where-Object ParentProcessId -eq $main.ProcessId | ForEach-Object ProcessId)
        $server=$processes | Where-Object {
            $_.ExecutablePath -eq $serverExe -and $_.CommandLine -match '\sapp-server(?:\s|$)' -and
            ($_.ParentProcessId -eq $main.ProcessId -or $_.ParentProcessId -in $childIds)
        } | Select-Object -First 1
        $window=Get-Process -Id $main.ProcessId -ErrorAction SilentlyContinue
        if($server -and $window -and $window.Responding -and ($window.MainWindowHandle -ne [IntPtr]::Zero -or $wait.Elapsed.TotalSeconds -ge 6)){
            return $main
        }
        if(-not $logged){
            Write-Log ('Waiting for the official instance to become ready or finish closing; pid='+$main.ProcessId)
            $logged=$true
        }
        if($wait.Elapsed.TotalSeconds -ge 12){
            throw 'Codex 正在启动、退出或本地服务尚未就绪。请关闭旧窗口或从托盘退出，再打开桌面 ChatGPT。'
        }
        Start-Sleep -Milliseconds 350
    }
}

function Test-NodeExe([string]$path){
    if(-not $path -or -not(Test-Path -LiteralPath $path -PathType Leaf)){return $false}
    $probe=$null
    try{
        # The injector needs these APIs even if an older Node already answers -v.
        $capabilities='process.exit(Number(typeof(WebSocket)!==''function''||typeof(fetch)!==''function''||typeof(AbortSignal)!==''function''||typeof(AbortSignal.timeout)!==''function''))'
        $probe=Start-Process -FilePath $path -ArgumentList @('-e',$capabilities) -WindowStyle Hidden -PassThru -ErrorAction Stop
        if(-not $probe.WaitForExit(4000)){
            try{$probe.Kill()}catch{}
            return $false
        }
        return ($probe.ExitCode -eq 0)
    }catch{return $false}
    finally{if($probe){$probe.Dispose()}}
}

function Find-CodexStartupNode([string]$AppPath){
    $candidates=@(Join-Path $AppPath 'resources\cua_node\bin\node.exe')
    $runtimeRoot=Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\runtimes\cua_node'
    if(Test-Path -LiteralPath $runtimeRoot){
        $candidates+=@(Get-ChildItem -LiteralPath $runtimeRoot -Recurse -Filter 'node.exe' -File -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending | ForEach-Object {$_.FullName})
    }
    $candidates+=@(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue | ForEach-Object {$_.Source})
    foreach($candidate in ($candidates | Select-Object -Unique)){
        if(Test-NodeExe $candidate){Write-Log ('Using node: '+$candidate);return $candidate}
    }
    throw '找不到启动动画需要的 Node.js 运行时。请先打开官方 ChatGPT，或将支持原生 WebSocket 的 Node.js 加入 PATH。'
}

function Start-OfficialCodex([string]$PackageFamilyName,[string]$Arguments){
    Add-Type -Path (Join-Path $PSScriptRoot 'Activation.cs')
    return [PackageStartup]::Launch($PackageFamilyName+'!App',$Arguments.TrimStart())
}

function Find-ColdStartNode([string]$AppPath,[string]$PackageFamilyName,[string]$ProfileArguments,[switch]$OpenSettings){
    try{return Find-CodexStartupNode $AppPath}
    catch{
        if($OpenSettings){throw}
        Write-Log ('Opening official ChatGPT without animation: '+$_.Exception.Message)
        $officialPid=Start-OfficialCodex $PackageFamilyName $ProfileArguments
        Write-Log ('Official window activated without animation; pid='+$officialPid)
        return $null
    }
}

try{
    try{$locked=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$locked=$true}
    if(-not $locked){exit 0}
    $package=Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1
    if(-not $package){throw '没有找到当前用户安装的官方 Codex。请先安装并打开官方应用。'}
    if($package.Publisher -ne 'CN=50BDFD77-8903-4850-9FFE-6E8522F64D5B'){throw '应用包发布者与已验证的官方 Codex 不一致。'}
    $appPath=Join-Path $package.InstallLocation 'app'
    $executable=Join-Path $appPath 'ChatGPT.exe'
    if(-not(Test-Path -LiteralPath $executable)){throw ('官方应用缺少运行文件：'+$executable)}
    $exeSignature=Get-AuthenticodeSignature -LiteralPath $executable
    if($exeSignature.Status -ne 'Valid'){throw ('运行文件签名验证失败：'+$executable)}
    if($exeSignature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne 'OpenAI OpCo, LLC'){throw '应用签名不是预期的 OpenAI 发布者。'}
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $existing=Get-ExistingCodex -Executable $executable -UserSid $sid -ProfilePattern $profilePattern
    if($existing){
        if($OpenSettings){
            $sessionPath=Join-Path $logDirectory 'session.json'
            $session=$null
            try{$session=Get-Content -LiteralPath $sessionPath -Raw -ErrorAction Stop | ConvertFrom-Json}catch{}
            if(-not $session -or $session.pid -ne $existing.ProcessId -or $session.packageFullName -ne $package.PackageFullName -or $session.port -lt 1 -or $session.port -gt 65535){throw 'Codex 正在运行，但本次未从动画入口启动。请保存工作，在菜单或托盘中彻底退出 Codex，再打开「Codex Startup Windows 设置」。'}
            $node=Find-CodexStartupNode $appPath
            $result=& $node (Join-Path $root 'extension\windows.mjs') --port $session.port --pid $existing.ProcessId --exe $executable --sid $sid --package $package.PackageFullName --settings 2>&1
            $settingsExit=$LASTEXITCODE
            foreach($line in $result){Write-Log ([string]$line)}
            if($settingsExit -ne 0){throw ('设置打开失败：'+($result -join [Environment]::NewLine))}
            Start-OfficialCodex $package.PackageFamilyName $profileArguments | Out-Null
            exit 0
        }
        $activatedPid=Start-OfficialCodex $package.PackageFamilyName $profileArguments
        Write-Log ('Existing official window activated; pid='+$existing.ProcessId)
        exit 0
    }
    $node=Find-ColdStartNode $appPath $package.PackageFamilyName $profileArguments -OpenSettings:$OpenSettings
    if(-not $node){exit 0}
    $portListener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    $portListener.Start();$port=$portListener.LocalEndpoint.Port;$portListener.Stop()
    $arguments='--remote-debugging-address=127.0.0.1 --remote-debugging-port='+$port+$profileArguments
    $officialPid=Start-OfficialCodex $package.PackageFamilyName $arguments
    @{pid=$officialPid;port=$port;packageFullName=$package.PackageFullName} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $logDirectory 'session.json') -Encoding UTF8
    Write-Log ('Launching official app with MSIX identity; pid='+$officialPid+'; port='+$port+'; package='+$package.Version)
    $nodeArgs=@((Join-Path $root 'extension\windows.mjs'),'--port',[string]$port,'--pid',[string]$officialPid,'--exe',$executable,'--sid',$sid,'--package',$package.PackageFullName)
    if($OpenSettings){$nodeArgs+='--settings'}
    $result=& $node @nodeArgs 2>&1
    $exitCode=$LASTEXITCODE
    foreach($line in $result){Write-Log ([string]$line)}
    if($exitCode -ne 0){throw ('动画接入失败。'+[Environment]::NewLine+($result -join [Environment]::NewLine))}
}catch{
    Write-Log ('ERROR: '+$_.Exception.Message)
    if(-not $NoDialog){
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.MessageBox]::Show(($_.Exception.Message+[Environment]::NewLine+[Environment]::NewLine+'官方安装包未修改。请完全退出后从官方图标重新打开。'+[Environment]::NewLine+'日志：'+$logFile),'Codex 启动动画',[Windows.Forms.MessageBoxButtons]::OK,[Windows.Forms.MessageBoxIcon]::Warning) | Out-Null
    }
    exit 1
}finally{if($locked){$lock.ReleaseMutex()};$lock.Dispose()}
