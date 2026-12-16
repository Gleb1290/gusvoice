!include "${__FILEDIR__}\installer-hooks.nsh"

; #240. Старый клиент мог запустить два тихих установщика одной версии.
; Этот хук выполняется ДО CheckIfAppIsRunning. Дубль должен выйти до того,
; как сможет закрыть уже обновившийся клиент или повторно вызвать /R.
!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
    Push $0
    Push $1
    ; Дескриптор намеренно остаётся открыт до выхода NSIS, включая .onInstSuccess.
    System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\${BUNDLEID}-update") p .r0 ?e'
    Pop $1
    ${If} $0 = 0
      SetErrorLevel 1
      Quit
    ${EndIf}
    ${If} $1 = 183 ; ERROR_ALREADY_EXISTS
      Quit
    ${EndIf}
    ; Второй установщик мог прийти и после завершения первого. Для ручной
    ; переустановки без /UPDATE проверка не применяется.
    ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${If} $0 == "${VERSION}"
    ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      Quit
    ${EndIf}
    Pop $1
    Pop $0
  ${EndIf}
!macroend
