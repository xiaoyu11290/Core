!macro customInstall
  ; Offline Dev builds have no differential updates. Discard only their updater's extra installer.
  !if "${APP_ID}" == "io.coreworkbench.desktop.dev"
    !ifdef APP_INSTALLER_STORE_FILE
      SetShellVarContext current
      ${If} "$EXEPATH" != "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
        Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
        RMDir "$LOCALAPPDATA\core-dev-updater"
        ClearErrors
      ${EndIf}
      ${If} $installMode == "all"
        SetShellVarContext all
      ${EndIf}
    !endif
  !endif
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    ${IfNot} ${FileExists} "$newStartMenuLink"
      !insertmacro createMenuDirectory
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${EndIf}
  !endif
!macroend
