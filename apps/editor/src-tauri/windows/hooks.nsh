; Matsuko Editor installer hooks (tauri.conf.json: bundle.windows.nsis.installerHooks)
; Give .matsuko project files their own document icon instead of the app icon.
; The file class names must match bundle.fileAssociations[].name ("Matsuko Editor Project", "Scenario Writer Project").
; .swdx (Scenario Writer projects) gets scenario-document.ico.
!define SUITE_DIR "Matsuko Editor"

; Give a shortcut an app ID, the same one the app sets for itself (apps.rs), so the taskbar keeps the 3 apps apart.
; Same as SetLnkAppUserModelId in the Tauri installer, with the ID as an argument. Uses $0-$5.
!macro SUITE_LNK_ID LNK ID
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("${LNK}", ${STGM_READWRITE})'
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
      ${If} $2 P<> 0
        System::Call 'Oleaut32::SysAllocString(w "${ID}") i.r3'
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
        System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_BSTR},,&i4 $3)p.r5'
        ${IPropertyStore::SetValue} $2 '($4,$5)'
        System::Call 'Oleaut32::SysFreeString($3)'
        System::Free $4
        System::Free $5
        ${IPropertyStore::Commit} $2 ""
        ${IUnknown::Release} $2 ""
        ${IPersistFile::Save} $1 '("${LNK}",1)'
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
!macroend

; One separate app: its program, shortcuts and entry in Windows "Apps"
; $R8 = "1" when the desktop shortcuts were made before (people may have deleted them)
!macro SUITE_APP NAME ICON ID
  CopyFiles /SILENT "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${NAME}.exe"
  CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\${NAME}.lnk" "$INSTDIR\${NAME}.exe" "" "$INSTDIR\icons\${ICON}.ico" 0
  !insertmacro SUITE_LNK_ID "$SMPROGRAMS\${SUITE_DIR}\${NAME}.lnk" "${ID}"
  ${If} $R8 != "1"
  ${OrIf} ${FileExists} "$DESKTOP\${NAME}.lnk"
    CreateShortcut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${NAME}.exe" "" "$INSTDIR\icons\${ICON}.ico" 0
    !insertmacro SUITE_LNK_ID "$DESKTOP\${NAME}.lnk" "${ID}"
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
  nsExec::Exec 'taskkill /F /IM "Yahibo Studio Portal.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Portal.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Media Browser.exe"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Matsuko Editor Project\DefaultIcon" "" "$\"$INSTDIR\document.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\Scenario Writer Project\DefaultIcon" "" "$\"$INSTDIR\scenario-document.ico$\",0"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; Refresh the Windows icon cache so the taskbar, Start menu and shortcuts show the current app icon after an update
  IfFileExists "$SYSDIR\ie4uinit.exe" 0 +2
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
  ; Scenario Writer and Yahibo Studio Portal are separate apps (docs/suite-plan.md): the same program is copied as
  ; "Scenario Writer.exe" and "Yahibo Studio Portal.exe", each runs in its own process with its own icon,
  ; its own Start menu shortcut and its own entry in Windows "Apps" (removing one runs "<exe> --remove-app").
  ; Also done for people who get this version through the auto-updater.
  CreateDirectory "$SMPROGRAMS\${SUITE_DIR}"
  Delete "$SMPROGRAMS\Scenario Writer.lnk"
  Delete "$SMPROGRAMS\Yahibo Portal.lnk"
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
  ; The installer makes this one with its app ID; make it only when it is missing
  ${IfNot} ${FileExists} "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk"
    CreateShortcut "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk"
  ${EndIf}
  ReadRegStr $R8 HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts"
  ReadRegStr $R9 HKCU "Software\Yahibo\Suite" "NoScenario"
  ${If} $R9 != "1"
    !insertmacro SUITE_APP "Scenario Writer" "scenario" "jp.yahibo.scenario-writer"
  ${EndIf}
  ; Yahibo Portal was renamed to Yahibo Studio Portal: remove the old program and shortcuts.
  ; Keep the desktop shortcut if there was one ($R8 is used only by the SUITE_APP below)
  Delete "$INSTDIR\Yahibo Portal.exe"
  Delete "$SMPROGRAMS\${SUITE_DIR}\Yahibo Portal.lnk"
  ${If} ${FileExists} "$DESKTOP\Yahibo Portal.lnk"
    Delete "$DESKTOP\Yahibo Portal.lnk"
    StrCpy $R8 ""
  ${EndIf}
  ReadRegStr $R9 HKCU "Software\Yahibo\Suite" "NoPortal"
  ${If} $R9 != "1"
    !insertmacro SUITE_APP "Yahibo Studio Portal" "portal" "jp.yahibo.portal"
  ${EndIf}
  ; Yahibo Media Browser (docs/media-browser-plan.md MB3)
  ReadRegStr $R9 HKCU "Software\Yahibo\Suite" "NoMedia"
  ${If} $R9 != "1"
    !insertmacro SUITE_APP "Yahibo Media Browser" "media" "jp.yahibo.media-browser"
  ${EndIf}
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts" "1"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM "Scenario Writer.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Studio Portal.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Portal.exe"'
  nsExec::Exec 'taskkill /F /IM "Yahibo Media Browser.exe"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove Scenario Writer and Yahibo Studio Portal too (not when updating). The old name Yahibo Portal too
  ${If} $UpdateMode <> 1
    Delete "$INSTDIR\Scenario Writer.exe"
    Delete "$INSTDIR\Yahibo Studio Portal.exe"
    Delete "$INSTDIR\Yahibo Portal.exe"
    Delete "$INSTDIR\Yahibo Media Browser.exe"
    Delete "$SMPROGRAMS\Scenario Writer.lnk"
    Delete "$SMPROGRAMS\Yahibo Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Scenario Writer.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Yahibo Studio Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Yahibo Portal.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\Yahibo Media Browser.lnk"
    Delete "$SMPROGRAMS\${SUITE_DIR}\${PRODUCTNAME}.lnk"
    RMDir "$SMPROGRAMS\${SUITE_DIR}"
    Delete "$DESKTOP\Scenario Writer.lnk"
    Delete "$DESKTOP\Yahibo Studio Portal.lnk"
    Delete "$DESKTOP\Yahibo Portal.lnk"
    Delete "$DESKTOP\Yahibo Media Browser.lnk"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\jp.yahibo.scenario-writer"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\jp.yahibo.portal"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\jp.yahibo.media-browser"
    DeleteRegKey HKCU "Software\Yahibo\Suite"
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "SuiteShortcuts"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
