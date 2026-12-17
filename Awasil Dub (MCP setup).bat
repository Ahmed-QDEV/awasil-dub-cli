@echo off
cd /d "%~dp0"
node bin\dub-cli.js --mcp-config > "%TEMP%\awasil-mcp.json"
type "%TEMP%\awasil-mcp.json"
clip < "%TEMP%\awasil-mcp.json"
echo.
echo The text above was copied. Paste it into your assistant's MCP settings (see USER_GUIDE.md, "MCP server").
pause
