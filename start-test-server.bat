@echo off
rem Starts a local web server for the demo page, then opens it in the browser.
rem Extension content scripts do not run on file:// pages, so the demo must be served over http.

cd /d "%~dp0test"
start "" python -m http.server 8123
timeout /t 2 >nul
start "" http://127.0.0.1:8123/demo.html