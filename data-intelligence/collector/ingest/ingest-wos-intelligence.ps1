param(
  [Parameter(Mandatory = $true)]
  [string]$JsonPath
)

$resolvedPath = (Resolve-Path -LiteralPath $JsonPath -ErrorAction Stop).Path
if (-not (Test-Path -LiteralPath $resolvedPath -PathType Leaf)) {
  throw "JSON export file was not found."
}

$secureKey = Read-Host "Supabase service-role JWT (input stays hidden)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)

try {
  $serviceKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $headers = @{
    "apikey" = $serviceKey
    "Authorization" = "Bearer $serviceKey"
  }

  $uri = "https://pwqkpeykjyujhnreleax.supabase.co/functions/v1/wos-intelligence-ingest"
  $request = @{
    Method = "Post"
    Uri = $uri
    Headers = $headers
    ContentType = "application/json"
    InFile = $resolvedPath
  }
  $result = Invoke-RestMethod @request
  $result | ConvertTo-Json -Depth 12
}
finally {
  if ($ptr -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  }
  Remove-Variable serviceKey, headers, secureKey -ErrorAction SilentlyContinue
}
