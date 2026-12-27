export function valeExtractionCommand(platform, archivePath, installDir) {
  if (platform === 'win32') {
    // An npm subprocess can inherit another PowerShell edition's module search path.
    const literal = value => "'" + value.replaceAll("'", "''") + "'";
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        [
          "$ErrorActionPreference = 'Stop'",
          "Import-Module (Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.Archive\\Microsoft.PowerShell.Archive.psd1')",
          `Expand-Archive -LiteralPath ${literal(archivePath)} -DestinationPath ${literal(installDir)} -Force`,
        ].join('; '),
      ],
    };
  }
  return {
    command: 'tar',
    args: [
      '--extract',
      '--gzip',
      '--file',
      archivePath,
      '--no-same-owner',
      '--directory',
      installDir,
    ],
  };
}
