$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm run ng build --configuration production
if ($LASTEXITCODE -eq 0) {
    npx electron-builder --win portable --config.asar=true --config.compression=maximum
}

