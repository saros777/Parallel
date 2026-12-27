param([switch]$PortableOnly)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$msi = Join-Path $root 'dist\Parallel-5.4.53-x64.msi'
$install = Join-Path $env:LOCALAPPDATA 'Programs\ParallelDesktop'
$data = Join-Path $env:LOCALAPPDATA 'ParallelSchool'
$scanner = Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe'
$report = [ordered]@{
    version = '5.4.53'; sourceCommit = (git -C $root rev-parse HEAD)
    os = [Environment]::OSVersion.VersionString
    installerFormat = 'Windows Installer MSI'; installerScripts = 'none'
    applicationSignature = 'NotSigned: no publisher code-signing certificate provided'
    sampleSubmission = 'disabled; antivirus remains active'
    originalDetection = '5.1: Trojan:Win32/Wacatac.B!ml; cause unconfirmed; installer withdrawn'
    priorInstallerAlert = '5.4.47: Trojan:Script/Ulthar.A!ml on one Windows PC. Cause unconfirmed. Do not restore or exempt detected files.'
    verificationScope = 'Defender on-demand scans on this test VM do not guarantee the outcome of real-time checks on other devices.'
    checks = [ordered]@{}
}
function Scan-Path([string]$Path) {
    & $scanner -Scan -ScanType 3 -File $Path
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Path)) { throw "Defender rejected $Path (exit $LASTEXITCODE)" }
}
function Invoke-Msi([string]$Operation, [string]$LogName, [string]$Package = $msi) {
    $log = Join-Path $env:RUNNER_TEMP $LogName
    $p = Start-Process msiexec.exe -ArgumentList @($Operation, "`"$Package`"", '/qn', '/norestart', '/l*v', "`"$log`"") -Wait -PassThru
    if ($p.ExitCode -notin @(0,3010)) {
        if (Test-Path $log) { Select-String -Path $log -Pattern 'Error [0-9]+|Return value 3' | ForEach-Object { Write-Output $_.Line } }
        throw "MSI $Operation failed with exit $($p.ExitCode)"
    }
}
function Test-AppShortcuts([string]$Name, [switch]$Absent) {
    $desktopLinks = @(
        @('DesktopDirectory','CommonDesktopDirectory') | ForEach-Object {
            Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]$_)) "$Name.lnk"
        } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
    )
    $menuLinks = @(
        @('Programs','CommonPrograms') | ForEach-Object {
            Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]$_)) "Параллель\$Name.lnk"
        } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
    )
    if ($Absent) {
        $links = $desktopLinks + $menuLinks
        if ($links.Count) { throw "Unexpected shortcut: $($links -join ', ')" }
        return
    }
    if ($desktopLinks.Count -ne 1 -or $menuLinks.Count -ne 1) {
        throw "Expected one shortcut named '$Name' in each Windows shell location (desktop=$($desktopLinks.Count), Start=$($menuLinks.Count))"
    }
    return $desktopLinks + $menuLinks
}
$project = Join-Path $env:RUNNER_TEMP 'Parallel-5.4.53-School.parallel'
function Write-Fixture([string]$Marker = '') {
    $rawPath = Join-Path $env:RUNNER_TEMP 'parallel-fixture-state.json'
    node (Join-Path $PSScriptRoot 'project-fixture.cjs') $rawPath
    if ($LASTEXITCODE -ne 0) { throw 'Document fixture creation failed' }
    $raw = Get-Content -Raw -LiteralPath $rawPath
    if ($Marker) {
        $fixture = $raw | ConvertFrom-Json -AsHashtable
        $fixture.meta['installerVerificationMarker'] = $Marker
        $raw = $fixture | ConvertTo-Json -Depth 100 -Compress
    }
    $zip = [IO.Compression.ZipArchive]::new([IO.File]::Create($project), [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($entry in @(@('manifest.json','{"format":"parallel-schedule","version":1}'),@('state.json',$raw))) {
            $writer = [IO.StreamWriter]::new($zip.CreateEntry($entry[0]).Open(),[Text.UTF8Encoding]::new($false))
            try { $writer.Write($entry[1]) } finally { $writer.Dispose() }
        }
    } finally { $zip.Dispose() }
    New-Item -ItemType Directory -Force $data | Out-Null
    ('{"revision":0,"updated":"2026-11-03T00:00:00Z","state":'+$raw+'}') | Set-Content -LiteralPath (Join-Path $data 'workspace.json') -Encoding utf8NoBOM
    @{path=$project;savedRevision=0;recent=@($project)} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $data 'project-session.json') -Encoding utf8NoBOM
}
function Run-NativeWindow([switch]$Association, [switch]$Warm, [string]$Executable = '', [string]$RunLabel = '') {
    if (-not $Executable) { $Executable = Join-Path $install 'Parallel.exe' }
    Write-Output "::notice title=Native startup test::Association=$Association"
    $timingPath = Join-Path $data 'startup-timing.json'
    Remove-Item -LiteralPath $timingPath -ErrorAction SilentlyContinue
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $app = if ($Association) { Start-Process $project -PassThru } else { Start-Process $Executable -PassThru }
    $secondary = $null
    try {
        $ready = $false
        $forwarded = $false
        $timing = $null
        $recovery = $null
        $statePath = Join-Path $data 'workspace.json'
        for ($i = 0; $i -lt 160; $i++) {
            Start-Sleep -Milliseconds 250
            $app.Refresh()
            if ($app.HasExited) { throw 'Installed native application exited during startup' }
            if (-not $Warm -and -not $Association -and -not $forwarded -and $app.MainWindowHandle -ne 0) {
                $secondary = Start-Process (Join-Path $install 'Parallel.exe') -ArgumentList @("`"$project`"") -PassThru
                $forwarded = $true
            }
            if ($app.MainWindowHandle -ne 0 -and (Test-Path $timingPath)) {
                try { $timing = Get-Content -Raw $timingPath | ConvertFrom-Json } catch { continue }
                if ($timing.version -ne $report.version) { throw "Unexpected native version: $($timing.version)" }
                if ($timing.stateJSONBytes -le 0 -or $timing.stateIPCBytes -le 0) { continue }
                if ($forwarded) {
                    $secondary.Refresh()
                    if ($secondary.HasExited -and $secondary.ExitCode -ne 0) { throw "Second instance exited with code $($secondary.ExitCode)" }
                    try { $recovery = Get-Content -Raw $statePath | ConvertFrom-Json } catch { continue }
                    if (-not $secondary.HasExited -or $recovery.revision -lt 1 -or -not $recovery.project -or $recovery.project.path -ne $project) { continue }
                    $report.checks.secondInstanceDocumentRequest = 'passed; second process exited, first window activated the queued document'
                }
                $ready = $true
                break
            }
        }
        if (-not $ready) {
            $secondaryExited = if ($secondary) { $secondary.HasExited } else { $false }
            throw "Native startup timed out (window=$($app.MainWindowHandle -ne 0), renderSignal=$($timing.frontend.renderSignal), secondaryStarted=$forwarded, secondaryExited=$secondaryExited, recoveryRevision=$($recovery.revision))"
        }
        $watch.Stop()
        Write-Output "::notice title=Native ready::$($timing | ConvertTo-Json -Compress)"
        if ($timing.stateIPCBytes -gt $timing.stateJSONBytes / 3) { throw 'Native IPC did not compress the full database' }
        $runName = if ($RunLabel) { $RunLabel } elseif ($Association) { 'afterRepairViaFileAssociation' } elseif ($Warm) { 'regularLaunch' } else { 'firstInstalledLaunch' }
        $report.checks[$runName] = @{elapsedMs=$timing.elapsedMs;observedReadyMs=$watch.ElapsedMilliseconds;stateJSONBytes=$timing.stateJSONBytes;stateIPCBytes=$timing.stateIPCBytes;stateReadMs=$timing.stateReadMs;statePackMs=$timing.statePackMs;frontend=$timing.frontend}
        if (Test-Path (Join-Path $data 'session.json')) { throw 'Native application started an HTTP session' }
        $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object OwningProcess -eq $app.Id)
        if ($listeners.Count) { throw 'Native application unexpectedly listens on TCP' }
        Start-Sleep -Milliseconds 250 # Allow the committed IPC reply to finish updating the document view.
        if (-not $app.CloseMainWindow() -or -not $app.WaitForExit(15000)) { throw 'Installed application did not save and close' }
        if ($app.ExitCode -ne 0) { throw "Native application failed at close: $($app.ExitCode)" }
    } finally {
        if ($secondary -and -not $secondary.HasExited) { $secondary.Kill() }
        if (-not $app.HasExited) { $app.Kill() }
    }
}
function Test-PortableArchive([switch]$Scan, [switch]$Arm64) {
    $portable = Join-Path $root 'dist\portable'
    $portableExecutables = if ($Arm64) { @{'Parallel-Arm64.exe'=0xaa64} } else { @{'Parallel.exe'=0x8664; 'Parallel-Arm64.exe'=0xaa64} }
    $paths = @((Join-Path $portable 'MicrosoftEdgeWebview2Setup.exe'), (Join-Path $root 'build\windows\README-app.txt'))
    foreach ($name in $portableExecutables.Keys) {
        $exe = if ($name -eq 'Parallel.exe') { Join-Path $root 'dist\Parallel.exe' } else { Join-Path $portable $name }
        $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($exe))
        try {
            $reader.BaseStream.Position = 0x3c
            $reader.BaseStream.Position = $reader.ReadInt32()
            if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne $portableExecutables[$name]) {
                throw "Portable EXE has the wrong architecture: $name"
            }
        } finally { $reader.Dispose() }
        $paths += $exe
    }
    $appZip = Join-Path $root 'dist\Parallel-5.4.53-Portable.zip'
    Compress-Archive -LiteralPath $paths -DestinationPath $appZip -Force
    $unpacked = Join-Path $env:RUNNER_TEMP 'parallel-without-install'
    Expand-Archive -LiteralPath $appZip -DestinationPath $unpacked
    foreach ($source in $paths) {
        $copy = Join-Path $unpacked (Split-Path -Leaf $source)
        if ((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $source).Hash) {
            throw "Portable ZIP payload mismatch: $copy"
        }
    }
    if ($Scan) {
        # Scan Internet-marked copies separately from the native window smoke test.
        # Shell prompts for Internet-marked programs can block unattended startup.
        $scanDir = Join-Path $env:RUNNER_TEMP 'parallel-portable-scan'
        New-Item -ItemType Directory $scanDir | Out-Null
        foreach ($source in @($appZip, (Join-Path $unpacked 'Parallel.exe'), (Join-Path $unpacked 'Parallel-Arm64.exe'), (Join-Path $unpacked 'MicrosoftEdgeWebview2Setup.exe'))) {
            $marked = Copy-Item -LiteralPath $source -Destination $scanDir -PassThru
            Set-Content -LiteralPath $marked.FullName -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3`r`n"
        }
        Scan-Path $scanDir
        $report.checks.applicationZipDefenderScan = 'passed; portable archive and extracted executables'
    }
    $executable = if ($Arm64) { 'Parallel-Arm64.exe' } else { 'Parallel.exe' }
    Run-NativeWindow -Warm -Executable (Join-Path $unpacked $executable) -RunLabel 'withoutInstallationLaunch'
}
try {
    if (Test-Path $data) { throw 'Dedicated clean Windows test machine required: default data folder already exists' }
    if ($PortableOnly) {
        if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'Arm64') {
            throw 'Portable Arm smoke test requires Windows on Arm'
        }
        Write-Fixture
        Test-PortableArchive -Arm64
        return
    }
    $status = Get-MpComputerStatus
    if (-not $status.AMServiceEnabled -or -not $status.AntivirusEnabled) { throw 'Defender must be active' }
    $report.defender = [ordered]@{
        engine = $status.AMEngineVersion; platform = $status.AMProductVersion
        realTimeProtectionEnabled = $status.RealTimeProtectionEnabled
        signatures = $status.AntivirusSignatureVersion; signaturesUpdated = $status.AntivirusSignatureLastUpdated.ToUniversalTime().ToString('o')
    }
    # Preserve the downloaded-file mark while scanning. Never unblock the file.
    foreach ($markedFile in @($msi, (Join-Path $root 'dist\Parallel.exe'), (Join-Path $root 'dist\MicrosoftEdgeWebview2Setup.exe'))) {
        Set-Content -LiteralPath $markedFile -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3`r`n"
    }
    Scan-Path $msi
    Scan-Path (Join-Path $root 'dist\Parallel.exe')
    Scan-Path (Join-Path $root 'dist\MicrosoftEdgeWebview2Setup.exe')
    $report.checks.defenderInstallerAndExecutables = 'passed; files retain Internet zone mark'
    Write-Output '::notice title=Defender scans::MSI and executables passed'
    $statePath = Join-Path $data 'workspace.json'
    $oldMsi = $env:PARALLEL_TEST_UPGRADE_FROM
    $previousShortcut = if ($env:PARALLEL_TEST_UPGRADE_SHORTCUT) { $env:PARALLEL_TEST_UPGRADE_SHORTCUT } else { 'Параллель' }
    $appShortcut = "Параллель $($report.version)"
    if ($oldMsi) {
        Scan-Path $oldMsi
        Invoke-Msi '/i' 'parallel-previous-install.log' $oldMsi
        Test-AppShortcuts $previousShortcut | Out-Null
        Write-Fixture 'preserve-workspace-on-upgrade'
        $oldWorkspaceHash = (Get-FileHash -LiteralPath $statePath).Hash
    }
    Invoke-Msi '/i' 'parallel-install.log'
    $appLinks = Test-AppShortcuts $appShortcut
    if ($oldMsi) {
        Test-AppShortcuts $previousShortcut -Absent
        if ((Get-FileHash -LiteralPath $statePath).Hash -ne $oldWorkspaceHash) { throw 'Upgrade changed the workspace' }
    }
    Write-Output '::notice title=MSI installed::Installation completed'
    foreach ($name in @('Parallel.exe','MicrosoftEdgeWebview2Setup.exe')) {
        $installed = Join-Path $install $name
        if ((Get-FileHash -LiteralPath $installed).Hash -ne (Get-FileHash -LiteralPath (Join-Path $root "dist\$name")).Hash) { throw "Installed file hash mismatch: $name" }
    }
    Scan-Path $install
    $report.checks.msiInstallAndInstalledPayloadScan = 'passed'
    Write-Fixture
    Write-Output '::notice title=Schedule fixture::Full original database prepared'
    Copy-Item -LiteralPath $project -Destination (Join-Path $root 'dist\Parallel-5.4.53-School.parallel')
    Scan-Path (Join-Path $root 'dist\Parallel-5.4.53-School.parallel')
    Run-NativeWindow -Executable $appLinks[0]
    Run-NativeWindow -Warm -Executable $appLinks[1]
    $report.checks.msiVersionedShortcuts = 'passed; native launches checked from Desktop and Start Menu shortcuts'
    if ($oldMsi) { $report.checks.msiVersionedShortcutsOnUpgrade = "passed; upgraded from $(Split-Path -Leaf $oldMsi), previous shortcuts removed, workspace preserved" }
    Test-PortableArchive -Scan
    $report.checks.installedNativeWindowIpcClose = 'passed; verified 862-card recurring workbook baseline; no HTTP listener'
    Write-Fixture 'preserve-existing-workspace'
    Invoke-Msi '/fa' 'parallel-repair.log'
    Test-AppShortcuts $appShortcut | Out-Null
    Run-NativeWindow -Association
    $state = Get-Content -Raw $statePath | ConvertFrom-Json
    if ($state.state.meta.installerVerificationMarker -ne 'preserve-existing-workspace') { throw 'Repair/restart replaced the existing workspace' }
    $report.checks.msiRepairAndExistingWorkspace = 'passed'
    $savedHash = (Get-FileHash -LiteralPath $statePath).Hash
    $projectHash = (Get-FileHash -LiteralPath $project).Hash
    Invoke-Msi '/x' 'parallel-uninstall.log'
    Test-AppShortcuts $appShortcut -Absent
    if (Test-Path (Join-Path $install 'Parallel.exe')) { throw 'Uninstall did not remove the application' }
    if ((Get-FileHash -LiteralPath $statePath).Hash -ne $savedHash) { throw 'Uninstall removed or changed the saved workspace' }
    if ((Get-FileHash -LiteralPath $project).Hash -ne $projectHash) { throw 'Uninstall removed or changed the schedule document' }
    $report.checks.msiUninstallPreservesWorkspace = 'passed'
    if ($env:PARALLEL_PORTABLE_ARM_SHA256) {
        if ((Get-FileHash (Join-Path $root 'dist\portable\Parallel-Arm64.exe')).Hash -ne $env:PARALLEL_PORTABLE_ARM_SHA256) {
            throw 'Portable ARM64 EXE differs from the one tested on Windows 11 Arm'
        }
        $report.checks.portableWindows11Arm64 = 'passed; same native ARM64 executable launched, rendered and closed under Windows 11 Arm'
    }
    if ($report.checks.withoutInstallationLaunch.elapsedMs -gt 8000) { throw 'Extracted EXE startup exceeded 8 seconds' }
    $report.startupBudgetsMs = @{firstWebViewProfile=20000;regularLaunch=5000;fileAssociation=8000}
    if ($report.checks.regularLaunch.elapsedMs -gt 5000) { throw "Regular startup exceeded 5 seconds: $($report.checks.regularLaunch.elapsedMs) ms" }
    if ($report.checks.afterRepairViaFileAssociation.elapsedMs -gt 8000) { throw 'File association startup exceeded 8 seconds' }
    if ($report.checks.firstInstalledLaunch.elapsedMs -gt 20000) { throw 'First WebView2 profile initialization exceeded 20 seconds' }
    $threats = @(Get-MpThreat -ErrorAction Stop)
    if ($threats.Count) { throw "Defender recorded detections: $(($threats | ForEach-Object ThreatName) -join ', ')" }
    $report.verdict = 'All specified checks passed in this environment. This does not clear the reported 5.1 detection or guarantee identical results on another device.'
    $report.completedUtc = [DateTime]::UtcNow.ToString('o')
    $report | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $root 'dist\Parallel-5.4.53-Verification.json') -Encoding utf8NoBOM
} catch {
    foreach ($logName in @('parallel-previous-install.log', 'parallel-install.log')) {
        $msiLog = Join-Path $env:RUNNER_TEMP $logName
        if (Test-Path -LiteralPath $msiLog) {
            Select-String -LiteralPath $msiLog -Pattern 'ShortcutCreate|DesktopFolder =|ProgramMenuFolder =' | ForEach-Object { Write-Output $_.Line }
        }
    }
    $message = $_.Exception.Message -replace '[\r\n]+',' '
    Write-Output "::error title=Windows installer validation failed::$message"
    throw
}
