; Matsuko Editor installer hooks (tauri.conf.json: bundle.windows.nsis.installerHooks)
; Give .matsuko project files their own document icon instead of the app icon.
; The file class name must match bundle.fileAssociations[0].name ("Matsuko Editor Project").
!define SUITE_DIR "Matsuko Editor"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Matsuko Editor Project\DefaultIcon" "" "$\"$INSTDIR\document.ico$\",0"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; Refresh the Windows icon cache so the taskbar, Start menu and shortcuts show the current app icon after an update
  IfFileExists "$SYSDIR\ie4uinit.exe" 0 +2
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
  ; Scenario Writer and Yahibo Portal run from the same exe with --app (docs/suite-plan.md, stage S2).
  ; All three apps go in one Start menu folder (tauri.conf.json: nsis.startMenuFolder = "${SUITE_DIR}").
  ; Also done for people who get this version through the auto-updater: move the old shortcuts into the folder.
  CreateDirectory "$SMPROGRAMS\${SUITE_DIR}"
  Delete "$SMPROGRAMS\Scenario Writer.lnk"
  Delete "$SMPROGRAMS\Yahibo Portal.lnk"
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\Scenario Writer.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--app=scenario" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\Yahibo Portal.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--app=portal" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  ; Desktop shortcuts only once (people may delete them)
  ReadRegStr $0 HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts"
  ${If} $0 != "1"
    CreateShortcut "$DESKTOP\Scenario Writer.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--app=scenario" "$INSTDIR\${MAINBINARYNAME}.exe" 0
    CreateShortcut "$DESKTOP\Yahibo Portal.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--app=portal" "$INSTDIR\${MAINBINARYNAME}.exe" 0
    WriteRegStr HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts" "1"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove the Scenario Writer and Yahibo Portal shortcuts (not when updating)
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\Scenario Writer.lnk"
    Delete "$SMPROGRAMS\Yahibo Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Scenario Writer.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Yahibo Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk"
    RMDir "$SMPROGRAMS\${SUITE_DIR}"
    Delete "$DESKTOP\Scenario Writer.lnk"
    Delete "$DESKTOP\Yahibo Portal.lnk"
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts"
  ${EndIf}
!macroend
