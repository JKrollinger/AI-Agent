@echo off
rem ดับเบิลคลิกได้ — เรียก install-rea.ps1 (ติดตั้ง REA ให้ Hermes, REA ใช้ได้เฉพาะ CLI) ผลอยู่ที่ logs\install-rea-hermes.log
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-rea.ps1" %*
