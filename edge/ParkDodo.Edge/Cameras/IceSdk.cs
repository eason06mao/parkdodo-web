using System.Runtime.InteropServices;

namespace ParkDodo.Edge.Cameras;

/// <summary>
/// ICE IPC SDK 中文版 V1.1.1（ice_ipcsdk.dll，Windows 32 位元，隨 ICE「車牌識別一體機客戶端」安裝）。
/// 南屯現場實測（2026-12-17）：英文版 V1.3.1.72 不論 64／32 位元都只連到相機 9117，收不到辨識結果；
/// 中文版 V1.1.1.101 會連 8200（evtp 辨識推送）並收到車牌。中文版只有 32 位元，所以本程式以 win-x86 發布。
/// 中文版沒有標頭檔，以下宣告由 DLL 匯出表、呼叫端反組譯與實車觸發測試確認。
/// DLL 與相依檔（avutil-52.dll、ice_decode.dll、swscale-2.dll、zlibwapi.dll、draw.dll 等）需放在程式同一資料夾，
/// 由廠商提供，不放進 Git。
/// </summary>
internal static unsafe class IceSdk
{
    private const string Dll = "ice_ipcsdk.dll";

    // 中文版回呼（__stdcall，21 個參數；實測車牌、顏色、全景圖與特寫圖 JPEG、抓拍時間〔Unix 秒〕正確）：
    // (void*, const char* ip, const char* number, const char* color, char* fullPic, ICE_U32 fullLen,
    //  char* platePic, ICE_U32 plateLen, short left, top, right, bottom, float confidence,
    //  ICE_U32 vehicleColor, plateType, vehicleDir, alarmType, serialNum, capTime, resultHigh, resultLow)
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    public delegate void OnPlate(IntPtr param, IntPtr ip, IntPtr number, IntPtr color, IntPtr fullPic, uint fullLen,
        IntPtr platePic, uint plateLen, short left, short top, short right, short bottom, float confidence,
        uint vehicleColor, uint plateType, uint vehicleDir, uint alarmType, uint serialNum, uint capTime, uint resultHigh, uint resultLow);

    // (void*, const char* ip, ICE_U32 type, ICE_U32 io1, io2, io3, io4)：與英文版相同（反組譯確認 7 個參數）
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    public delegate void OnIoEvent(IntPtr param, IntPtr ip, uint type, uint io1, uint io2, uint io3, uint io4);

    // 中文版只有 7 個參數（英文版多一個 handle）：(void*, const char* ip, ICE_U32 type(0 離線 1 上線 2 IO 變化), d1..d4)
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    public delegate void OnDeviceEvent(IntPtr param, IntPtr ip, uint type, uint d1, uint d2, uint d3, uint d4);

    // 匯出函式為 __cdecl（反組譯確認以 ret 結尾、不清堆疊）
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void ICE_IPCSDK_Init();
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void ICE_IPCSDK_Fini();
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern IntPtr ICE_IPCSDK_OpenDevice([MarshalAs(UnmanagedType.LPStr)] string ip);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void ICE_IPCSDK_Close(IntPtr h);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern uint ICE_IPCSDK_GetStatus(IntPtr h);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void ICE_IPCSDK_SetPlateCallback(IntPtr h, OnPlate cb, IntPtr param);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void ICE_IPCSDK_SetIOEventCallBack(IntPtr h, OnIoEvent cb, IntPtr param);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void ICE_IPCSDK_SetDeviceEventCallBack(IntPtr h, OnDeviceEvent cb, IntPtr param);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern uint ICE_IPCSDK_OpenGate(IntPtr h);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern uint ICE_IPCSDK_ControlAlarmOut(IntPtr h, uint index);
    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern uint ICE_IPCSDK_TransSerialPort(IntPtr h, byte* data, uint len);

    // 抓拍（即時影像快照）：用動態查詢，DLL 沒有這個函式時不會讓程式無法啟動。
    // 預期宣告（未在中文版確認）：ICE_U32 ICE_IPCSDK_Capture(ICE_HANDLE h, ICE_CHAR* pcPicData, ICE_U32 u32PicSize, ICE_U32* pu32PicLen)；成功回 1
    // 南屯目前用 RTSP 即時影像（liveSource=rtsp），不走這裡。
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    public delegate uint CaptureFn(IntPtr h, byte* buf, uint size, uint* len);
    private static readonly Lazy<CaptureFn?> CaptureLazy = new(() =>
    {
        try
        {
            var lib = NativeLibrary.Load(Dll, typeof(IceSdk).Assembly, null);
            return NativeLibrary.TryGetExport(lib, "ICE_IPCSDK_Capture", out var f) ? Marshal.GetDelegateForFunctionPointer<CaptureFn>(f) : null;
        }
        catch { return null; }
    });
    public static CaptureFn? Capture => CaptureLazy.Value;
}
