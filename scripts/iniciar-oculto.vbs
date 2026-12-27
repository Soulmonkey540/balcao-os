Option Explicit

Dim fso, shell, raiz, nodeExe, mainJs, cmd, exitCode

Set fso = CreateObject("Scripting.FileSystemObject")
raiz = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = fso.BuildPath(raiz, "runtime\node.exe")
mainJs = fso.BuildPath(raiz, "app\dist\main.js")

If Not fso.FileExists(nodeExe) Or Not fso.FileExists(mainJs) Then
  WScript.Quit 1
End If

Set shell = CreateObject("WScript.Shell")
shell.Environment("PROCESS")("BALCAO_DATA_DIR") = fso.BuildPath(raiz, "data")
shell.CurrentDirectory = fso.BuildPath(raiz, "app")

cmd = """" & nodeExe & """ """ & mainJs & """"
exitCode = shell.Run(cmd, 0, True)
WScript.Quit exitCode
