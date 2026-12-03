; CrimeCode NSIS hooks for electron-builder packaging.
;
; The shipping Windows installer is installer/CrimeCode-Setup.iss (Inno Setup).
; This include is the electron-builder path used by `bun --cwd packages/desktop pack`.
; Keep custom NSIS macros here when the electron-builder target needs them.

!macro customInstall
!macroend

!macro customUnInstall
!macroend
