# fckBlue TUI: a compact control panel drawn in the terminal.
# Keys drive the running app over a local pipe, so changes land fast.
# Flag arguments still work; they apply and confirm with one line.

$ErrorActionPreference = 'Stop'

# Box drawing, blocks and arrows, built from code points so this file
# stays pure ASCII and no console codepage can garble it.
$Esc = [char]27
$NLc = [char]10
$Blk = [string][char]0x2588
$Shd = [string][char]0x2591
$Vt = [string][char]0x2502
$Hz = [string][char]0x2500
$TLc = [string][char]0x256D
$TRc = [string][char]0x256E
$BLc = [string][char]0x2570
$BRc = [string][char]0x256F
$MLc = [string][char]0x251C
$MRc = [string][char]0x2524
$Dot = [string][char]0x25CF
$Up = [string][char]0x2191
$Dn = [string][char]0x2193

# 256-colour palette: dim frame, one accent per mode, warm for brightness.
$Rst = $Esc + '[0m'
$Dim = $Esc + '[38;5;243m'
$Mid = $Esc + '[38;5;250m'
$Bold = $Esc + '[1m'
$Red = $Esc + '[38;5;203m'
$Grn = $Esc + '[38;5;108m'
$Cyn = $Esc + '[38;5;109m'
$Wht = $Esc + '[38;5;252m'
$Amb = $Esc + '[38;5;179m'

$IW = 34

$exe = Join-Path (Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') 'fckBlue') 'fckBlue.exe'
$config = Join-Path (Join-Path $env:APPDATA 'fckBlue') 'config.json'
if (-not (Test-Path $exe)) {
  Write-Host ('fckBlue.exe not found at ' + $exe)
  exit 1
}

# Enable ANSI virtual terminal processing on legacy conhost too.
if (-not ('FckTui.Native' -as [type])) {
  Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
namespace FckTui {
  public static class Native {
    [DllImport("kernel32.dll")]
    public static extern System.IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll")]
    public static extern bool GetConsoleMode(System.IntPtr h, out int m);
    [DllImport("kernel32.dll")]
    public static extern bool SetConsoleMode(System.IntPtr h, int m);
  }
}
'@
}
$h = [FckTui.Native]::GetStdHandle(-11)
$cm = 0
[void][FckTui.Native]::GetConsoleMode($h, [ref]$cm)
[void][FckTui.Native]::SetConsoleMode($h, ($cm -bor 4))

function Send($appArgs) {
  try {
    $p = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'fckblue-cli', [System.IO.Pipes.PipeDirection]::Out)
    $p.Connect(800)
    $b = [Text.Encoding]::UTF8.GetBytes(($appArgs -join ' '))
    $p.Write($b, 0, $b.Length)
    $p.Flush()
    $p.Close()
  } catch {
    Start-Process -FilePath $exe -ArgumentList $appArgs | Out-Null
  }
}

function Get-State {
  try { return Get-Content -Raw $config | ConvertFrom-Json } catch { return $null }
}

function ModeName($id) {
  if ($id -eq 'normal') { return 'normal' }
  if ($id -eq 'redonly') { return 'red only' }
  if ($id -eq 'noblue') { return 'no blue' }
  if ($id -eq 'mono') { return 'b&w' }
  return [string]$id
}

function ModeColor($id) {
  if ($id -eq 'redonly') { return $Red }
  if ($id -eq 'noblue') { return $Cyn }
  if ($id -eq 'mono') { return $Wht }
  return $Grn
}

function IntensityPct {
  $s = Get-State
  if ($s) { return [int][Math]::Round([double]$s.intensity * 100) }
  return 100
}

function BrightnessPct {
  $s = Get-State
  if ($s -and $s.brightness) {
    $vals = $($s.brightness.PSObject.Properties | ForEach-Object { [double]$_.Value })
    if ($vals.Count -gt 0) {
      return [int][Math]::Round((($vals | Measure-Object -Average).Average) * 100)
    }
  }
  return 100
}

$IWB = $IW - 2

function Border($left, $right) { return $Dim + $left + ($Hz * $IW) + $right + $Rst }
function Gap { return $Dim + $Vt + $Rst + (' ' * $IW) + $Dim + $Vt + $Rst }

# One content row: plain text for width, painted text for display.
function Row($plain, $painted) {
  $pad = $IW - 2 - $plain.Length
  if ($pad -lt 0) { $pad = 0 }
  return $Dim + $Vt + $Rst + '  ' + $painted + (' ' * $pad) + $Dim + $Vt + $Rst
}

function BarRow($pct, $c) {
  $n = [int][Math]::Round(([double]$pct / 100.0) * $IWB)
  if ($n -lt 0) { $n = 0 }
  if ($n -gt $IWB) { $n = $IWB }
  $bar = $c + (([string]$Blk) * $n) + (([string]$Shd) * ($IWB - $n)) + $Rst
  return $Dim + $Vt + $Rst + '  ' + $bar + $Dim + $Vt + $Rst
}

function Render {
  $s = Get-State
  $modeId = 'normal'
  $intP = 100
  $briP = 100
  $sv = 'off'
  if ($s) {
    $modeId = [string]$s.mode
    $intP = [int][Math]::Round([double]$s.intensity * 100)
    $briP = BrightnessPct
    if ($s.schedule -and $s.schedule.enabled) { $sv = 'on' }
  }
  if ($intP -lt 0) { $intP = 0 }
  if ($intP -gt 100) { $intP = 100 }
  if ($briP -lt 0) { $briP = 0 }
  if ($briP -gt 100) { $briP = 100 }
  $mc = ModeColor $modeId
  $nameP = ModeName $modeId
  $frame = @()
  $frame += Border $TLc $TRc
  $frame += Gap
  $pl = '  ' + $Dot + '  fckBlue'
  $pc = '  ' + $mc + $Dot + $Rst + '  ' + $Bold + 'fckBlue' + $Rst
  $frame += Row $pl $pc
  $frame += Gap
  $rp = [string]$intP + '%'
  $mpad = $IW - 2 - 10 - $nameP.Length - $rp.Length
  $pl = 'mode' + (' ' * 6) + $nameP + (' ' * $mpad) + $rp
  $pc = $Dim + 'mode' + $Rst + (' ' * 6) + $mc + $nameP + $Rst + (' ' * $mpad) + $Dim + $rp + $Rst
  $frame += Row $pl $pc
  $frame += BarRow $intP $mc
  $frame += Gap
  $pl = 'brightness'
  $pc = $Dim + 'brightness' + $Rst
  $frame += Row $pl $pc
  $frame += BarRow $briP $Amb
  $frame += Gap
  $sc = $Dim
  if ($sv -eq 'on') { $sc = $Grn }
  $pl = 'schedule' + (' ' * 2) + $sv
  $pc = $Dim + 'schedule' + $Rst + '  ' + $sc + $sv + $Rst
  $frame += Row $pl $pc
  $frame += Gap
  $frame += Border $MLc $MRc
  $pl = '1-4 mode   ' + $Up + $Dn + ' brightness'
  $pc = $Mid + '1-4' + $Rst + $Dim + ' mode   ' + $Up + $Dn + ' brightness' + $Rst
  $frame += Row $pl $pc
  $pl = '+/- intensity   s schedule'
  $pc = $Mid + '+/-' + $Rst + $Dim + ' intensity   ' + $Mid + 's' + $Rst + $Dim + ' schedule' + $Rst
  $frame += Row $pl $pc
  $pl = 'w window    q quit'
  $pc = $Mid + 'w' + $Rst + $Dim + ' window    ' + $Mid + 'q' + $Rst + $Dim + ' quit' + $Rst
  $frame += Row $pl $pc
  $frame += Border $BLc $BRc
  [Console]::Write(($Esc + '[H') + (($frame -join $NLc) + $NLc) + ($Esc + '[0J'))
}

# Headless test hook: draw one frame and exit.
if ($env:FCKBLUE_TUI_SNAPSHOT -eq '1') {
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  Render
  exit 0
}

[Console]::Write($Esc + '[?25l' + $Esc + '[2J')

if ($args.Count -gt 0) {
  if ($args -contains '--help' -or $args -contains '-h') {
    Write-Host 'usage: fckBlue [--mode normal|redonly|noblue|mono] [--intensity 0-100]'
    Write-Host '               [--brightness 20-100|up|down] [--schedule on|off]'
    Write-Host '               [--read file.pdf|book.epub|notes.md|link]'
    Write-Host '       fckBlue            this panel opens instead'
    exit 0
  }
  # A path is made absolute here, where the folder is known, and the target
  # URI-encoded, since the pipe splits commands on spaces.
  $out = @()
  for ($j = 0; $j -lt $args.Count; $j++) {
    if ($args[$j] -eq '--read' -and $j + 1 -lt $args.Count) {
      $t = [string]$args[$j + 1]
      if (-not ($t.StartsWith('http://') -or $t.StartsWith('https://'))) {
        if (-not [IO.Path]::IsPathRooted($t)) { $t = Join-Path (Get-Location).Path $t }
        $t = [IO.Path]::GetFullPath($t)
      }
      $out += '--read'
      $out += [Uri]::EscapeDataString($t)
      $j++
    } else { $out += [string]$args[$j] }
  }
  Send $out
  Start-Sleep -Milliseconds 350
  $s = Get-State
  if ($s) {
    $n = ModeName ([string]$s.mode)
    $pc2 = [int][Math]::Round([double]$s.intensity * 100)
    Write-Host ($Dim + '  ' + $Dot + ' ' + (ModeColor ([string]$s.mode)) + $n + $Rst + $Dim + ' at ' + $pc2 + '% applied' + $Rst)
  }
  exit 0
}

try {
  while ($true) {
    Render
    $k = $null
    try {
      $k = [Console]::ReadKey($true).Key
    } catch {
      Write-Host 'no interactive console available here'
      exit 1
    }
    if ($k -eq 'D1' -or $k -eq 'NumPad1') { Send $('--mode', 'normal') }
    elseif ($k -eq 'D2' -or $k -eq 'NumPad2') { Send $('--mode', 'redonly') }
    elseif ($k -eq 'D3' -or $k -eq 'NumPad3') { Send $('--mode', 'noblue') }
    elseif ($k -eq 'D4' -or $k -eq 'NumPad4') { Send $('--mode', 'mono') }
    elseif ($k -eq 'UpArrow') {
      $b = [Math]::Min(100, (BrightnessPct) + 10)
      Send $('--brightness', [string]$b)
    }
    elseif ($k -eq 'DownArrow') {
      $b = [Math]::Max(20, (BrightnessPct) - 10)
      Send $('--brightness', [string]$b)
    }
    elseif ($k -eq 'Oemplus' -or $k -eq 'Add') {
      $i2 = [Math]::Min(100, (IntensityPct) + 10)
      Send $('--intensity', [string]$i2)
    }
    elseif ($k -eq 'OemMinus' -or $k -eq 'Subtract') {
      $i2 = [Math]::Max(0, (IntensityPct) - 10)
      Send $('--intensity', [string]$i2)
    }
    elseif ($k -eq 'S') {
      $st = Get-State
      if ($st -and $st.schedule -and $st.schedule.enabled) { Send $('--schedule', 'off') }
      else { Send $('--schedule', 'on') }
    }
    elseif ($k -eq 'W') {
      Start-Process -FilePath $exe | Out-Null
    }
    elseif ($k -eq 'Q' -or $k -eq 'Escape') {
      exit 0
    }
    Start-Sleep -Milliseconds 250
  }
} finally {
  [Console]::Write($Rst + $Esc + '[?25h' + $Esc + '[0J' + $NLc)
}
