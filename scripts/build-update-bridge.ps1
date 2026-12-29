param([Parameter(Mandatory=$true)][string]$ArchiveDirectory,[Parameter(Mandatory=$true)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
$version=(Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding utf8|ConvertFrom-Json).version
$a=(Resolve-Path -LiteralPath $ArchiveDirectory).Path
$receipt=Get-Content -LiteralPath (Join-Path $a 'SHA256.json') -Raw -Encoding utf8|ConvertFrom-Json
$expected="T8-Pose-Workbench-$version-win-x64.zip";$exe="AI-Pose-Workbench-T8-$version-win-x64.exe"
function Verify([string]$p,[long]$size,[string]$hash){
 $f=Get-Item -LiteralPath $p
 if($f.Length -ne $size -or $hash -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $hash){throw "Artifact integrity mismatch: $($f.Name)"}
}
Verify (Join-Path $a $expected) $receipt.bytes $receipt.sha256
Verify (Join-Path $project "release/$exe") $receipt.portableBytes $receipt.portableSha
$sum=[long]0;$n=0
foreach($part in $receipt.volumeSet){
 $n++;if($part.name -cne ($expected+'.'+('{0:D3}' -f $n))){throw "Invalid volume name/order"}
 Verify (Join-Path $a ('分卷/'+$part.name)) $part.bytes $part.sha256
 $sum += [long]$part.bytes
}
if($sum -ne $receipt.bytes -or $n -lt 2 -or $n -gt 999 -or !$receipt.concatenationByteIdentical -or !$receipt.missingLastVolumeExit){throw 'Volume set incomplete or not verified'}
$out=[IO.Path]::GetFullPath($OutputDirectory);[IO.Directory]::CreateDirectory($out)|Out-Null
if(Test-Path -LiteralPath "$out/$exe"){throw "Refusing to overwrite existing bootstrap"}
$desc=[ordered]@{bridgeProtocol=2;version=$version;archive=$expected;archiveSha=$receipt.sha256;archiveBytes=$receipt.bytes;exe=$exe;exeSha=$receipt.portableSha;exeBytes=$receipt.portableBytes;parts=@($receipt.volumeSet)}
$resource=Join-Path $out 'volume-descriptor.json';[IO.File]::WriteAllText($resource,($desc|ConvertTo-Json -Depth 5))
$csc=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $csc /nologo /codepage:65001 /optimize+ /target:winexe /platform:x64 "/out:$out/$exe" "/win32icon:$project/electron/icon.ico" "/resource:$resource,t8.descriptor" /r:System.Core.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll (Join-Path $PSScriptRoot 'update-bridge/VolumeUpdater.cs')
if($LASTEXITCODE){throw "Bridge compilation failed: $LASTEXITCODE"}
"Windows split bootstrap: $exe / $n pinned parts / $sum bytes."
