using System.Runtime.InteropServices;
using System.Text;
using ParkDodo.Edge.Util;

namespace ParkDodo.Edge.Cameras;

/// <summary>ICE 車牌辨識攝影機（透過廠商 SDK）。SDK 的回呼在 SDK 執行緒上，這裡只複製資料後丟給事件處理。</summary>
public sealed class IceCamera : ILaneCamera
{
    private static int _sdkRefs;
    private static readonly object SdkLock = new();
    private static readonly Encoding Gbk;

    private readonly string _ip;
    private IntPtr _h;
    private volatile bool _online;
    // 回呼委派要一直被參照，避免被 GC 回收後 SDK 呼叫到無效位址
    private readonly IceSdk.OnPlate _onPlate;
    private readonly IceSdk.OnIoEvent _onIo;
    private readonly IceSdk.OnDeviceEvent _onDevice;
    private readonly uint[] _io = new uint[4];

    static IceCamera()
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        Gbk = Encoding.GetEncoding("GBK");
    }

    private readonly bool _liveSnapshot;
    private bool _captureWarned;

    public IceCamera(string name, string ip, bool liveSnapshot = false)
    {
        _liveSnapshot = liveSnapshot;
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("ICE SDK 只支援 Windows。開發測試請用模擬模式（simulate: true）。");
        Name = name; _ip = ip;
        _onPlate = HandlePlate; _onIo = HandleIo; _onDevice = HandleDevice;
    }

    public string Name { get; }
    public bool Online => _online;
    public event Action<PlateRead>? PlateRead;
    public event Action<int, int>? IoChanged;
    public event Action<bool>? OnlineChanged;

    public void Start()
    {
        lock (SdkLock) { if (_sdkRefs++ == 0) IceSdk.ICE_IPCSDK_Init(); }
        // OpenDevice 不需要影像串流；SDK 會自動重連
        _h = IceSdk.ICE_IPCSDK_OpenDevice(_ip);
        if (_h == IntPtr.Zero) throw new InvalidOperationException($"無法連線相機 {_ip}");
        IceSdk.ICE_IPCSDK_SetPlateCallback(_h, _onPlate, IntPtr.Zero);
        IceSdk.ICE_IPCSDK_SetIOEventCallBack(_h, _onIo, IntPtr.Zero);
        IceSdk.ICE_IPCSDK_SetDeviceEventCallBack(_h, _onDevice, IntPtr.Zero);
        SetOnline(IceSdk.ICE_IPCSDK_GetStatus(_h) == 1);
        Log.Info($"相機 {Name}（{_ip}）已啟動，狀態：{(_online ? "連線" : "離線")}");
    }

    public bool OpenGate(int relayIndex)
    {
        if (_h == IntPtr.Zero) return false;
        var ok = relayIndex < 0 ? IceSdk.ICE_IPCSDK_OpenGate(_h) == 1 : IceSdk.ICE_IPCSDK_ControlAlarmOut(_h, (uint)relayIndex) == 1;
        if (!ok) Log.Warn($"相機 {Name} 開閘指令失敗");
        return ok;
    }

    /// <summary>即時影像快照：settings.json 的 liveSnapshot 打開、而且 SDK 有抓拍函式才會拍</summary>
    public unsafe byte[]? Snapshot()
    {
        if (!_liveSnapshot || _h == IntPtr.Zero || !_online) return null;
        var cap = IceSdk.Capture;
        if (cap is null)
        {
            if (!_captureWarned) { _captureWarned = true; Log.Warn($"相機 {Name}：SDK 沒有抓拍函式，後台即時影像無法顯示"); }
            return null;
        }
        var buf = new byte[2 * 1024 * 1024];
        uint len = 0;
        uint ok;
        fixed (byte* p = buf) ok = cap(_h, p, (uint)buf.Length, &len);
        if (ok != 1 || len < 100 || len > buf.Length) return null;
        return buf.AsSpan(0, (int)len).ToArray();
    }

    public unsafe bool SendRs485(byte[] data)
    {
        if (_h == IntPtr.Zero || data.Length == 0) return false;
        fixed (byte* p = data) return IceSdk.ICE_IPCSDK_TransSerialPort(_h, p, (uint)data.Length) == 1;
    }

    private void HandlePlate(IntPtr param, IntPtr ip, IntPtr number, IntPtr color, IntPtr fullPic, uint fullLen,
        IntPtr platePic, uint plateLen, short left, short top, short right, short bottom, float confidence,
        uint vehicleColor, uint plateType, uint vehicleDir, uint alarmType, uint serialNum, uint capTime, uint resultHigh, uint resultLow)
    {
        try
        {
            var plate = CString(number, 64);
            // 中文版的偽車牌走另一個回呼（SetFlasePlateCallback，本程式沒有註冊），這裡收到的都是一般辨識結果
            const bool falsePlate = false;
            // 信心值的單位尚未和廠商確認（南屯實測清楚車牌回 27.16）；照 0–100 換算，門檻由 settings.json 的 minConfidence 決定
            double conf = float.IsFinite(confidence) ? confidence : 0;
            if (conf > 1) conf /= 100.0;
            var at = capTime > 1_600_000_000 ? DateTimeOffset.FromUnixTimeSeconds(capTime).ToOffset(TimeSpan.FromHours(8)) : DateTimeOffset.Now;
            var plateJpeg = Copy(platePic, plateLen);
            var fullJpeg = Copy(fullPic, fullLen);
            int[]? rect = right > left && bottom > top && left >= 0 && top >= 0 ? new int[] { left, top, right, bottom } : null;
            ThreadPool.QueueUserWorkItem(_ => PlateRead?.Invoke(new PlateRead(plate, conf, at, plateJpeg, fullJpeg, falsePlate, rect)));
        }
        catch (Exception e) { Log.Error($"相機 {Name} 車牌資料解析失敗", e); }
    }

    private void HandleIo(IntPtr param, IntPtr ip, uint type, uint io1, uint io2, uint io3, uint io4)
    {
        if (type != 0) return;
        var now = new[] { io1, io2, io3, io4 };
        for (var i = 0; i < 4; i++)
        {
            if (now[i] == _io[i]) continue;
            _io[i] = now[i];
            var idx = i; var val = (int)now[i];
            ThreadPool.QueueUserWorkItem(_ => IoChanged?.Invoke(idx, val));
        }
    }

    // type：0 離線、1 上線、2 IO 變化（IO 由 HandleIo 處理，這裡略過）
    private void HandleDevice(IntPtr param, IntPtr ip, uint type, uint d1, uint d2, uint d3, uint d4)
    {
        if (type <= 1) SetOnline(type == 1);
    }

    private void SetOnline(bool v)
    {
        if (_online == v) return;
        _online = v;
        ThreadPool.QueueUserWorkItem(_ => OnlineChanged?.Invoke(v));
    }

    /// <summary>讀 SDK 給的 GBK 字串（最多 max 位元組，遇到 0 結束）</summary>
    private static string CString(IntPtr p, int max)
    {
        if (p == IntPtr.Zero) return "";
        var b = new byte[max];
        var n = 0;
        while (n < max) { var c = Marshal.ReadByte(p, n); if (c == 0) break; b[n++] = c; }
        return Gbk.GetString(b, 0, n).Trim();
    }

    private static byte[]? Copy(IntPtr p, uint len)
    {
        if (p == IntPtr.Zero || len == 0 || len > 4_000_000) return null;
        var b = new byte[len];
        Marshal.Copy(p, b, 0, (int)len);
        return b;
    }

    public void Dispose()
    {
        if (_h != IntPtr.Zero) { IceSdk.ICE_IPCSDK_Close(_h); _h = IntPtr.Zero; }
        lock (SdkLock) { if (--_sdkRefs == 0) IceSdk.ICE_IPCSDK_Fini(); }
    }
}
