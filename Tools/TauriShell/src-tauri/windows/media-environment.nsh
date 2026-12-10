!include nsDialogs.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include TextFunc.nsh

!ifndef MEDIA_RUNTIME_LOCATION_FILE
  !define MEDIA_RUNTIME_LOCATION_FILE "$LOCALAPPDATA\io.github.ainiee-next.desktop\media-runtime-root.txt"
!endif

Var MediaRuntimeDialog
Var MediaRuntimeInput
Var MediaRuntimeRoot
Var MediaRuntimeLoaded
Var MediaRuntimeValid

LangString MediaRuntimeTitle 1033 "Media environment location"
LangString MediaRuntimeTitle 2052 "媒体环境位置"
LangString MediaRuntimeSubtitle 1033 "Choose where Python and inference backends will be prepared."
LangString MediaRuntimeSubtitle 2052 "选择 Python 与推理后端的准备位置。"
LangString MediaRuntimeHint 1033 "You can choose a separate drive. Leave empty to use the default location. Existing environments will not be moved or deleted. You can change this later in Environment and Models."
LangString MediaRuntimeHint 2052 "可以选择其他磁盘，留空使用默认位置。已有环境不会被移动或删除，安装后仍可在“环境与模型”中修改。"
LangString MediaRuntimeBrowse 1033 "Browse..."
LangString MediaRuntimeBrowse 2052 "浏览…"
LangString MediaRuntimeDefault 1033 "Use default"
LangString MediaRuntimeDefault 2052 "使用默认位置"
LangString MediaRuntimeInvalid 1033 "Choose an absolute folder path, or leave it empty for the default location."
LangString MediaRuntimeInvalid 2052 "请选择绝对目录路径，或留空使用默认位置。"
LangString MediaRuntimeWriteFailed 1033 "The environment location could not be saved. Check the local application data folder permissions and try again."
LangString MediaRuntimeWriteFailed 2052 "无法保存环境位置。请检查本地应用数据目录的权限后重试。"

!macro NSIS_HOOK_PREFINISHPAGE
  Page custom MediaRuntimePage MediaRuntimeLeave

Function MediaRuntimeReadLocation
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  StrCpy $MediaRuntimeRoot ""
  ClearErrors
  FileOpen $0 "${MEDIA_RUNTIME_LOCATION_FILE}" r
  IfErrors read_done
  System::Call 'kernel32::GetFileSize(p r0, p 0) i .r1'
  ${If} $1 > 0
  ${AndIf} $1 <= 4096
    System::Alloc $1
    Pop $2
    ${If} $2 <> 0
      System::Call 'kernel32::ReadFile(p r0, p r2, i r1, *i .r3, p 0) i .r4'
      ${If} $4 <> 0
        System::Call 'kernel32::MultiByteToWideChar(i 65001, i 8, p r2, i r3, w .r4, i ${NSIS_MAX_STRLEN}) i .r1'
        ${If} $1 > 0
          StrCpy $MediaRuntimeRoot $4
          ${TrimNewLines} $MediaRuntimeRoot $MediaRuntimeRoot
          IntFmt $1 "%c" 0xFEFF
          StrCpy $3 $MediaRuntimeRoot 1
          ${If} $3 == $1
            StrCpy $MediaRuntimeRoot $MediaRuntimeRoot "" 1
          ${EndIf}
        ${EndIf}
      ${EndIf}
      System::Free $2
    ${EndIf}
  ${EndIf}
  FileClose $0
  read_done:
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function MediaRuntimePage
  IfSilent 0 +2
    Abort
  ${If} $PassiveMode == 1
  ${OrIf} $UpdateMode == 1
    Abort
  ${EndIf}
  ${If} $MediaRuntimeLoaded != 1
    Call MediaRuntimeReadLocation
    StrCpy $MediaRuntimeLoaded 1
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(MediaRuntimeTitle)" "$(MediaRuntimeSubtitle)"
  nsDialogs::Create 1018
  Pop $MediaRuntimeDialog
  ${If} $MediaRuntimeDialog == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 45u "$(MediaRuntimeHint)"
  Pop $0
  ${NSD_CreateDirRequest} 0 56u 76% 13u "$MediaRuntimeRoot"
  Pop $MediaRuntimeInput
  ${NSD_CreateBrowseButton} 79% 54u 21% 17u "$(MediaRuntimeBrowse)"
  Pop $0
  ${NSD_OnClick} $0 MediaRuntimeBrowse
  ${NSD_CreateButton} 0 80u 45% 17u "$(MediaRuntimeDefault)"
  Pop $0
  ${NSD_OnClick} $0 MediaRuntimeDefault
  nsDialogs::Show
FunctionEnd

Function MediaRuntimeBrowse
  Pop $0
  nsDialogs::SelectFolderDialog "$(MediaRuntimeTitle)" "$MediaRuntimeRoot"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $MediaRuntimeInput $0
  ${EndIf}
FunctionEnd

Function MediaRuntimeDefault
  Pop $0
  ${NSD_SetText} $MediaRuntimeInput ""
FunctionEnd

Function MediaRuntimeWriteLocation
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  StrCpy $5 0
  ${GetParent} "${MEDIA_RUNTIME_LOCATION_FILE}" $4
  CreateDirectory "$4"
  ClearErrors
  FileOpen $0 "${MEDIA_RUNTIME_LOCATION_FILE}.installing" w
  IfErrors write_done
  StrCpy $1 "$MediaRuntimeRoot$\r$\n"
  System::Call 'kernel32::WideCharToMultiByte(i 65001, i 0, w r1, i -1, p 0, i 0, p 0, p 0) i .r2'
  ${If} $2 > 0
    System::Alloc $2
    Pop $3
    ${If} $3 <> 0
      System::Call 'kernel32::WideCharToMultiByte(i 65001, i 0, w r1, i -1, p r3, i r2, p 0, p 0) i .r4'
      ${If} $4 == $2
        IntOp $2 $2 - 1
        System::Call 'kernel32::WriteFile(p r0, p r3, i r2, *i .r4, p 0) i .r1'
        ${If} $1 <> 0
        ${AndIf} $4 == $2
          System::Call 'kernel32::FlushFileBuffers(p r0)'
          StrCpy $5 1
        ${EndIf}
      ${EndIf}
      System::Free $3
    ${EndIf}
  ${EndIf}
  FileClose $0
  ${If} $5 == 1
    System::Call 'kernel32::MoveFileExW(w "${MEDIA_RUNTIME_LOCATION_FILE}.installing", w "${MEDIA_RUNTIME_LOCATION_FILE}", i 9) i .r5'
  ${EndIf}
  ${If} $5 == 0
    Delete "${MEDIA_RUNTIME_LOCATION_FILE}.installing"
  ${EndIf}
  write_done:
  StrCpy $MediaRuntimeLoaded $5
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function MediaRuntimeValidateLocation
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  StrCpy $MediaRuntimeValid 0
  StrCmp $MediaRuntimeRoot "" media_location_valid
  StrCpy $0 $MediaRuntimeRoot 4
  StrCmp $0 "\\.\" media_location_invalid
  StrCmp $0 "//./" media_location_invalid
  StrCpy $0 0
  media_validate_character:
    StrCpy $1 $MediaRuntimeRoot 1 $0
    StrCmp $1 "" media_characters_valid
    StrCmp $1 '$\"' media_location_invalid
    StrCmp $1 "<" media_location_invalid
    StrCmp $1 ">" media_location_invalid
    StrCmp $1 "|" media_location_invalid
    StrCmp $1 "?" media_location_invalid
    StrCmp $1 "*" media_location_invalid
    System::Call '*(&t2 r1) p .r2'
    StrCmp $2 0 media_location_invalid
    System::Call '*$2(&i2 .r3)'
    System::Free $2
    IntOp $3 $3 & 0xFFFF
    ${If} $3 < 32
      Goto media_location_invalid
    ${EndIf}
    StrCmp $1 ":" 0 media_character_valid
    ${If} $0 != 1
      Goto media_location_invalid
    ${EndIf}
    System::Call 'shlwapi::PathGetDriveNumberW(w "$MediaRuntimeRoot") i .r2'
    ${If} $2 < 0
      Goto media_location_invalid
    ${EndIf}
  media_character_valid:
    IntOp $0 $0 + 1
    Goto media_validate_character
  media_characters_valid:
    System::Call 'shlwapi::PathIsRelativeW(w "$MediaRuntimeRoot") i .r0'
    ${If} $0 <> 0
      Goto media_location_invalid
    ${EndIf}
    ; Win32 normalization also supports directories that have not been created yet.
    System::Call 'kernel32::GetFullPathNameW(w "$MediaRuntimeRoot", i ${NSIS_MAX_STRLEN}, w .r1, p 0) i .r0'
    ${If} $0 == 0
    ${OrIf} $0 >= ${NSIS_MAX_STRLEN}
      Goto media_location_invalid
    ${EndIf}
    StrCpy $MediaRuntimeRoot $1
    StrCpy $0 $MediaRuntimeRoot 4
    StrCmp $0 "\\.\" media_location_invalid
    System::Call 'kernel32::GetFileAttributesW(w "$MediaRuntimeRoot") i .r0'
    ${If} $0 != -1
      IntOp $0 $0 & 16
      ${If} $0 == 0
        Goto media_location_invalid
      ${EndIf}
    ${EndIf}
    StrCpy $0 $MediaRuntimeRoot 2
    StrCmp $0 "\\" media_location_valid
    StrCpy $0 $MediaRuntimeRoot
  media_component:
    ${GetFileName} "$0" $1
    StrCpy $2 0
    StrCpy $3 ""
  media_component_base:
    StrCpy $4 $1 1 $2
    StrCmp $4 "" media_component_trim
    StrCmp $4 "." media_component_trim
    StrCpy $3 "$3$4"
    IntOp $2 $2 + 1
    Goto media_component_base
  media_component_trim:
    StrCpy $4 $3 1 -1
    StrCmp $4 " " 0 media_component_check
    StrCpy $3 $3 -1
    Goto media_component_trim
  media_component_check:
    StrCmp $3 "CON" media_location_invalid
    StrCmp $3 "PRN" media_location_invalid
    StrCmp $3 "AUX" media_location_invalid
    StrCmp $3 "NUL" media_location_invalid
    StrCmp $3 "CONIN$$" media_location_invalid
    StrCmp $3 "CONOUT$$" media_location_invalid
    StrLen $2 $3
    StrCmp $2 4 0 media_component_parent
    StrCpy $4 $3 3
    StrCmp $4 "COM" media_component_number
    StrCmp $4 "LPT" 0 media_component_parent
  media_component_number:
    StrCpy $4 $3 1 3
    StrCmp $4 "¹" media_location_invalid
    StrCmp $4 "²" media_location_invalid
    StrCmp $4 "³" media_location_invalid
    ${If} $4 >= 1
    ${AndIf} $4 <= 9
      Goto media_location_invalid
    ${EndIf}
  media_component_parent:
    ${GetParent} "$0" $1
    StrCmp $1 "" media_location_valid
    StrCmp $1 $0 media_location_valid
    StrCpy $0 $1
    Goto media_component
  media_location_valid:
    StrCpy $MediaRuntimeValid 1
  media_location_invalid:
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
FunctionEnd

Function MediaRuntimeLeave
  ${NSD_GetText} $MediaRuntimeInput $MediaRuntimeRoot
  Call MediaRuntimeValidateLocation
  ${If} $MediaRuntimeValid != 1
    MessageBox MB_ICONEXCLAMATION "$(MediaRuntimeInvalid)"
    Abort
  ${EndIf}
  Call MediaRuntimeWriteLocation
  ${If} $MediaRuntimeLoaded != 1
    MessageBox MB_ICONSTOP "$(MediaRuntimeWriteFailed)"
    Abort
  ${EndIf}
FunctionEnd

!macroend
