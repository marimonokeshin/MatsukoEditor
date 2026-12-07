; Matsuko Editor installer hooks (tauri.conf.json: bundle.windows.nsis.installerHooks)
; Give .matsuko project files their own document icon instead of the app icon.
; The file class name must match bundle.fileAssociations[0].name ("Matsuko Editor Project").
!define SUITE_DIR "Matsuko Editor"

; One separate app: its program, shortcuts and entry in Windows "Apps"
; $0 = "1" when the desktop shortcuts were made before (people may have deleted them)
!macro SUITE_APP NAME ICON ID
  CopyFiles /SILENT "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${NAME}.exe"
  CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\${NAME}.lnk" "$INSTDIR\${NAME}.exe" "" "$INSTDIR\icons\${ICON}.ico" 0
  ${If} $0 != "1"
  ${OrIf} ${FileExists} "$DESKTOP\${NAME}.lnk"
    CreateShortcut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${NAME}.exe" "" "$INSTDIR\icons\${ICON}.ico" 0
  ${EndIf}
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "DisplayIcon" "$\"$INSTDIR\icons\${ICON}.ico$\""
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "Publisher" "${MANUFACTURER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "InstallLocation" "$\"$INSTDIR$\""
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "UninstallString" "$\"$INSTDIR\${NAME}.exe$\" --remove-app"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "NoRepair" 1
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; The copies are not the main program, so close them here before files are replaced
  nsExec::Exec 'taskkill /F /IM "Scenario Writer.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Portal.exe"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Matsuko Editor Project\DefaultIcon" "" "$\"$INSTDIR\document.ico$\",0"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; Refresh the Windows icon cache so the taskbar, Start menu and shortcuts show the current app icon after an update
  IfFileExists "$SYSDIR\ie4uinit.exe" 0 +2
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
  ; Scenario Writer and Yahibo Portal are separate apps (docs/suite-plan.md): the same program is copied as
  ; "Scenario Writer.exe" and "Yahibo Portal.exe", each runs in its own process with its own icon,
  ; its own Start menu shortcut and its own entry in Windows "Apps" (removing one runs "<exe> --remove-app").
  ; Also done for people who get this version through the auto-updater.
  CreateDirectory "$SMPROGRAMS\${SUITE_DIR}"
  Delete "$SMPROGRAMS\Scenario Writer.lnk"
  Delete "$SMPROGRAMS\Yahibo Portal.lnk"
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  ReadRegStr $0 HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts"
  ReadRegStr $1 HKCU "Software\Yahibo\Suite" "NoScenario"
  ${If} $1 != "1"
    !insertmacro SUITE_APP "Scenario Writer" "scenario" "jp.yahibo.scenario-writer"
  ${EndIf}
  ReadRegStr $1 HKCU "Software\Yahibo\Suite" "NoPortal"
  ${If} $1 != "1"
    !insertmacro SUITE_APP "Yahibo Portal" "portal" "jp.yahibo.portal"
  ${EndIf}
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts" "1"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM "Scenario Writer.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Portal.exe"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove Scenario Writer and Yahibo Portal too (not when updating)
  ${If} $UpdateMode <> 1
    Delete "$INSTDIR\Scenario Writer.exe"
    Delete "$INSTDIR\Yahibo Portal.exe"
    Delete "$SMPROGRAMS\Scenario Writer.lnk"
    Delete "$SMPROGRAMS\Yahibo Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Scenario Writer.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Yahibo Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk"
    RMDir "$SMPROGRAMS\${SUITE_DIR}"
    Delete "$DESKTOP\Scenario Writer.lnk"
    Delete "$DESKTOP\Yahibo Portal.lnk"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\jp.yahibo.scenario-writer"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\jp.yahibo.portal"
    DeleteRegKey HKCU "Software\Yahibo\Suite"
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
