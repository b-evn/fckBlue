; Registers fckBlue as an app that can open PDFs, so Settings can offer it as
; the default when you choose it there. fckBlue never makes itself the default:
; Windows does not let apps do that, and fckBlue would not anyway.

!macro customInstall
  WriteRegStr HKCU "Software\Classes\fckBlue.pdf" "" "PDF Document"
  WriteRegStr HKCU "Software\Classes\fckBlue.pdf\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\fckBlue.pdf\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\fckBlue\Capabilities" "ApplicationName" "fckBlue"
  WriteRegStr HKCU "Software\fckBlue\Capabilities" "ApplicationDescription" "Reads PDFs at night, photos kept as they are"
  WriteRegStr HKCU "Software\fckBlue\Capabilities\FileAssociations" ".pdf" "fckBlue.pdf"
  WriteRegStr HKCU "Software\RegisteredApplications" "fckBlue" "Software\fckBlue\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "fckBlue"
  DeleteRegKey HKCU "Software\fckBlue\Capabilities"
  DeleteRegKey HKCU "Software\Classes\fckBlue.pdf"
!macroend
