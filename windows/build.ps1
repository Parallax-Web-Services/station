#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$OutputDirectory = '',
    [string]$BrowserDirectory,
    [switch]$ChromiumPreview,
    [string]$ChromiumArchive,
    [switch]$SmokeTest,
    [switch]$Restart,
    [switch]$Run
)
$ErrorActionPreference = 'Stop'
if (-not $OutputDirectory) { $OutputDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\artifacts\app')) }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
if (($BrowserDirectory -and $ChromiumPreview) -or ($ChromiumArchive -and !$ChromiumPreview)) {
    throw 'Specify either -BrowserDirectory or -ChromiumPreview with an optional -ChromiumArchive.'
}
if (($BrowserDirectory -or $ChromiumPreview) -and (Test-Path -LiteralPath (Join-Path $OutputDirectory 'Browser'))) {
    throw 'Choose a fresh output directory for the browser package.'
}
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$project = Join-Path $PSScriptRoot 'Parallax.Station.Windows.csproj'
$dotnet = Join-Path $env:ProgramFiles 'dotnet\dotnet.exe'
if (-not (Test-Path -LiteralPath $dotnet)) { throw 'The .NET 8 Windows desktop SDK is required.' }
$exe = Join-Path $OutputDirectory 'Parallax.Station.exe'
if ($Restart) {
    $session = (Get-Process -Id $PID).SessionId
    foreach ($station in @(Get-Process -Name 'Parallax.Station' -ErrorAction SilentlyContinue)) {
        if ($station.SessionId -eq $session -and $station.Path -ieq $exe) {
            if (-not $station.CloseMainWindow() -or -not $station.WaitForExit(15000)) {
                throw 'Station did not close cleanly. Close its window before rebuilding.'
            }
        }
    }
}
& $dotnet publish $project -c Release "-p:StationChromiumPreview=$($ChromiumPreview.IsPresent)" --self-contained false -o $OutputDirectory --configfile (Join-Path $PSScriptRoot 'NuGet.Config')
if ($LASTEXITCODE -ne 0) { throw 'Native Station build failed.' }
$exe = Join-Path $OutputDirectory 'Parallax.Station.exe'
if ($BrowserDirectory) {
    & (Join-Path $PSScriptRoot 'package-browser.ps1') -OutputDirectory $OutputDirectory -BrowserDirectory $BrowserDirectory
} elseif ($ChromiumPreview) {
    & (Join-Path $PSScriptRoot 'package-browser.ps1') -OutputDirectory $OutputDirectory -ChromiumPreview -ChromiumArchive $ChromiumArchive
}
if ($SmokeTest) {
    $evidence = Join-Path (Split-Path -Parent $OutputDirectory) 'evidence'
    $process = Start-Process -FilePath $exe -ArgumentList @('--smoke-test', ('"' + $evidence + '"')) -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Native Station smoke check failed; inspect $evidence." }
    $restartCheck = Start-Process -FilePath $exe -ArgumentList @('--verify-context', ('"' + $evidence + '"')) -PassThru -Wait
    if ($restartCheck.ExitCode -ne 0) { throw "Station context did not survive process restart; inspect $evidence." }
    Write-Output "Native Windows checks passed. Evidence: $evidence"
}
if ($Run) { Start-Process -FilePath $exe | Out-Null }
Write-Output "Native Station executable: $exe"
