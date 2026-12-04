@echo off
node "%~dp0docker.mjs" %*
exit /b %ERRORLEVEL%
