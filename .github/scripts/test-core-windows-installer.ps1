param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$Destination,
  [ValidateSet('Core', 'Core Dev')][string]$ProductName = 'Core'
)
$ErrorActionPreference = "Stop"
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class CoreWizard {
  public delegate bool EnumProc(IntPtr h, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc callback, IntPtr data);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr size, StringBuilder text);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr wp, string text);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  public static IntPtr[] Children(IntPtr window) {
    var controls = new List<IntPtr>();
    EnumChildWindows(window, (h, _) => { if (IsWindowVisible(h)) controls.Add(h); return true; }, IntPtr.Zero);
    return controls.ToArray();
  }
  public static string Class(IntPtr h) { var s=new StringBuilder(64); GetClassName(h,s,64); return s.ToString(); }
  public static string Text(IntPtr h) { var s=new StringBuilder(1024); SendMessage(h,13,(IntPtr)1024,s); return s.ToString(); }
}
'@
if (Test-Path $Destination) { throw "Destination already exists" }
$setup = Start-Process -FilePath $Installer -PassThru
$chose = $false
$lastPage = ""
try {
  $deadline = (Get-Date).AddMinutes(4)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 300
    $setup.Refresh()
    if ($setup.HasExited) { break }
    $window = $setup.MainWindowHandle
    if ($window -eq [IntPtr]::Zero) { continue }
    $controls = [CoreWizard]::Children($window)
    $page = ($controls | ForEach-Object { "{0}#{1}={2}" -f [CoreWizard]::Class($_),[CoreWizard]::GetDlgCtrlID($_),[CoreWizard]::Text($_) }) -join " | "
    if ($page -ne $lastPage) {
      Write-Host $page.Substring(0,[Math]::Min(1500,$page.Length))
      $lastPage = $page
    }
    foreach ($h in $controls) {
      $value = [CoreWizard]::Text($h)
      if ($value -match '(?i)t3\s?code') { throw "Unexpected installer branding: $value" }
      if (!$chose -and ([CoreWizard]::GetDlgCtrlID($h) -eq 1019 -or [CoreWizard]::Class($h) -match 'Edit') -and [IO.Path]::IsPathFullyQualified($value)) {
        if ((Split-Path $value -Leaf) -cne $ProductName) { throw "Unexpected default directory: $value" }
        [void][CoreWizard]::SendMessage($h, 12, 0, $Destination)
        if ([CoreWizard]::Text($h) -ne $Destination) { throw "Directory field rejected the custom path" }
        $chose = $true
        Write-Host "Selected installation directory in the wizard: $Destination"
      }
    }
    foreach ($h in $controls) {
      if ([CoreWizard]::Class($h) -ne 'Button' -or ![CoreWizard]::IsWindowEnabled($h)) { continue }
      $label = ([CoreWizard]::Text($h)).Replace('&','').Trim()
      if ($label -match '^Run Core') { [void][CoreWizard]::SendMessage($h, 241, 0, $null) }
    }
    foreach ($h in $controls) {
      if ([CoreWizard]::Class($h) -ne 'Button' -or ![CoreWizard]::IsWindowEnabled($h)) { continue }
      $label = ([CoreWizard]::Text($h)).Replace('&','').Trim()
      if ($label -match '^(Next\s*>?|Install|Finish)$') {
        if ($label -eq 'Install' -and !$chose -and $page -notmatch 'current user|all users|Anyone who uses|Only for me') { continue }
        [void][CoreWizard]::PostMessage($h, 245, 0, 0)
        break
      }
    }
  }
  if (!$setup.HasExited -or $setup.ExitCode -ne 0 -or !$chose) { throw 'Installer wizard did not complete' }
  $app = Get-Item (Join-Path $Destination "$ProductName.exe")
  if ($app.VersionInfo.ProductName -ne $ProductName) { throw "Unexpected product name: $($app.VersionInfo.ProductName)" }
} finally {
  if (!$setup.HasExited) { $setup.Kill() }
  $setup.Dispose()
}
