; Windows installer additions (electron-builder picks up build/installer.nsh by itself).
;
; Uninstall: remove the join-link handler the app registered for itself, the key
; HKCU\Software\Classes\kestrelsnest (app.setAsDefaultProtocolClient, core/main/links.ts). Nothing else.
; - Not during an update: the uninstaller of the old version runs then, and the new version
;   keeps the same handler.
; - Only when the handler still starts this install's exe: if another copy (or another app)
;   took the scheme over since, it's left alone.
; The scheme is BRAND.protocol (shared/brand.ts); shared/links.test.ts checks this file matches.

!define GH_PROTOCOL_KEY "Software\Classes\kestrelsnest"

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ClearErrors
    ReadRegStr $0 HKCU "${GH_PROTOCOL_KEY}\shell\open\command" ""
    ${ifNot} ${Errors}
      ; the command is "<install dir>\<exe>" "%1": compare the start of it
      StrCpy $1 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
      StrLen $2 $1
      StrCpy $3 $0 $2
      ${if} $3 == $1
        DeleteRegKey HKCU "${GH_PROTOCOL_KEY}"
      ${endIf}
    ${endIf}
  ${endIf}
!macroend
