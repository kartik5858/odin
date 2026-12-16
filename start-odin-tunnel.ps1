# Windows host launcher for a locally managed Cloudflare Tunnel.
[CmdletBinding()]
param([int]$Port = 7000)
$ErrorActionPreference = 'Stop'
$client = (Get-Command cloudflared.exe -CommandType Application).Source
$folder = Join-Path $HOME '.cloudflared'
$config = Join-Path $folder 'odin.yml'
$origin = "http://127.0.0.1:$Port"

function Invoke-OdinCloudflare {
    & $client @args
    if ($LASTEXITCODE -ne 0) { throw "Cloudflare command failed. See the message above." }
}

if (-not (Test-NetConnection -ComputerName 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue)) {
    throw "Start ODIN in Docker first. Cannot reach $origin."
}

if (-not (Test-Path -LiteralPath $config)) {
    Write-Host "One-time setup requires a domain already active on Cloudflare."
    $hostname = (Read-Host 'Enter the full ODIN hostname, e.g. odin.example.com, without https://').Trim().ToLowerInvariant()
    if ($hostname -notmatch '^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}$' -or $hostname.EndsWith('.trycloudflare.com')) {
        throw 'Use a subdomain of a domain you manage on Cloudflare.'
    }
    $name = "odin-$hostname"
    Write-Host "This will publish $origin at https://$hostname whenever this tunnel is connected."
    Write-Host 'Configure Cloudflare Access and verify ODIN login before sharing company data.'
    if ((Read-Host 'Type YES to create the named tunnel and DNS route') -cne 'YES') { return }
    if (-not (Test-Path -LiteralPath (Join-Path $folder 'cert.pem'))) {
        Invoke-OdinCloudflare tunnel login
    }
    function Find-OdinTunnel {
        $json = Invoke-OdinCloudflare tunnel list --output json --name $name
        ($json -join "`n" | ConvertFrom-Json) | Where-Object { $_.name -eq $name }
    }
    $tunnel = Find-OdinTunnel
    if (-not $tunnel) {
        Invoke-OdinCloudflare tunnel create $name
        $tunnel = Find-OdinTunnel
    }
    if (-not $tunnel.id) { throw 'Cannot determine the named tunnel ID.' }
    $id = ([guid]$tunnel.id).ToString()
    $credentials = Join-Path $folder "$id.json"
    if (-not (Test-Path -LiteralPath $credentials)) {
        throw 'This tunnel belongs to another connector. Choose a new hostname or use its original connector.'
    }
    $yaml = @"
tunnel: $id
credentials-file: '$($credentials.Replace("'","''"))'
ingress:
  - hostname: $hostname
    service: $origin
  - service: http_status:404
"@
    $temp = Join-Path $folder "odin-$PID.yml"
    try {
        [IO.File]::WriteAllText($temp, $yaml)
        Invoke-OdinCloudflare tunnel --config $temp ingress validate
        Invoke-OdinCloudflare tunnel route dns $id $hostname
        [IO.File]::Move($temp, $config)
    } finally {
        if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
    }
}

$saved = Get-Content -LiteralPath $config -Raw -Encoding UTF8
if ($saved -notmatch '(?m)^  - hostname: ([a-z0-9.-]+)\s*$' -or !$saved.Contains("service: $origin")) {
    throw "Existing $config does not match ODIN. Review it before starting."
}
Write-Host "ODIN address: https://$($Matches[1])"
Write-Host 'Wait for Registered tunnel connection. Keep this window open. Ctrl+C disconnects.'
Invoke-OdinCloudflare tunnel --config $config run
