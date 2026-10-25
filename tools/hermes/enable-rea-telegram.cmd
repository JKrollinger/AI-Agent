@echo off
rem ดับเบิลคลิกได้ — เปิดให้บอท Telegram ของ Hermes ใช้ REA แล้วรีสตาร์ต gateway (ใส่ -Remove เพื่อเอาออก) ผลอยู่ที่ logs\enable-rea-telegram.log
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0enable-rea-telegram.ps1" %*
