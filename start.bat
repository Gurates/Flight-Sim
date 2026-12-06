@echo off
cd /d "%~dp0"
echo FSim baslatiliyor: http://localhost:8123
start "" http://localhost:8123
python -m http.server 8123
