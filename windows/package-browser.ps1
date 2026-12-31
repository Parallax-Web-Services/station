#requires -Version 5.1
[CmdletBinding(DefaultParameterSetName='Fork')]
param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory,ParameterSetName='Fork')][string]$BrowserDirectory,
    [Parameter(Mandatory,ParameterSetName='Preview')][switch]$ChromiumPreview,
    [Parameter(ParameterSetName='Preview')][string]$ChromiumArchive
)
$ErrorActionPreference = 'Stop'
$destination = Join-Path $OutputDirectory 'Browser'
if (Test-Path -LiteralPath $destination) {
    throw 'The output already has a Browser directory. Build into a new output to avoid mixing or replacing running browser versions.'
}
# Keep partial packages invisible to Station. Publish with one directory move.
$temp = Join-Path $OutputDirectory ('.browser-stage-' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $temp 'Browser'
[IO.Directory]::CreateDirectory($stage) | Out-Null
try {
    if ($ChromiumPreview) {
        $pin = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'chromium-preview.json') | ConvertFrom-Json
        if (!$ChromiumArchive) {
            $ChromiumArchive = Join-Path $temp 'chrome-win.zip'
            $uri = "https://storage.googleapis.com/chromium-browser-snapshots/Win_x64/$($pin.revision)/chrome-win.zip?generation=$($pin.generation)"
            $ProgressPreference = 'SilentlyContinue'
            Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $ChromiumArchive
        }
        if ((Get-FileHash -LiteralPath $ChromiumArchive -Algorithm SHA256).Hash -ne $pin.archiveSha256) {
            throw 'The Windows Chromium archive differs from the pinned preview. No browser was published.'
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead($ChromiumArchive)
        try {
            foreach ($entry in $zip.Entries) {
                if (!$entry.Name) { continue }
                if ($entry.FullName -notmatch '^chrome-win/([A-Za-z0-9_ .-]+/)*[A-Za-z0-9_ .-]+$' -or $entry.FullName.Contains('..')) {
                    throw "Unexpected Chromium archive entry: $($entry.FullName)"
                }
                # Keep the runtime. Do not ship test suites, installers or elevation services.
                if ($entry.Name -in 'interactive_ui_tests.exe','setup.exe','elevated_tracing_service.exe','elevation_service.exe') { continue }
                $path = Join-Path $stage $entry.FullName.Substring('chrome-win/'.Length)
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$path)
            }
        } finally { $zip.Dispose() }
    } else {
        $source = Get-Item -LiteralPath $BrowserDirectory
        if (!$source.PSIsContainer -or $source.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
            $temp.StartsWith(($source.FullName.TrimEnd('\') + '\'),[StringComparison]::OrdinalIgnoreCase)) {
            throw 'Choose the extracted Chrome-bin directory from a trusted Parallax browser build.'
        }
        function Copy-BrowserTree([string]$From, [string]$To) {
            foreach ($item in Get-ChildItem -LiteralPath $From -Force) {
                if ($item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Browser packages cannot contain links.' }
                if ($item.PSIsContainer) {
                    $folder = Join-Path $To $item.Name
                    [IO.Directory]::CreateDirectory($folder) | Out-Null
                    Copy-BrowserTree $item.FullName $folder
                } else {
                    if ($item.Extension -in '.pdb','.zip','.7z' -or $item.Name -in 'setup.exe','Local State','Cookies','Login Data') {
                        throw 'Use the clean Chromium archive, without installers, symbols or profile data.'
                    }
                    Copy-Item -LiteralPath $item.FullName -Destination $To
                }
            }
        }
        Copy-BrowserTree $source.FullName $stage
    }
    $exe = Get-Item -LiteralPath (Join-Path $stage 'chrome.exe')
    $info = $exe.VersionInfo
    if ($ChromiumPreview) {
        if ($info.ProductName -cne 'Chromium' -or $info.CompanyName -cne 'The Chromium Authors' -or
            $info.ProductVersion -ne $pin.version -or (Get-FileHash -LiteralPath $exe.FullName).Hash -ne $pin.executableSha256) {
            throw 'Unexpected Chromium preview executable.'
        }
        $runtime = $stage
    } else {
        if ($info.ProductName -cne 'Parallax' -or $info.CompanyName -cne 'Parallax Web Services' -or
            $info.ProductVersion -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Expected a Parallax Chromium Windows build.' }
        $runtime = Join-Path $stage $info.ProductVersion
    }
    foreach ($name in 'chrome.dll','chrome_elf.dll','icudtl.dat','resources.pak','chrome_100_percent.pak','locales\en-US.pak') {
        if (!(Test-Path -LiteralPath (Join-Path $runtime $name) -PathType Leaf)) { throw "Incomplete browser package. Missing $name" }
    }
    if ((Get-Item -LiteralPath (Join-Path $runtime 'chrome.dll')).VersionInfo.ProductVersion -ne $info.ProductVersion) {
        throw 'Executable and browser library versions do not match.'
    }
    # Match Chromium's chrome/installer/setup/configure_app_container_sandbox.cc.
    # These two capabilities need RX on the runtime even on secondary drives.
    # Never grant access to Station, the workspace profile or the worker package.
    $capabilities = @(
        'S-1-15-3-1024-3424233489-972189580-2057154623-747635277-1604371224-316187997-3786583170-1043257646',
        'S-1-15-3-1024-2302894289-466761758-1166120688-1039016420-2430351297-4240214049-4028510897-3317428798'
    )
    $grants = $capabilities | ForEach-Object { "*$($_):(OI)(CI)(RX)" }
    & "$env:SystemRoot\System32\icacls.exe" $stage /grant @grants | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not grant the browser sandbox access to its runtime. Use a local NTFS destination.' }
    foreach ($file in $exe.FullName,(Join-Path $runtime 'chrome.dll')) {
        $rules = (Get-Acl -LiteralPath $file).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
        foreach ($capability in $capabilities) {
            if (!($rules | Where-Object {
                $_.IdentityReference.Value -eq $capability -and $_.AccessControlType -eq 'Allow' -and
                $_.FileSystemRights.HasFlag([Security.AccessControl.FileSystemRights]::ReadAndExecute)
            })) { throw 'The browser files did not inherit sandbox permissions. Use a local NTFS destination.' }
        }
    }
    [IO.Directory]::Move($stage,$destination)
    Write-Output "Packaged $($info.ProductName) $($info.ProductVersion) in $destination"
} finally {
    # This directory was allocated exclusively for this invocation.
    if (Test-Path -LiteralPath $temp) { [IO.Directory]::Delete($temp,$true) }
}
