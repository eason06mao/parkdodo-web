using System.Reflection;
using ParkDodo.Edge;
using ParkDodo.Edge.Cloud;
using ParkDodo.Edge.Util;

// ParkDodo Edge 指令：
//   ParkDodo.Edge.exe pair <配對碼> [--url https://雲端網址]   第一次安裝：用後台產生的 8 位數配對碼取得裝置金鑰
//   ParkDodo.Edge.exe run                                       執行（安裝成開機自動執行後由系統啟動）
//   ParkDodo.Edge.exe status                                    顯示設定、配對狀態、待上傳筆數
//   ParkDodo.Edge.exe display <相機IP> <行 1-4> <文字> [秒數] [顏色 1-7] [--addr 100]   測試 LED 顯示板（只送顯示文字）
//   ParkDodo.Edge.exe display-clear <相機IP> [--addr 100]                                取消臨時顯示，恢復顯示板原本畫面
public static partial class Program
{
    public static string Version => Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "0.0.0";

    public static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;
        var s = Settings.Load();
        Log.Init(s.DataDir);
        var cmd = args.FirstOrDefault() ?? "help";
        try
        {
            switch (cmd)
            {
                case "pair": return await Pair(s, args);
                case "run": return await Run(s);
                case "status": return Status(s);
                case "display": case "display-clear": return await DisplayTest(cmd, args);
                default:
                    Console.WriteLine("用法：ParkDodo.Edge pair <配對碼> [--url 雲端網址] | run | status | display <相機IP> <行> <文字> [秒數] [顏色] | display-clear <相機IP>");
                    return 2;
            }
        }
        catch (Exception e)
        {
            Log.Error($"{cmd} 失敗", e);
            return 1;
        }
        finally { Log.Drain(); }
    }

    /// <summary>
    /// LED 顯示板測試：經相機 RS-485 送一次「臨時顯示」或「取消臨時顯示」。只送顯示指令，不送任何參數設定指令（不會改到顯示卡設定）。
    /// 會另外連一次相機；正式運作（simulate=false）時建議先停止開機自動執行的服務再測。
    /// </summary>
    private static async Task<int> DisplayTest(string cmd, string[] args)
    {
        var rest = args.Skip(1).ToList();
        byte addr = 100;
        var ai = rest.IndexOf("--addr");
        if (ai >= 0) { if (ai + 1 >= rest.Count || !byte.TryParse(rest[ai + 1], out addr)) { Console.WriteLine("--addr 要接 0–255 的數字"); return 2; } rest.RemoveRange(ai, 2); }
        var ip = rest.ElementAtOrDefault(0) ?? "";
        if (!System.Net.IPAddress.TryParse(ip, out _)) { Console.WriteLine("請輸入相機 IP，例如 display 192.168.57.100 2 歡迎光臨"); return 2; }
        byte[] packet;
        var fk = new ParkDodo.Edge.FkProtocol.FkPacketBuilder(addr);
        if (cmd == "display-clear") packet = fk.CancelTemp();
        else
        {
            if (!byte.TryParse(rest.ElementAtOrDefault(1), out var line) || line is < 1 or > 4) { Console.WriteLine("行數要是 1–4"); return 2; }
            var text = rest.ElementAtOrDefault(2) ?? "";
            if (text.Length is 0 or > 32) { Console.WriteLine("文字要 1–32 個字"); return 2; }
            var seconds = byte.TryParse(rest.ElementAtOrDefault(3), out var sec) ? sec : (byte)15;
            var color = byte.TryParse(rest.ElementAtOrDefault(4), out var col) && col is >= 1 and <= 7 ? col : (byte)2;
            packet = fk.TempText(line, text, seconds, color);
            Console.WriteLine($"送到 {ip}（顯示卡地址 {addr}）：第 {line} 行「{text}」，{seconds} 秒，顏色 {color}（1 紅 2 綠 3 黃 4 藍 5 紫 6 青 7 白）");
        }
        using var cam = new ParkDodo.Edge.Cameras.IceCamera("顯示測試", ip);
        cam.Start();
        for (var i = 0; i < 20 && !cam.Online; i++) await Task.Delay(250);
        if (!cam.Online) { Console.WriteLine($"連不到相機 {ip}，請確認 IP 與網路線"); return 4; }
        var ok = cam.SendRs485(packet);
        await Task.Delay(500);
        Console.WriteLine(ok ? "✅ 已送出，請看顯示板" : "❌ 送出失敗（相機回報失敗）");
        return ok ? 0 : 5;
    }

    private static async Task<int> Pair(Settings s, string[] args)
    {
        var code = args.ElementAtOrDefault(1)?.Replace(" ", "") ?? "";
        var i = Array.IndexOf(args, "--url");
        if (i > 0 && i + 1 < args.Length) { s.CloudUrl = args[i + 1].TrimEnd('/'); s.Save(); }
        if (string.IsNullOrWhiteSpace(s.CloudUrl)) { Console.WriteLine("請用 --url 指定雲端網址，或在 settings.json 設定 cloudUrl。"); return 2; }
        using var c = new CloudClient(s.CloudUrl, null);
        var r = await c.Pair(code, new
        {
            model = Environment.GetEnvironmentVariable("COMPUTERNAME") ?? Environment.MachineName,
            serialNo = Environment.MachineName, osVersion = Environment.OSVersion.VersionString, agentVersion = Version,
        }, CancellationToken.None);
        KeyStore.Save(s.DataDir, r.DeviceKey);
        Log.Info($"✅ 已配對：{r.Site.Name}（{r.Site.Code}）。裝置金鑰已加密保存，可以執行 run 或安裝開機自動執行。");
        return 0;
    }

    private static async Task<int> Run(Settings s)
    {
        var key = KeyStore.Load(s.DataDir);
        if (key is null) { Log.Error("尚未配對：請先在後台按「配對工控機」取得配對碼，再執行 pair <配對碼>。"); return 3; }
        ConsoleQuickEdit.Disable();
        await using var agent = new EdgeAgent(s, key);
        await agent.StartAsync();
        var done = new TaskCompletionSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; done.TrySetResult(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) => done.TrySetResult();
        await done.Task;
        Log.Info("ParkDodo Edge 結束");
        return 0;
    }

    private static int Status(Settings s)
    {
        Console.WriteLine($"版本：{Version}");
        Console.WriteLine($"設定檔：{Settings.FilePath}");
        Console.WriteLine($"雲端：{(string.IsNullOrEmpty(s.CloudUrl) ? "（未設定）" : s.CloudUrl)}");
        Console.WriteLine($"資料夾：{s.DataDir}");
        Console.WriteLine($"模式：{(s.Simulate ? "模擬" : "實體設備")}");
        Console.WriteLine($"配對：{(File.Exists(KeyStore.PathFor(s.DataDir)) ? "已配對" : "尚未配對")}");
        Console.WriteLine($"待上傳事件：{new Outbox(s.DataDir).EventCount} 筆");
        return 0;
    }
}
