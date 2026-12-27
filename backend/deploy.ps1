param(
    [string]$ProjectId = "",
    [string]$ServiceName = "theia-backend",
    [string]$Region = "us-central1",
    [switch]$SyncEnv,
    [switch]$UpdateEnvOnly,
    [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$BackendDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $BackendDir

# Resolve gcloud executable (supports fresh winget installs before terminal restart)
$gcloudCmd = (Get-Command gcloud -ErrorAction SilentlyContinue).Source
if (-not $gcloudCmd) {
    $fallback = "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd"
    if (Test-Path $fallback) {
        $gcloudCmd = $fallback
    } else {
        throw "gcloud CLI not found. Open a new terminal or install Google.CloudSDK."
    }
}

if (-not $ProjectId) {
    $ProjectId = (& $gcloudCmd config get-value project 2>$null).Trim()
}
if (-not $ProjectId -or $ProjectId -eq "(unset)") {
    throw "Pass -ProjectId <your-gcp-project-id> or run: gcloud config set project <your-gcp-project-id>"
}

if (-not $SkipTests) {
    Write-Host "Running backend tests before deploy..." -ForegroundColor Cyan
    & "$BackendDir\.venv\Scripts\pytest.exe" -q
    if ($LASTEXITCODE -ne 0) {
        throw "Tests failed — aborting deploy."
    }
}

$envFileArg = @()
$tempEnvYaml = $null

try {
    if ($SyncEnv) {
        $dotEnvPath = Join-Path $BackendDir ".env"
        if (-not (Test-Path $dotEnvPath)) {
            throw "backend\.env not found; cannot use -SyncEnv."
        }
        Write-Host "Preparing sanitized env vars from backend\.env (forcing APP_ENV=production)..." -ForegroundColor Cyan
        $envMap = [ordered]@{}
        foreach ($rawLine in Get-Content $dotEnvPath) {
            $line = $rawLine.Trim()
            if (-not $line -or $line.StartsWith("#")) { continue }
            $idx = $line.IndexOf("=")
            if ($idx -lt 1) { continue }
            $k = $line.Substring(0, $idx).Trim()
            $v = $line.Substring($idx + 1).Trim()
            # Strip matching surrounding quotes (dotenv-style values like DATABASE_URL="...")
            if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
                $v = $v.Substring(1, $v.Length - 2)
            }
            # Never pass Cloud Run's reserved PORT env var
            if ($k -eq "PORT") { continue }
            $envMap[$k] = $v
        }
        # Production security hardening overrides
        $envMap["APP_ENV"] = "production"
        $envMap["ALLOW_PUBLIC_DEV_ENDPOINTS"] = "false"

        if ($envMap.Contains("JWT_SECRET") -and ($envMap["JWT_SECRET"] -eq "change-me-in-production" -or $envMap["JWT_SECRET"].Length -lt 16)) {
            throw "JWT_SECRET in backend\.env is weak or placeholder. Set a strong random secret first."
        }

        $yamlLines = foreach ($entry in $envMap.GetEnumerator()) {
            $escaped = $entry.Value.Replace("'", "''")
            "$($entry.Key): '$escaped'"
        }
        $tempEnvYaml = Join-Path $env:TEMP ("theia-env-" + [guid]::NewGuid().ToString("N") + ".yaml")
        [System.IO.File]::WriteAllText($tempEnvYaml, ($yamlLines -join "`n"), [System.Text.UTF8Encoding]::new($false))
        $envFileArg = @("--env-vars-file", $tempEnvYaml)
    }

    if ($UpdateEnvOnly) {
        if (-not $SyncEnv) {
            throw "-UpdateEnvOnly requires -SyncEnv."
        }
        Write-Host "Updating env vars for '$ServiceName' ($ProjectId / $Region) without rebuilding..." -ForegroundColor Cyan
        $updateArgs = @(
            "run", "services", "update", $ServiceName,
            "--project", $ProjectId,
            "--region", $Region,
            "--quiet"
        ) + $envFileArg

        & $gcloudCmd @updateArgs
        if ($LASTEXITCODE -ne 0) {
            throw "gcloud run services update failed (exit $LASTEXITCODE)."
        }
    }
    else {
        # Hard pre-deploy safety guard: inspect the exact files gcloud plans to upload
        Write-Host "Checking Cloud Build upload manifest..." -ForegroundColor Cyan
        $uploadFiles = & $gcloudCmd meta list-files-for-upload
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to inspect upload manifest via gcloud meta list-files-for-upload."
        }
        $forbidden = @()
        foreach ($file in $uploadFiles) {
            $norm = ($file -replace '\\', '/').Trim()
            if (-not $norm) { continue }
            if ($norm -eq ".env" -or ($norm -like ".env.*" -and $norm -ne ".env.example") -or $norm -like ".venv/*" -or $norm -like "logs/*" -or $norm -like "tests/*") {
                $forbidden += $norm
            }
        }
        if ($forbidden.Count -gt 0) {
            throw "ABORTED: Forbidden files would be uploaded: $($forbidden -join ', '). Fix backend\.gcloudignore first."
        }
        Write-Host "Upload manifest OK ($($uploadFiles.Count) files, no secrets/.venv/logs/tests)." -ForegroundColor Green

        Write-Host "Deploying '$ServiceName' to Cloud Run ($ProjectId / $Region)..." -ForegroundColor Cyan
        $deployArgs = @(
            "run", "deploy", $ServiceName,
            "--source", ".",
            "--project", $ProjectId,
            "--region", $Region,
            "--platform", "managed",
            "--allow-unauthenticated",
            "--min-instances", "0",
            "--max-instances", "1",
            "--concurrency", "80",
            "--cpu", "1",
            "--memory", "1Gi",
            "--cpu-throttling",
            "--no-cpu-boost",
            "--timeout", "1800",
            "--port", "8080",
            "--quiet"
        ) + $envFileArg

        & $gcloudCmd @deployArgs
        if ($LASTEXITCODE -ne 0) {
            throw "gcloud run deploy failed (exit $LASTEXITCODE)."
        }
    }

    # Keep Artifact Registry storage within Always Free 0.5 GB limit (retain latest 1 image)
    $cleanupPolicy = Join-Path $env:TEMP ("theia-ar-cleanup-" + [guid]::NewGuid().ToString("N") + ".json")
    try {
        $policyJson = @'
[
  {
    "name": "keep-latest-1",
    "action": { "type": "Keep" },
    "mostRecentVersions": { "keepCount": 1 }
  },
  {
    "name": "delete-old",
    "action": { "type": "Delete" },
    "condition": { "tagState": "ANY", "olderThan": "3600s" }
  }
]
'@
        [System.IO.File]::WriteAllText($cleanupPolicy, $policyJson, [System.Text.UTF8Encoding]::new($false))
        $policyOutput = & $gcloudCmd artifacts repositories set-cleanup-policies cloud-run-source-deploy `
            --project $ProjectId `
            --location $Region `
            --policy $cleanupPolicy `
            --no-dry-run 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Note: Could not apply Artifact Registry cleanup policy: $policyOutput" -ForegroundColor Yellow
        } else {
            Write-Host "Artifact Registry cleanup policy applied (keep latest 1 image)." -ForegroundColor Green
        }
    }
    catch {
        Write-Host "Note: Could not apply Artifact Registry cleanup policy automatically: $_" -ForegroundColor Yellow
    }
    finally {
        if (Test-Path $cleanupPolicy) {
            Remove-Item -Force $cleanupPolicy -ErrorAction SilentlyContinue
        }
    }

    $url = (& $gcloudCmd run services describe $ServiceName --project $ProjectId --region $Region --format="value(status.url)").Trim()
    Write-Host ""
    Write-Host "Deployed URL:  $url" -ForegroundColor Green
    Write-Host "Health check:  $url/health" -ForegroundColor Green
    Write-Host "Live WS URL:   $($url -replace '^https://', 'wss://')/v1/voice/live" -ForegroundColor Green
}
finally {
    if ($tempEnvYaml -and (Test-Path $tempEnvYaml)) {
        Remove-Item -Force $tempEnvYaml -ErrorAction SilentlyContinue
    }
}
