using System.Text.Json;
using ParkDodo.Edge.Cloud;

namespace ParkDodo.Edge;

/// <summary>工控機本機設定（settings.json）。車道、設備、費率都由雲端下載，這裡只放連線與現場行為。</summary>
public sealed class Settings
{
    public string CloudUrl { get; set; } = "";
    public string DataDir { get; set; } = DefaultDataDir();
    /// <summary>true＝不連實體相機，用本機模擬網頁送車牌（開發、教育訓練、現場驗收前測試）</summary>
    public bool Simulate { get; set; }
    public int SimPort { get; set; } = 8787;
    /// <summary>斷網且未付款時：hold＝不開閘、顯示請按對講；open＝放行並記錄待補收</summary>
    public string OfflineUnpaidExit { get; set; } = "hold";
    // ICE 中文版 SDK V1.1.1 回呼的信心值單位未確認（南屯清楚車牌回 27.16，換算 0.27），預設不擋；確認後再調高
    public double MinConfidence { get; set; } = 0;
    /// <summary>同一車道、同一車牌持續被辨識時，間隔幾秒內都只算一次（滑動視窗；程式最少用 30 秒）</summary>
    public int DuplicateSeconds { get; set; } = 30;
    /// <summary>出口等待付款最長幾分鐘（期間每 2 秒向雲端確認）</summary>
    public int ExitWaitMinutes { get; set; } = 5;
    /// <summary>雷達通過訊號：rise＝IO 由 0 變 1 時算通過；fall＝由 1 變 0</summary>
    public string PassSignalEdge { get; set; } = "rise";
    /// <summary>FK 語音編號（依顯示卡燒錄內容設定；沒設定就只顯示文字）例：{"welcome":1,"goodbye":2,"pay":3}</summary>
    public Dictionary<string, byte>? Voices { get; set; }
    /// <summary>
    /// 後台「即時影像」快照（ICE 相機）：預設關。ICE SDK 的抓拍函式 ICE_IPCSDK_Capture 參數要先對照廠商標頭檔 ice_ipcsdk.h 確認，
    /// 確認後才在現場 settings.json 設 true（參數不符可能讓程式當掉）。模擬模式不受影響。
    /// </summary>
    public bool LiveSnapshot { get; set; }

    /// <summary>
    /// 後台即時影像來源：off＝不提供；rtsp＝用 FFmpeg 取相機 RTSP 串流（建議，不影響辨識）；sdk＝ICE SDK 抓拍（等同 liveSnapshot=true，未驗證）。
    /// 沒設定時：liveSnapshot=true 視為 sdk，否則 off。模擬模式一律用模擬圖。
    /// </summary>
    public string? LiveSource { get; set; }
    public string RtspUser { get; set; } = "admin";
    public int RtspPort { get; set; } = 554;
    /// <summary>RTSP 影像路徑（rtsp://IP:554 後面那段）；用 rtsp-test 找出來後會自動寫入</summary>
    public string? RtspPath { get; set; }
    /// <summary>
    /// 場內監視器（例如錄影機的某個通道）：後台「即時監控」按「開始看」才用 FFmpeg 抓畫面。
    /// 密碼用 camera-password &lt;代碼&gt; 另外加密存；路徑用 camera-test &lt;代碼&gt; 找出來後自動寫入。
    /// </summary>
    public List<ExtraCamera> ExtraCameras { get; set; } = new();
    /// <summary>ffmpeg.exe 位置；空白＝Edge 資料夾裡的 ffmpeg.exe</summary>
    public string? FfmpegPath { get; set; }

    public string EffectiveLiveSource => (LiveSource ?? (LiveSnapshot ? "sdk" : "off")).Trim().ToLowerInvariant();

    public static string DefaultDataDir() => OperatingSystem.IsWindows()
        ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ParkDodo", "Edge")
        : Path.Combine(AppContext.BaseDirectory, "data");

    public static string FilePath => Path.Combine(AppContext.BaseDirectory, "settings.json");

    public static Settings Load()
    {
        var s = File.Exists(FilePath) ? JsonSerializer.Deserialize<Settings>(File.ReadAllText(FilePath), Json.Options) ?? new() : new();
        if (string.IsNullOrWhiteSpace(s.DataDir)) s.DataDir = DefaultDataDir();
        return s;
    }

    public void Save() => File.WriteAllText(FilePath, JsonSerializer.Serialize(this, new JsonSerializerOptions(Json.Options) { WriteIndented = true }));
}

public sealed class ExtraCamera
{
    /// <summary>CAM-1、CAM-2 …（後台用這個代碼）</summary>
    public string Code { get; set; } = "CAM-1";
    /// <summary>後台顯示的名稱，例如「場內全景」</summary>
    public string Name { get; set; } = "";
    public string Ip { get; set; } = "";
    public int Port { get; set; } = 554;
    public string User { get; set; } = "admin";
    /// <summary>RTSP 路徑；可用 {user}、{password} 代入（有些錄影機把帳密放在路徑裡）</summary>
    public string Path { get; set; } = "";

    [System.Text.Json.Serialization.JsonIgnore]
    public string SecretName => "camera-" + Code.ToLowerInvariant();

    public string Url(string password, string? path = null)
    {
        var pth = (path ?? Path).Replace("{user}", Uri.EscapeDataString(User)).Replace("{password}", Uri.EscapeDataString(password));
        if (pth.Length > 0 && !pth.StartsWith('/')) pth = "/" + pth;
        return $"rtsp://{Uri.EscapeDataString(User)}:{Uri.EscapeDataString(password)}@{Ip}:{Port}{pth}";
    }
}
