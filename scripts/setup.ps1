$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$utf8 = New-Object System.Text.UTF8Encoding($false)

function New-HexSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}
function Read-Default([string]$prompt, [string]$fallback) {
    $value = (Read-Host "$prompt [$fallback]").Trim()
    if ($value) { return $value }
    return $fallback
}

Write-Host 'MotorLog | Windows setup'
Write-Host 'Enter the details of a real SMTP sender. Your provider must allow authenticated SMTP.'
$smtpHost = Read-Default 'SMTP host' 'smtp.gmail.com'
$smtpPort = [int](Read-Default 'TLS port (587 STARTTLS or 465 implicit TLS)' '587')
if ($smtpPort -notin @(465,587)) { throw 'Choose SMTP port 587 or 465.' }
$smtpUser = (Read-Host 'SMTP username (for Gmail, your full email address)').Trim()
if (!$smtpUser) { throw 'An SMTP username is required.' }
$fromAddress = Read-Default 'Verified sender email' $smtpUser
if ($fromAddress -notmatch '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$') { throw 'Enter a valid sender email.' }
$secureSecret = Read-Host 'SMTP password or Google app password (input hidden)' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
try {
    $mailSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    if ($smtpHost -eq 'smtp.gmail.com') { $mailSecret = $mailSecret -replace '\s','' }
    if (!$mailSecret) { throw 'An SMTP credential is required.' }
    $config = [ordered]@{ host=$smtpHost; port=$smtpPort; user=$smtpUser; password=$mailSecret; from=$fromAddress }
    [IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'secrets')) | Out-Null
    [IO.File]::WriteAllText((Join-Path (Get-Location) 'secrets\smtp.json'), ($config | ConvertTo-Json), $utf8)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    Remove-Variable mailSecret,config -ErrorAction SilentlyContinue
}
if (!(Test-Path -LiteralPath '.env')) {
    $lines = @('APP_PORT=8080', "JWT_SECRET=$(New-HexSecret)", "MONGO_ROOT_PASSWORD=$(New-HexSecret)", "APP_MONGO_PASSWORD=$(New-HexSecret)")
    [IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), [string[]]$lines, $utf8)
}
Write-Host 'Settings saved. Start Docker Desktop, then run: docker compose up --build -d'
Write-Host 'If you changed SMTP on an existing installation, run: docker compose up -d --force-recreate app'
