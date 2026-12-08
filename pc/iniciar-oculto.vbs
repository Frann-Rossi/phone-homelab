' Arranca el bot sin mostrar ventana. Copiar a la carpeta de Inicio de Windows (shell:startup).
' Ajustar la ruta de node.exe si no esta en el PATH.
Set sh = CreateObject("Wscript.Shell")
botDir = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\tools\pc-opencode-bot"
sh.Run "node.exe """ & botDir & "\bot.js""", 0, False
