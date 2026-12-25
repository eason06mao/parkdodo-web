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
//   ParkDodo.Edge.exe display-time <相機IP> [--addr 100]                                 顯示板時鐘對時（執行中也會在啟動時與每天凌晨 3 點自動對時）
//   ParkDodo.Edge.exe rtsp-password                     輸入相機 RTSP 密碼（畫面不顯示，加密存在本機）
//   ParkDodo.Edge.exe rtsp-test <相機IP> [路徑]           測試 RTSP 能不能取到畫面；找到可用路徑會寫進 settings.json
//   ParkDodo.Edge.exe camera-password <代碼>              場內監視器（錄影機）密碼，例如 camera-password CAM-1
//   ParkDodo.Edge.exe camera-test <代碼> [路徑]            測試場內監視器畫面；成功的路徑寫進 settings.json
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
                case "display": case "display-clear": case "display-time": return await DisplayTest(cmd, args);
                case "rtsp-password": return RtspPassword(s);
                case "rtsp-test": return await RtspTest(s, args);
                case "camera-password": return CameraPassword(s, args);
                case "camera-test": return await CameraTest(s, args);
                default:
                    Console.WriteLine("用法：ParkDodo.Edge pair <配對碼> [--url 雲端網址] | run | status | display <相機IP> <行> <文字> [秒數] [顏色] | display-clear <相機IP> | display-time <相機IP> | rtsp-password | rtsp-test <相機IP> [路徑] | camera-password <代碼> | camera-test <代碼> [路徑]");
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

    private static string ReadHidden(string prompt)
    {
        Console.Write(prompt);
        var sb = new System.Text.StringBuilder();
        if (Console.IsInputRedirected) return Console.ReadLine() ?? "";
        while (true)
        {
            var k = Console.ReadKey(true);
            if (k.Key == ConsoleKey.Enter) break;
            if (k.Key == ConsoleKey.Backspace) { if (sb.Length > 0) { sb.Length--; Console.Write("\b \b"); } continue; }
            if (!char.IsControl(k.KeyChar)) { sb.Append(k.KeyChar); Console.Write('*'); }
        }
        Console.WriteLine();
        return sb.ToString();
    }

    /// <summary>輸入相機 RTSP 密碼（兩台相機同一組）。畫面只顯示 *，加密存在本機，不寫 settings.json、不上傳。</summary>
    private static int RtspPassword(Settings s)
    {
        var a = ReadHidden("請輸入相機 RTSP 密碼：");
        if (a.Length == 0) { Console.WriteLine("沒有輸入，未變更"); return 2; }
        var b = ReadHidden("再輸入一次確認：");
        if (a != b) { Console.WriteLine("兩次不一樣，未變更"); return 2; }
        ParkDodo.Edge.Cameras.RtspSecret.Save(s.DataDir, a);
        Console.WriteLine("✅ 已加密儲存。接著用 rtsp-test <相機IP> 測試。");
        return 0;
    }

    private static ExtraCamera? FindCamera(Settings s, string[] args)
    {
        var code = (args.ElementAtOrDefault(1) ?? "").Trim().ToUpperInvariant();
        var cam = s.ExtraCameras.FirstOrDefault(c => c.Code.Equals(code, StringComparison.OrdinalIgnoreCase));
        if (cam is null) Console.WriteLine(s.ExtraCameras.Count == 0
            ? "settings.json 還沒有 extraCameras（場內監視器）設定，請先加上代碼、名稱、IP。"
            : $"找不到 {code}。目前設定的有：{string.Join("、", s.ExtraCameras.Select(c => c.Code))}");
        return cam;
    }

    /// <summary>場內監視器密碼：畫面只顯示 *，加密存在本機，不寫 settings.json、不上傳</summary>
    private static int CameraPassword(Settings s, string[] args)
    {
        if (FindCamera(s, args) is not { } cam) return 2;
        var a = ReadHidden($"請輸入 {cam.Code}（{cam.Ip}）的密碼：");
        if (a.Length == 0) { Console.WriteLine("沒有輸入，未變更"); return 2; }
        var b = ReadHidden("再輸入一次確認：");
        if (a != b) { Console.WriteLine("兩次不一樣，未變更"); return 2; }
        ParkDodo.Edge.Cameras.RtspSecret.Save(s.DataDir, a, cam.SecretName);
        Console.WriteLine($"✅ 已加密儲存。接著用 camera-test {cam.Code} 測試。");
        return 0;
    }

    // 常見錄影機（NVR）通道 1 的 RTSP 路徑；{user}{password} 會代入
    private static readonly string[] NvrCandidates =
    {
        "/user={user}&password={password}&channel=1&stream=0.sdp?real_stream", "/user={user}_password={password}_channel=1_stream=0.sdp",
        "/ch01/0", "/ch1/main", "/live/ch00_0", "/cam/realmonitor?channel=1&subtype=0", "/Streaming/Channels/101",
        "/h264/ch1/main/av_stream", "/stream1", "/live/main", "/11", "/1", "",
    };

    /// <summary>試抓場內監視器一張畫面（存成 camera-test-代碼.jpg）；成功的路徑寫進 settings.json</summary>
    private static async Task<int> CameraTest(Settings s, string[] args)
    {
        if (FindCamera(s, args) is not { } cam) return 2;
        var ff = ParkDodo.Edge.Cameras.RtspLive.ResolveFfmpeg(s);
        if (ff is null) { Console.WriteLine($"找不到 ffmpeg.exe，請放在 {AppContext.BaseDirectory}"); return 2; }
        var pw = ParkDodo.Edge.Cameras.RtspSecret.Load(s.DataDir, cam.SecretName);
        if (pw is null) { Console.WriteLine($"還沒設定密碼，請先執行 camera-password {cam.Code}"); return 2; }
        var paths = args.Length > 2 ? new[] { args[2] } : new[] { cam.Path }.Where(x => x.Length > 0).Concat(NvrCandidates).Distinct().ToArray();
        var outFile = Path.Combine(s.DataDir, $"camera-test-{cam.Code}.jpg");
        foreach (var path in paths)
        {
            Console.Write($"試 {cam.Ip}:{cam.Port} {path.Replace("{password}", "***")} … ");
            var psi = new System.Diagnostics.ProcessStartInfo(ff) { RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (var a in new[] { "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-rtsp_transport", "tcp", "-i", cam.Url(pw, path), "-frames:v", "1", outFile })
                psi.ArgumentList.Add(a);
            using var p = System.Diagnostics.Process.Start(psi)!;
            var errTask = p.StandardError.ReadToEndAsync();
            await Task.WhenAny(p.WaitForExitAsync(), Task.Delay(10_000));
            if (!p.HasExited) { try { p.Kill(true); } catch { } Console.WriteLine("逾時"); continue; }
            var err = ParkDodo.Edge.Cameras.RtspLive.Mask((await errTask).Trim()).Replace(pw, "***");
            if (p.ExitCode == 0 && File.Exists(outFile) && new FileInfo(outFile).Length > 1000)
            {
                Console.WriteLine("✅ 成功");
                cam.Path = path;
                s.Save();
                Console.WriteLine($"已寫入 settings.json。畫面存在 {outFile}，可以打開看看。重新啟動 ParkDodo Edge 後，後台即時監控會出現「{(cam.Name.Length > 0 ? cam.Name : cam.Code)}」。");
                return 0;
            }
            Console.WriteLine(err.Contains("401") || err.Contains("Unauthorized") ? "密碼不對或格式不對（401）"
                : err.Contains("404") || err.Contains("Not Found") ? "沒有這個路徑"
                : err.Contains("refused") ? "拒絕連線（錄影機 RTSP 可能沒開，或埠號不是 554）"
                : $"失敗：{(err.Length > 120 ? err[..120] : err)}");
            if (err.Contains("refused")) return 1;
        }
        Console.WriteLine("全部路徑都沒成功。請查錄影機說明書或廠商的 RTSP 網址格式（密碼不用給），告訴 Claude。");
        return 1;
    }

    // ICE／常見相機的 RTSP 路徑，依序試；可在指令後面直接指定路徑
    private static readonly string[] RtspCandidates =
        { "", "/live", "/live/main", "/live/av0", "/av0_0", "/stream1", "/main", "/h264", "/ch01.264", "/0", "/1", "/h264/ch1/main/av_stream", "/cam/realmonitor?channel=1&subtype=0" };

    /// <summary>用 FFmpeg 試著從相機 RTSP 取一張畫面，存成 rtsp-test-<IP>.jpg；成功的路徑寫進 settings.json</summary>
    private static async Task<int> RtspTest(Settings s, string[] args)
    {
        var ip = args.ElementAtOrDefault(1) ?? "";
        if (!System.Net.IPAddress.TryParse(ip, out _)) { Console.WriteLine("請輸入相機 IP，例如 rtsp-test 192.168.56.100"); return 2; }
        var ff = ParkDodo.Edge.Cameras.RtspLive.ResolveFfmpeg(s);
        if (ff is null) { Console.WriteLine($"找不到 ffmpeg.exe，請放在 {AppContext.BaseDirectory}"); return 2; }
        var pw = ParkDodo.Edge.Cameras.RtspSecret.Load(s.DataDir);
        if (pw is null) { Console.WriteLine("還沒設定 RTSP 密碼，請先執行 rtsp-password"); return 2; }
        var paths = args.Length > 2 ? new[] { args[2] } : (s.RtspPath is { Length: > 0 } cur ? new[] { cur } : Array.Empty<string>()).Concat(RtspCandidates).Distinct().ToArray();
        var outFile = Path.Combine(s.DataDir, $"rtsp-test-{ip}.jpg");
        foreach (var path in paths)
        {
            Console.Write($"試 rtsp://{ip}:{s.RtspPort}{(path.Length > 0 && !path.StartsWith('/') ? "/" : "")}{path} … ");
            var psi = new System.Diagnostics.ProcessStartInfo(ff) { RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (var a in new[] { "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-rtsp_transport", "tcp", "-i", ParkDodo.Edge.Cameras.RtspLive.Url(s, ip, pw, path), "-frames:v", "1", outFile })
                psi.ArgumentList.Add(a);
            using var p = System.Diagnostics.Process.Start(psi)!;
            var errTask = p.StandardError.ReadToEndAsync();
            await Task.WhenAny(p.WaitForExitAsync(), Task.Delay(10_000));
            if (!p.HasExited) { try { p.Kill(true); } catch { } Console.WriteLine("逾時"); continue; }
            var err = ParkDodo.Edge.Cameras.RtspLive.Mask((await errTask).Trim());
            if (p.ExitCode == 0 && File.Exists(outFile) && new FileInfo(outFile).Length > 1000)
            {
                Console.WriteLine("✅ 成功");
                s.RtspPath = path;
                s.LiveSource = "rtsp";
                s.Save();
                Console.WriteLine($"已寫入 settings.json：rtspPath=\"{path}\"、liveSource=\"rtsp\"。畫面存在 {outFile}，可以打開看看。");
                Console.WriteLine("重新啟動 ParkDodo Edge 後，後台即時監控就會用這個畫面（工控機要是正式模式 simulate=false）。");
                return 0;
            }
            Console.WriteLine(err.Contains("401") || err.Contains("Unauthorized") ? "密碼不對（401）"
                : err.Contains("404") || err.Contains("Not Found") ? "沒有這個路徑"
                : err.Contains("refused") ? "相機拒絕連線（RTSP 可能沒啟用）"
                : $"失敗：{(err.Length > 120 ? err[..120] : err)}");
            if (err.Contains("refused")) { Console.WriteLine("請到相機網頁 › 網路參數 › RTSP 勾選啟用並按確認後再試"); return 1; }
            if (err.Contains("401") || err.Contains("Unauthorized")) { Console.WriteLine("密碼錯誤，請重新執行 rtsp-password 後再試"); return 1; }
        }
        Console.WriteLine("全部路徑都沒成功。請確認相機網頁 RTSP 已勾選啟用、按過確認；或把廠商提供的 RTSP 網址（密碼不用給）告訴 Claude。");
        return 1;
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
        else if (cmd == "display-time")
        {
            var now = ParkDodo.Edge.Lanes.FkDisplay.TaipeiNow();
            var bcd = rest.Contains("--bcd") || !ParkDodo.Edge.Lanes.FkDisplay.ClockBinary;
            if (rest.Contains("--binary")) bcd = false;
            packet = fk.SetTime(now, bcd);
            Console.WriteLine($"送到 {ip}（顯示卡地址 {addr}）：顯示板時鐘對時為 {now:yyyy-MM-dd HH:mm:ss}（{(bcd ? "BCD" : "數值")}格式）");
        }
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
