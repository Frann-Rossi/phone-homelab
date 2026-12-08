# Alterna la salida de audio entre auriculares y parlantes.
# AJUSTAR: reemplazar los dos GUID de abajo por los de tus dispositivos:
#   Get-PnpDevice -Class AudioEndpoint -Status OK | Select FriendlyName, InstanceId
#   (el GUID es la ultima parte del InstanceId, entre llaves)
# Alterna la salida de audio predeterminada entre auriculares (auriculares) y parlantes (parlantes).
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid iid, int clsCtx, IntPtr p, out IntPtr iface);
    int OpenPropertyStore(int access, out IntPtr store);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}
[ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig {
    int GetMixFormat(IntPtr a, IntPtr b);
    int GetDeviceFormat(IntPtr a, int b, IntPtr c);
    int ResetDeviceFormat(IntPtr a);
    int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);
    int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d);
    int SetProcessingPeriod(IntPtr a, IntPtr b);
    int GetShareMode(IntPtr a, IntPtr b);
    int SetShareMode(IntPtr a, IntPtr b);
    int GetPropertyValue(IntPtr a, int b, IntPtr c, IntPtr d);
    int SetPropertyValue(IntPtr a, int b, IntPtr c, IntPtr d);
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
    int SetEndpointVisibility(IntPtr a, int b);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }
[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class PolicyConfigCom { }

public static class AudioSwitch {
    public static string GetDefault() {
        var e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
        IMMDevice d; e.GetDefaultAudioEndpoint(0, 1, out d);
        string id; d.GetId(out id); return id;
    }
    public static void SetDefault(string id) {
        var p = (IPolicyConfig)new PolicyConfigCom();
        for (int role = 0; role < 3; role++) p.SetDefaultEndpoint(id, role);
    }
}
'@

$auriculares = '{0.0.0.00000000}.{GUID-DE-TUS-AURICULARES}'
$parlantes   = '{0.0.0.00000000}.{GUID-DE-TUS-PARLANTES}'

$actual = [AudioSwitch]::GetDefault()
$destino = if ($actual -like "*$($auriculares.Split('.')[-1])*") { $parlantes } else { $auriculares }
$ids = (Get-PnpDevice -Class AudioEndpoint -Status OK).InstanceId
if (-not ($ids | Where-Object { $_ -like "*$($destino.Split('.')[-1].Trim('{}'))*" })) { $destino = $parlantes }  # si no hay auriculares, parlantes
[AudioSwitch]::SetDefault($destino)
if ($destino -eq $auriculares) { "Salida: auriculares" } else { "Salida: parlantes" }
