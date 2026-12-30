# Builds build\mcp-lazy.exe, tests it and, with -Install, puts it in ~\.local\bin.
# The compiler goes to ~\.cache\blood, pinned by version and checksum. Needs Visual C++ Build Tools and Clang 16 or newer.
param([switch]$Install)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$version = '0.0.28'
$sum = '096ab95093b94792736121437f43f5eed7a240d14030196c126db79dd1f6aa0b'
$toolchain = Join-Path $env:USERPROFILE ".cache\blood\toolchain-$version"
if (-not (Test-Path "$toolchain\bin\blood.exe")) {
    $fresh = "$toolchain.$PID"
    New-Item -ItemType Directory -Force $fresh | Out-Null
    try {
        curl.exe -fsSL -o "$fresh\blood.zip" "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-windows-x86_64.zip"
        if ($LASTEXITCODE) { throw 'Could not download Blood.' }
        if ((Get-FileHash "$fresh\blood.zip" -Algorithm SHA256).Hash -ne $sum) { throw 'The Blood archive does not match its checksum.' }
        Expand-Archive "$fresh\blood.zip" "$fresh\out"
        Move-Item (Get-ChildItem "$fresh\out" -Recurse -Filter blood.exe | Select-Object -First 1).Directory.Parent.FullName $toolchain
    } finally { Remove-Item -Recurse -Force $fresh }
}
$build = Join-Path $PSScriptRoot 'build'
$exe = Join-Path $build 'mcp-lazy.exe'
if (Test-Path $build) { Remove-Item -Recurse -Force $build }
# A Blood package is one folder: the shared files and the ones of this system meet in build\src.
New-Item -ItemType Directory "$build\src" | Out-Null
Copy-Item "$PSScriptRoot\src\*.blood", "$PSScriptRoot\windows\*.blood" "$build\src"
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'Visual C++ Build Tools not found.' }
# The Clang of Visual Studio matches its C++ library; a separate one can be too old for it.
$clang = @("$vs\VC\Tools\Llvm\x64\bin", "$env:ProgramFiles\LLVM\bin") | Where-Object { Test-Path "$_\clang.exe" } | Select-Object -First 1
if (-not $clang) { throw 'Clang not found.' }
$before = @{}
cmd /c "`"$vs\VC\Auxiliary\Build\vcvars64.bat`" >nul 2>nul && set" | ForEach-Object {
    if ($_ -match '^(INCLUDE|LIB|LIBPATH|PATH|VCINSTALLDIR|VCToolsInstallDir)=(.*)$') { $before[$Matches[1]] = [Environment]::GetEnvironmentVariable($Matches[1]); Set-Item "env:$($Matches[1])" $Matches[2] }
}
try {
    $env:PATH = "$toolchain\bin;$clang;$env:PATH"
    Push-Location "$build\src"
    try { blood build lazy.main -o $exe } finally { Pop-Location }
    if ($LASTEXITCODE) { throw 'Blood could not build mcp-lazy.' }
} finally { foreach ($k in $before.Keys) { if ($null -eq $before[$k]) { Remove-Item "env:$k" } else { Set-Item "env:$k" $before[$k] } } }
node --test "$PSScriptRoot\test\proxy.test.mjs"
if ($LASTEXITCODE) { throw 'The tests failed; nothing was installed.' }
if ($Install) {
    $target = Join-Path $env:USERPROFILE '.local\bin\mcp-lazy.exe'
    $old = $target -replace '\.exe$', '.old.exe'
    New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
    # Windows lets a running program be renamed, not replaced.
    if (Test-Path $target) {
        Remove-Item $old, "$old.*" -Force -ErrorAction Ignore
        if (Test-Path $old) { Move-Item $old "$old.$PID" }
        Move-Item $target $old
    }
    try { Copy-Item $exe $target } catch {
        if ((Test-Path $old) -and -not (Test-Path $target)) { Move-Item $old $target }
        throw
    }
    "installed $target"
}
