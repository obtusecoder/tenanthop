# Every generated script must parse: a syntax error fails the build.
param([string]$Dir)
$bad = 0
Get-ChildItem $Dir -Filter *.ps1 | ForEach-Object {
  $errs = $null
  [System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$null, [ref]$errs) | Out-Null
  if ($errs) { $bad++; Write-Host "$($_.Name):"; $errs | ForEach-Object { Write-Host "  line $($_.Extent.StartLineNumber): $($_.Message)" } }
}
if ($bad) { Write-Host "$bad scripts don't parse"; exit 1 }
Write-Host 'All PowerShell scripts parse.'
