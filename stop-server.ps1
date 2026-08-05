# Forge Engine - Stop Localhost Dev Server

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
& "$scriptDir\localhost-server.ps1" stop