; MoDPI — NSIS kurulum/kaldırma kancaları (Türkçe)
; electron-builder, package.json "nsis.include" ile bu dosyayı çağırır.
; Yalnızca MoDPI'ye ait artakalanlar temizlenir; kullanıcının kendi ayarlarına dokunulmaz.

!macro preInit
!macroend

!macro customInit
  ; Yalnızca Windows 10/11 (x64). Uyumluluk sahteciliğine düşmemek için
  ; kayıt defterinden gerçek sürümü okuruz.
  ReadRegDWORD $7 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentMajorVersionNumber"
  IntCmp $7 10 versionOk
  MessageBox MB_ICONSTOP|MB_OK "MoDPI yalnızca Windows 10 ve Windows 11 (64-bit) üzerinde çalışır.$\r$\n$\r$\nKurulum iptal edildi."
  Abort
  versionOk:
  Call modpiResetProxy
  Call modpiRefreshWinInet
  ; Çalışan Tor bileşenimiz (varsa) dosyaları kilitlemesin. Görüntü adı
  ; yalnızca MoDPI'ye aittir; kullanıcının Tor Browser'ına dokunulmaz.
  nsExec::Exec `taskkill /F /IM modpi-tor.exe`
!macroend

!macro customInstall
!macroend

!macro customUnInstall
  ; --- 1) Önce izleme süreci, sonra uygulama kapatılır -------------------
  ; İzleme süreci (modpi-core --watchdog), uygulama ölünce
  ; "MoDPI --restore-proxy" başlatır. O süreç bizim temizliğimizden SONRA
  ; kayıt defterine yazabilir; eski/bozuk bir durum dosyası ölü 127.0.0.1
  ; proxy'sini geri getirir ve internet kesilir. Bu yüzden izleme önce ölür.
  nsExec::Exec `taskkill /F /T /IM modpi-core.exe`
  nsExec::Exec `taskkill /F /T /IM modpi-core-adv.exe`
  nsExec::Exec `taskkill /F /T /IM MoDPI.exe`
  Sleep 800
  ; İzleme süreci ölmeden uygulama ölmüşse arada "MoDPI --restore-proxy"
  ; başlatmış olabilir; temizlikten önce onu ve yeni izlemeyi de kapat.
  nsExec::Exec `taskkill /F /T /IM MoDPI.exe`
  nsExec::Exec `taskkill /F /T /IM modpi-core.exe`
  nsExec::Exec `taskkill /F /T /IM modpi-core-adv.exe`
  Sleep 500
  ; --- 2) Dosyalar hâlâ yerindeyken uygulamanın kendi onarımı -----------
  ; proxy-state.json'daki kullanıcı değerlerini geri yazar, bizim PAC'imizi
  ; kaldırır, WinINet'i tazeler ve hotspot TTL'ini eski değerine döndürür.
  ${if} ${FileExists} "$INSTDIR\MoDPI.exe"
    nsExec::Exec `"$INSTDIR\MoDPI.exe" --uninstall-cleanup`
    Sleep 300
  ${endif}
  ; --- 3) Kayıt defteri güvencesi --------------------------------------
  Call un.modpiResetProxy
  Call un.modpiRefreshWinInet
  ; Geç kalan bir geri yazma olursa diye son bir kez daha (idempotent).
  Sleep 300
  Call un.modpiResetProxy
  Call un.modpiRefreshWinInet
  Call un.modpiDiscordCleanup
  Call un.modpiLoopbackCleanup
  ; Tor bileşeni (modpi-tor.exe) ve verisi kalmasın
  nsExec::Exec `taskkill /F /IM modpi-tor.exe`
  Delete "$APPDATA\MoDPI\tor-fallback.txt"
  Delete "$APPDATA\MoDPI\torrc"
  Delete "$APPDATA\MoDPI\tor.pid"
  RMDir /r "$APPDATA\MoDPI\tor-data"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MoDPI"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "modpi"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.MoDPI"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "MoDPIProxyRestore"
  Delete "$APPDATA\MoDPI\proxy-state.json"
!macroend

!macro customUnInstallCheck
!macroend

; --- yalnızca MoDPI'ye ait PAC'i sil (http://127.0.0.1:<port>/proxy.pac biçimi) ---
; $R4 = 1: bir değer silindi (WinINet tazelemesi gerekir)
!ifndef BUILD_UNINSTALLER
Function modpiResetProxy
  StrCpy $R4 0
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "AutoConfigURL"
  StrCmp $R0 "" done
  ; kuyruk "/proxy.pac" mı?
  StrLen $R1 $R0
  IntOp $R1 $R1 - 9
  StrCpy $R2 $R0 9 $R1
  StrCmp $R2 "proxy.pac" 0 done
  ; önek http://127.0.0.1 mi?
  StrCpy $R3 $R0 17
  StrCmp $R3 "http://127.0.0.1" 0 done
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "AutoConfigURL"
  StrCpy $R4 1
  done:
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "MoDPIProxyRestore"
FunctionEnd

; PAC kaldırıldıysa WinINet'e "ayarlar değişti" dedirt: yoksa açık
; tarayıcılar eski PAC'i kullanmaya devam eder (internet gelmiyor gibi görünür).
Function modpiRefreshWinInet
  StrCmp $R4 1 0 done
  IfFileExists "$INSTDIR\resources\app.asar.unpacked\electron\tools\core\win32-x64\modpi-core.exe" 0 done
  nsExec::Exec `"$INSTDIR\resources\app.asar.unpacked\electron\tools\core\win32-x64\modpi-core.exe" --reg refresh`
  done:
FunctionEnd
!endif

!ifdef BUILD_UNINSTALLER
Function un.modpiDiscordCleanup
  ; Discord'daki yerel endpoint satırını yalnız MoDPI gerçekten kullanıldıysa kaldır
  ; (Shroudly'inki 127.0.0.1:18809'dur; dokunma)
  nsExec::Exec `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$p = Join-Path $$env:APPDATA 'MoDPI\config.json'; $$ok = $$false; if (Test-Path -LiteralPath $$p) { try { $$c = [IO.File]::ReadAllText($$p) ; if ($$c -match '\"discordMode\"\s*:\s*true') { $$ok = $$true } } catch {} }; if ($$ok) { foreach ($$d in 'discord','discordptb','discordcanary','discorddevelopment') { $$f = Join-Path $$env:APPDATA ($$d + '\settings.json'); if (Test-Path -LiteralPath $$f) { try { $$j = [IO.File]::ReadAllText($$f) | ConvertFrom-Json; if ([string]$$j.NEW_UPDATE_ENDPOINT -match '^http://127\.0\.0\.1:\d+/$$') { $$j.PSObject.Properties.Remove('NEW_UPDATE_ENDPOINT'); [IO.File]::WriteAllText($$f, ($$j | ConvertTo-Json -Depth 32)) } } catch {} } } }"`
FunctionEnd

Function un.modpiLoopbackCleanup
  ; LoopbackExempt kayıtlarımızı kaldır (yalnız OHKCU\Software\MoDPI\LoopbackExemptions'taki SID'ler)
  nsExec::Exec `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$r = 'HKCU:\Software\MoDPI\LoopbackExemptions'; $$ids = @(); if (Test-Path -LiteralPath $$r) { $$ids = @((Get-ItemProperty -LiteralPath $$r).PSObject.Properties.Name | Where-Object { $$_ -match '^S-1-15-2(-\d{1,10}){7}$$' }) } ; if ($$ids.Count) { $$f = Join-Path ([IO.Path]::GetTempPath()) ('modpi-lb-' + [guid]::NewGuid().ToString('N') + '.txt'); [IO.File]::WriteAllLines($$f, [string[]]$$ids); $$b = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($$f)); $$c = '$$f = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String(''' + $$b + ''')); $$l = [IO.File]::ReadAllLines($$f); Remove-Item -LiteralPath $$f -Force -ErrorAction SilentlyContinue; $$n = if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) { ''Sysnative'' } else { ''System32'' }; $$t = Join-Path $$env:SystemRoot ($$n + ''\CheckNetIsolation.exe''); foreach ($$s in $$l) { if ($$s -match ''^S-1-15-2(-\d{1,10}){7}$$'') { & $$t LoopbackExempt -d (''-p='' + $$s) | Out-Null } }'; $$e = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($$c)); try { Start-Process -FilePath (Join-Path $$env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' + $$e) -Verb RunAs -WindowStyle Hidden -Wait -ErrorAction Stop } catch {}; Remove-Item -LiteralPath $$f -Force -ErrorAction SilentlyContinue }; if (Test-Path -LiteralPath $$r) { Remove-Item -LiteralPath $$r -Recurse -Force -ErrorAction SilentlyContinue }"`
FunctionEnd

Function un.modpiResetProxy
  StrCpy $R4 0
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "AutoConfigURL"
  StrCmp $R0 "" done
  StrLen $R1 $R0
  IntOp $R1 $R1 - 9
  StrCpy $R2 $R0 9 $R1
  StrCmp $R2 "proxy.pac" 0 done
  StrCpy $R3 $R0 17
  StrCmp $R3 "http://127.0.0.1" 0 done
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "AutoConfigURL"
  StrCpy $R4 1
  done:
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "MoDPIProxyRestore"
FunctionEnd

Function un.modpiRefreshWinInet
  StrCmp $R4 1 0 done
  IfFileExists "$INSTDIR\resources\app.asar.unpacked\electron\tools\core\win32-x64\modpi-core.exe" 0 done
  nsExec::Exec `"$INSTDIR\resources\app.asar.unpacked\electron\tools\core\win32-x64\modpi-core.exe" --reg refresh`
  done:
FunctionEnd
!endif
