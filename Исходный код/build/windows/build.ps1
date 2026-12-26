param([switch]$ExecutableOnly, [switch]$Arm64Only)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Push-Location $root
try {
    $destination = if ($Arm64Only) { 'dist/portable' } else { 'dist' }
    $executable = if ($Arm64Only) { 'Parallel-Arm64.exe' } else { 'Parallel.exe' }
    New-Item -ItemType Directory -Force $destination | Out-Null
    $env:CGO_ENABLED = '0'
    $env:GOOS = 'windows'
    $env:GOARCH = if ($Arm64Only) { 'arm64' } else { 'amd64' }
    # Record provenance separately so checkout paths/state cannot change EXE bytes.
    $linkerFlags = '-s -w -H=windowsgui'
    if ($env:PARALLEL_YANDEX_CLIENT_ID) {
        if ($env:PARALLEL_YANDEX_CLIENT_ID -notmatch '^[a-zA-Z0-9_-]{10,128}$') { throw 'Invalid public Yandex OAuth Client ID' }
        $linkerFlags += " -X main.yandexClientID=$env:PARALLEL_YANDEX_CLIENT_ID"
    }
    go build -mod=vendor -buildvcs=false -trimpath -tags 'desktop,production,wv2runtime.error' -ldflags $linkerFlags -o "$destination/$executable" .
    if ($LASTEXITCODE -ne 0) { throw 'Go build failed' }
    $bootstrap = Join-Path $root 'vendor\github.com\wailsapp\wails\v2\internal\webview2runtime\MicrosoftEdgeWebview2Setup.exe'
    $signature = Get-AuthenticodeSignature -LiteralPath $bootstrap
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
        throw "Microsoft bootstrapper signature is not valid: $($signature.Status)"
    }
    Copy-Item -LiteralPath $bootstrap -Destination "$destination/MicrosoftEdgeWebview2Setup.exe"
    if ($ExecutableOnly -or $Arm64Only) { return }
    # WiX is developer-only. The installed application needs no .NET or WiX.
    dotnet tool restore
    if ($LASTEXITCODE -ne 0) { throw 'WiX tool restore failed' }
    dotnet tool run wix extension add WixToolset.UI.wixext/5.0.2
    if ($LASTEXITCODE -ne 0) { throw 'WiX UI extension restore failed' }
    $wixOutput = dotnet tool run wix build -arch x64 -culture ru-ru -ext WixToolset.UI.wixext -d "SourceDir=$root" -d "DistDir=$root\dist" -o dist/Parallel-5.4.52-x64.msi build/windows/installer.wxs 2>&1
    $wixExit = $LASTEXITCODE
    $wixOutput | ForEach-Object { Write-Output $_ }
    if ($wixExit -ne 0) { throw "MSI build failed: $(($wixOutput | Select-Object -Last 12) -join ' ')" }
    Write-Host 'MSI: dist/Parallel-5.4.52-x64.msi'
} finally { Pop-Location }
