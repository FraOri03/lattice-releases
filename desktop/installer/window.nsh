; The window of Lattice's installer, and its three pages (47.13).
;
; NSIS puts a page inside a frame with a header, a line and three buttons. Here the
; frame is a window of another size: the picture of the eleven tools on the left, the
; page on the right, and buttons of our own. NSIS's own are hidden and not gone: Enter
; still presses the next one, and the pages press it too.
;
; Measures are for a screen at 100%, and `At` brings them to the one the window is on.

!define WINDOW_WIDTH 720
!define WINDOW_HEIGHT 440
!define PANEL_WIDTH 300
; the page, and the margin inside it
!define PAGE_WIDTH 420
!define MARGIN 40
!define TEXT_WIDTH 340

!define PAPER FFFFFF
!define INK 141218
!define SOFT 55515F
!define COBALT 2B47FF

!define BITMAPS "${TAURIDIR}\target\installer"

; Tauri's language files name it, and the page that filled it is not here
Var ExistingVersionKind

Var WantsDesktopIcon
Var JustClose

Var Dpi
Var Inner
Var FontTitle
Var FontText
Var FontStrong
Var PathLabel
Var DesktopBox
Var ButtonText
; what `At` answers
Var X
Var Y
Var W
Var H

!macro At x y w h
  ${ScaleToDpi} ${x} $Dpi $X
  ${ScaleToDpi} ${y} $Dpi $Y
  ${ScaleToDpi} ${w} $Dpi $W
  ${ScaleToDpi} ${h} $Dpi $H
!macroend
!define At "!insertmacro At"

; A font in pixels: points would follow the first screen, and not the one the window is on
!macro Font out size weight
  ${ScaleToDpi} ${size} $Dpi $0
  System::Call 'gdi32::CreateFontW(i -$0, i 0, i 0, i 0, i ${weight}, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, w "Segoe UI") p .s'
  Pop ${out}
!macroend

!macro Hide id
  GetDlgItem $0 $HWNDPARENT ${id}
  ShowWindow $0 ${SW_HIDE}
!macroend

!define /ifndef SS_NOPREFIX 0x80
!define /ifndef SWP_PLACE 0x14 ; no order, no activation

Function LookOfWindow
  System::Call "user32::GetDpiForWindow(p $HWNDPARENT) i .s"
  Pop $Dpi

  !insertmacro Font $FontTitle 30 600
  !insertmacro Font $FontText 15 400
  !insertmacro Font $FontStrong 15 600

  ; the frame Windows draws around is what the window has more than its inside
  System::Call '*(i, i, i, i) p .r9'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r9)'
  System::Call '*$9(i .r1, i .r2, i .r3, i .r4)'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r9)'
  System::Call '*$9(i, i, i .r5, i .r6)'
  System::Free $9
  ${At} 0 0 ${WINDOW_WIDTH} ${WINDOW_HEIGHT}
  IntOp $7 $3 - $1
  IntOp $8 $4 - $2
  IntOp $5 $7 - $5
  IntOp $6 $8 - $6
  IntOp $5 $5 + $W
  IntOp $6 $6 + $H
  ; where it was centred, it still is
  IntOp $7 $7 - $5
  IntOp $7 $7 / 2
  IntOp $1 $1 + $7
  IntOp $8 $8 - $6
  IntOp $8 $8 / 2
  IntOp $2 $2 + $8
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r2, i r5, i r6, i ${SWP_PLACE})'

  ; the title bar takes the colour of the page (Windows 11; the others do not know the question)
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 35, *i 0xFFFFFF, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 36, *i 0x181214, i 4)'
  SetCtlColors $HWNDPARENT ${INK} ${PAPER}

  ; the header, the lines, the small print and the three buttons
  !insertmacro Hide 1
  !insertmacro Hide 2
  ; NSIS shows this one again at every page: it goes where nobody sees it
  GetDlgItem $0 $HWNDPARENT 3
  System::Call 'user32::SetWindowPos(p r0, p 0, i -4000, i 0, i 0, i 0, i ${SWP_PLACE})'
  !insertmacro Hide 1028
  !insertmacro Hide 1034
  !insertmacro Hide 1035
  !insertmacro Hide 1036
  !insertmacro Hide 1037
  !insertmacro Hide 1038
  !insertmacro Hide 1039
  !insertmacro Hide 1045
  !insertmacro Hide 1256

  ; a page is put where this one is
  GetDlgItem $0 $HWNDPARENT 1018
  ${At} ${PANEL_WIDTH} 0 ${PAGE_WIDTH} ${WINDOW_HEIGHT}
  System::Call 'user32::SetWindowPos(p r0, p 0, i $X, i $Y, i $W, i $H, i ${SWP_PLACE})'

  InitPluginsDir
  ${If} $Dpi <= 96
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-100.bmp"
  ${ElseIf} $Dpi <= 120
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-125.bmp"
  ${ElseIf} $Dpi <= 144
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-150.bmp"
  ${ElseIf} $Dpi <= 168
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-175.bmp"
  ${ElseIf} $Dpi <= 192
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-200.bmp"
  ${ElseIf} $Dpi <= 240
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-250.bmp"
  ${Else}
    File "/oname=$PLUGINSDIR\panel.bmp" "${BITMAPS}\panel-300.bmp"
  ${EndIf}
  ${At} 0 0 ${PANEL_WIDTH} ${WINDOW_HEIGHT}
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${SS_BITMAP}, i 0, i 0, i $W, i $H, p $HWNDPARENT, p 0, p 0, p 0) p .r1'
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\panel.bmp", i ${IMAGE_BITMAP}, i $W, i $H, i ${LR_LOADFROMFILE}) p .r2'
  SendMessage $1 ${STM_SETIMAGE} ${IMAGE_BITMAP} $2
FunctionEnd
!define MUI_CUSTOMFUNCTION_GUIINIT LookOfWindow

; Words on the page, at the place `At` gave. Not a label of nsDialogs': those are
; see-through, and stay blank when the page is painted over them
!macro Words text font colour
  nsDialogs::CreateControl STATIC ${DEFAULT_STYLES}|${SS_NOTIFY}|${SS_NOPREFIX} 0 $X $Y $W $H "${text}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} ${font} 1
  SetCtlColors $0 ${colour} ${PAPER}
!macroend

; How large words are in the strong font: $6 by $7
!macro Measure text
  System::Call 'user32::GetDC(p $HWNDPARENT) p .r2'
  System::Call 'gdi32::SelectObject(p r2, p $FontStrong) p .r3'
  StrLen $4 "${text}"
  System::Call '*(i, i) p .r5'
  System::Call 'gdi32::GetTextExtentPoint32W(p r2, w "${text}", i r4, p r5)'
  System::Call '*$5(i .r6, i .r7)'
  System::Free $5
  System::Call 'gdi32::SelectObject(p r2, p r3)'
  System::Call 'user32::ReleaseDC(p $HWNDPARENT, p r2)'
  IntOp $6 $6 + 4 ; room for the keyboard's mark
!macroend

; The page's one button: a field of colour, and on it a link of NSIS's, which the
; keyboard reaches and a screen reader names.
!macro MainButton text does
  nsDialogs::CreateControl STATIC ${DEFAULT_STYLES}|${SS_NOTIFY} 0 $X $Y $W $H ""
  Pop $1
  SetCtlColors $1 ${PAPER} ${COBALT}
  ${NSD_OnClick} $1 ${does}
  !insertmacro Measure "${text}"
  IntOp $8 $W - $6
  IntOp $8 $8 / 2
  IntOp $8 $X + $8
  IntOp $9 $H - $7
  IntOp $9 $9 / 2
  IntOp $9 $Y + $9
  ${NSD_CreateLink} $8 $9 $6 $7 "${text}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $FontStrong 1
  SetCtlColors $0 ${PAPER} ${COBALT}
  ${NSD_OnClick} $0 ${does}
  System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x13)' ; over the colour
!macroend

; Words to press, against the right of the place `At` gave or (share = 2) in its middle
!macro SmallLink text share does
  !insertmacro Measure "${text}"
  IntOp $8 $W - $6
  IntOp $8 $8 / ${share}
  IntOp $8 $X + $8
  ${NSD_CreateLink} $8 $Y $6 $7 "${text}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $FontStrong 1
  SetCtlColors $0 ${COBALT} ${PAPER}
  ${NSD_OnClick} $0 ${does}
!macroend

!macro NewPage
  nsDialogs::Create 1018
  Pop $Inner
  SetCtlColors $Inner ${INK} ${PAPER}
  ; where the keyboard is shows from its first key, as in Windows' own windows
  SendMessage $HWNDPARENT 0x127 0x10001 0
!macroend

Function GoOn
  Pop $0
  SendMessage $HWNDPARENT ${WM_COMMAND} 1 0
FunctionEnd

; ---------- 1. What it is, where it goes ----------

Function StartPage
  ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
  !insertmacro NewPage

  ${At} ${MARGIN} 56 ${TEXT_WIDTH} 42
  !insertmacro Words "Lattice" $FontTitle ${INK}
  ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${If} $ExistingVersion == ""
    StrCpy $ButtonText "$(lookInstall)"
    ${At} ${MARGIN} 106 ${TEXT_WIDTH} 22
    !insertmacro Words "$(lookSubtitle)" $FontText ${INK}
    ${At} ${MARGIN} 138 ${TEXT_WIDTH} 44
    !insertmacro Words "$(lookForYou)" $FontText ${SOFT}
  ${Else}
    StrCpy $ButtonText "$(lookUpdate)"
    ${At} ${MARGIN} 106 ${TEXT_WIDTH} 66
    !insertmacro Words "$(lookUpdates)" $FontText ${INK}
  ${EndIf}

  ${At} ${MARGIN} 206 220 22
  !insertmacro Words "$(lookWhere)" $FontStrong ${INK}
  ; a Lattice that is there is replaced where it is: two of them would share one place in Windows' list
  ${If} $ExistingVersion == ""
    ${At} 260 206 120 22
    !insertmacro SmallLink "$(lookElsewhere)" 1 PickFolder
  ${EndIf}
  ${At} ${MARGIN} 230 ${TEXT_WIDTH} 22
  !insertmacro Words "$INSTDIR" $FontText ${SOFT}
  StrCpy $PathLabel $0
  ${NSD_AddStyle} $PathLabel 0x8000 ; a long one loses its middle

  ${At} ${MARGIN} 270 ${TEXT_WIDTH} 24
  ${NSD_CreateCheckbox} $X $Y $W $H "$(lookDesktop)"
  Pop $DesktopBox
  SendMessage $DesktopBox ${WM_SETFONT} $FontText 1
  SetCtlColors $DesktopBox ${INK} ${PAPER}
  ; who took the icon away does not find it again
  ${If} $ExistingVersion == ""
  ${OrIf} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    ${NSD_Check} $DesktopBox
  ${EndIf}

  ${At} ${MARGIN} 340 ${TEXT_WIDTH} 52
  !insertmacro MainButton $ButtonText GoOn
  ${NSD_SetFocus} $0
  nsDialogs::Show
FunctionEnd

Function PickFolder
  Pop $0
  nsDialogs::SelectFolderDialog "$(lookPick)" "$INSTDIR\.."
  Pop $0
  ${If} $0 == error
    Return
  ${EndIf}
  ; "D:\" has its stroke already
  StrCpy $1 $0 1 -1
  ${If} $1 == "\"
    StrCpy $0 $0 -1
  ${EndIf}
  StrLen $1 "\${PRODUCTNAME}"
  StrCpy $2 $0 "" -$1
  ${If} $2 != "\${PRODUCTNAME}"
    StrCpy $0 "$0\${PRODUCTNAME}"
  ${EndIf}
  StrCpy $INSTDIR $0
  ${NSD_SetText} $PathLabel $INSTDIR
FunctionEnd

Function StartPageLeave
  ${NSD_GetState} $DesktopBox $WantsDesktopIcon
  ; asked here, and not found out half way: the installer has no more rights than its user
  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    StrCpy $1 1
  ${Else}
    StrCpy $1 0
  ${EndIf}
  ClearErrors
  CreateDirectory $INSTDIR
  GetTempFileName $0 $INSTDIR
  ${If} ${Errors}
    ${If} $1 = 1
      RMDir $INSTDIR
    ${EndIf}
    MessageBox MB_ICONEXCLAMATION "$(lookNoWriting)"
    Abort
  ${EndIf}
  Delete $0
FunctionEnd

; ---------- 2. While it works ----------

!define /ifndef PBM_SETBARCOLOR 0x409
!define /ifndef PBM_SETBKCOLOR 0x2001

Function WorkPageShow
  FindWindow $Inner "#32770" "" $HWNDPARENT
  SetCtlColors $Inner ${INK} ${PAPER}

  ${At} ${MARGIN} 56 ${TEXT_WIDTH} 42
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "$(lookWorking)", i ${WS_CHILD}|${WS_VISIBLE}, i $X, i $Y, i $W, i $H, p $Inner, p 0, p 0, p 0) p .r0'
  SendMessage $0 ${WM_SETFONT} $FontTitle 1
  SetCtlColors $0 ${INK} ${PAPER}

  ; what it is doing, or why it stopped
  GetDlgItem $0 $Inner 1006
  ${At} ${MARGIN} 138 ${TEXT_WIDTH} 110
  System::Call 'user32::SetWindowPos(p r0, p 0, i $X, i $Y, i $W, i $H, i ${SWP_PLACE})'
  SendMessage $0 ${WM_SETFONT} $FontText 1
  SetCtlColors $0 ${SOFT} ${PAPER}

  ; a plain bar: Windows' own is green, and moves in its own way
  GetDlgItem $0 $Inner 1004
  ${At} ${MARGIN} 112 ${TEXT_WIDTH} 6
  System::Call 'uxtheme::SetWindowTheme(p r0, w " ", w " ")'
  System::Call 'user32::GetWindowLongW(p r0, i ${GWL_EXSTYLE}) i .r1'
  IntOp $1 $1 & 0xFFFDFEFF ; no edge, sunken or not
  System::Call 'user32::SetWindowLongW(p r0, i ${GWL_EXSTYLE}, i r1)'
  ${NSD_RemoveStyle} $0 ${WS_BORDER}
  SendMessage $0 ${PBM_SETBARCOLOR} 0 0xFF472B
  SendMessage $0 ${PBM_SETBKCOLOR} 0 0xEAE1E4
  System::Call 'user32::SetWindowPos(p r0, p 0, i $X, i $Y, i $W, i $H, i 0x34)'

  GetDlgItem $0 $Inner 1016
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $Inner 1027
  ShowWindow $0 ${SW_HIDE}

  ; asleep while it works: NSIS wakes it if something stops it
  ${If} $PassiveMode <> 1
    GetDlgItem $0 $HWNDPARENT 2
    ${At} 580 360 100 32
    System::Call 'user32::SetWindowPos(p r0, p 0, i $X, i $Y, i $W, i $H, i ${SWP_PLACE})'
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(lookClose)"
    ShowWindow $0 ${SW_SHOW}
  ${EndIf}
FunctionEnd

; ---------- 3. Done ----------

Function DonePage
  ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
  !insertmacro Hide 2
  !insertmacro NewPage
  ${At} ${MARGIN} 56 ${TEXT_WIDTH} 42
  !insertmacro Words "$(lookDone)" $FontTitle ${INK}
  ${At} ${MARGIN} 112 ${TEXT_WIDTH} 70
  !insertmacro Words "$(lookDoneMore)" $FontText ${SOFT}
  ${At} ${MARGIN} 318 ${TEXT_WIDTH} 52
  !insertmacro MainButton "$(lookOpen)" GoOn
  ${NSD_SetFocus} $0
  ${At} ${MARGIN} 386 ${TEXT_WIDTH} 22
  !insertmacro SmallLink "$(lookClose)" 2 CloseIt
  ; NSIS puts the title bar's X to sleep while it installs, and never wakes it
  GetDlgItem $0 $HWNDPARENT 2
  EnableWindow $0 1
  System::Call 'user32::GetSystemMenu(p $HWNDPARENT, i 0) p .r0'
  System::Call 'user32::EnableMenuItem(p r0, i 0xF060, i 0)'
  nsDialogs::Show
FunctionEnd

Function CloseIt
  StrCpy $JustClose 1
  Call GoOn
FunctionEnd

Function DonePageLeave
  ${If} $JustClose <> 1
    Call RunMainBinary
  ${EndIf}
FunctionEnd
