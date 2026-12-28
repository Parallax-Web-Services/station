#requires -Version 5.1
[CmdletBinding()]
param([string]$Executable = '', [switch]$RouterDebug)
$ErrorActionPreference = 'Stop'
if (-not $Executable) { $Executable = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\artifacts\app\Parallax.Station.exe')) }
$target = [IO.Path]::GetFullPath($Executable)
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Build Parallax Station before registering its launcher.' }
$programs = [Environment]::GetFolderPath('Programs')
$folder = Join-Path $programs 'Parallax'
[IO.Directory]::CreateDirectory($folder) | Out-Null
$name = if ($RouterDebug) { 'Parallax Router Debug' } else { 'Parallax Station' }
$arguments = if ($RouterDebug) { '--router-debug' } else { '' }
if ($RouterDebug -and -not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $target) 'Assets\Shell\router-debug.html') -PathType Leaf)) {
    throw 'Build a version of Station with Router Debug before registering its launcher.'
}
$path = Join-Path $folder ($name + '.lnk')
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($path)
$shortcut.TargetPath = $target
$shortcut.Arguments = $arguments
$shortcut.WorkingDirectory = Split-Path -Parent $target
$shortcut.IconLocation = $target + ',0'
$shortcut.Description = if ($RouterDebug) { 'Test local routing decisions without sending a message' } else { 'Parallax Station - business operations workspace' }
$shortcut.Save()
$check = $shell.CreateShortcut($path)
if ($check.TargetPath -ine $target -or $check.Arguments -cne $arguments -or -not (Test-Path -LiteralPath $path)) { throw 'The Station launcher could not be verified.' }
Write-Output ('Start menu launcher: ' + $path)
Write-Output ('Target: ' + $check.TargetPath + ' ' + $check.Arguments)
