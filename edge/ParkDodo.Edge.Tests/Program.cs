// ParkDodo Edge 測試：計費與雲端一致、斷網判斷、事件佇列、車道流程（模擬相機、斷網）
using System.Text.Json.Nodes;
using ParkDodo.Edge;
using ParkDodo.Edge.Cameras;
using ParkDodo.Edge.Cloud;
using ParkDodo.Edge.Lanes;
using ParkDodo.Edge.Util;

var failed = 0; var passed = 0;
void Check(string name, bool ok, string detail = "")
{
    if (ok) { passed++; } else { failed++; Console.WriteLine($"FAIL {name} {detail}"); }
}

// ---------- 1. 計費：與雲端 TypeScript 逐筆比對 ----------
var doc = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fee_vectors.json")))!;
var schedules = doc["schedules"]!.AsArray().Select(s => RateSchedule.FromJson(s!.AsObject())).ToList();
var feeFails = 0;
foreach (var v in doc["vectors"]!.AsArray())
{
    var s = schedules[(int)v!["schedule"]!];
    var entry = DateTimeOffset.Parse((string)v["entry"]!);
    if ((string)v["kind"]! == "quote")
    {
        var at = DateTimeOffset.Parse((string)v["at"]!);
        var got = FeeEngine.Quote(s, entry, at).Amount;
        if (got != (long)v["amount"]!) { feeFails++; if (feeFails < 6) Console.WriteLine($"  計費不一致 schedule={v["schedule"]} {entry:o}→{at:o} TS={v["amount"]} C#={got}"); }
    }
    else
    {
        var got = FeeEngine.ExitCheck(s, entry, DateTimeOffset.Parse((string)v["paidAt"]!), (long)v["paidAmount"]!, DateTimeOffset.Parse((string)v["exit"]!));
        long? want = v["extra"] is null ? null : (long)v["extra"]!;
        if (got != want) { feeFails++; if (feeFails < 6) Console.WriteLine($"  出口判斷不一致 schedule={v["schedule"]} TS={want} C#={got}"); }
    }
}
var total = doc["vectors"]!.AsArray().Count;
Check($"計費與雲端一致（{total} 筆）", feeFails == 0, $"{feeFails} 筆不一致");

// ---------- 2. 本機副本：斷網出口判斷 ----------
var st = new LocalState();
var now = DateTimeOffset.Now;
st.Apply(new EdgeConfig
{
    Site = new SiteInfo("s", "TST", "測試站"),
    Rates = JsonNode.Parse("""{"base":{"freeMinutes":10,"unitMinutes":30,"unitPrice":30,"precision":"minute","dailyCap":null,"capWindow":"calendar_day","exitGraceMinutes":15,"promoMode":"entry_time","overstayMode":"recalc_from_entry"},"promotions":[]}""")!.AsObject(),
    OpenSessions = { new OpenSession("a", "ABC-1234", now.AddMinutes(-45), 0), new OpenSession("b", "FREE-01", now.AddMinutes(-5), 0) },
    ExitAuthorizations = { new ExitAuth("PAID-001", "c", now.AddMinutes(5)), new ExitAuth("LATE-001", "d", now.AddMinutes(-1)) },
    MonthlyWhitelist = { new MonthlyPlate("MON-8888", "M1", DateTime.Now.AddDays(10).ToString("yyyy-MM-dd")), new MonthlyPlate("OLD-0000", "M0", "2020-01-01") },
});
Check("斷網：已付款且在寬限內放行", st.OfflineExit("paid001", now).Action == "open");
Check("斷網：月租車放行", st.OfflineExit("MON8888", now) is { Action: "open", Reason: "monthly" });
Check("斷網：過期月租不算", st.OfflineExit("OLD-0000", now).Action == "hold");
Check("斷網：免費時間內放行", st.OfflineExit("FREE01", now) is { Action: "open", Reason: "free" });
Check("斷網：45 分鐘算出 60 元", st.OfflineExit("ABC1234", now) is { Action: "pay", Amount: 60 });
Check("斷網：沒有入場紀錄要人工處理", st.OfflineExit("ZZZ9999", now) is { Action: "hold", Reason: "no_entry_record" });
Check("車牌顯示格式", LaneController.Pretty("ABC1234") == "ABC-1234" && LaneController.Pretty("1234AB") == "1234-AB");

// ---------- 3. 佇列：依發生時間、重開後還在 ----------
var dir = Path.Combine(Path.GetTempPath(), "pd-edge-test-" + Guid.NewGuid().ToString("N"));
var ob = new Outbox(dir);
ob.Add(new EdgeEvent { Uid = "TST-late-00000001", Type = "plate_read", LaneCode = "IN-1", OccurredAt = now, Plate = "B" });
ob.Add(new EdgeEvent { Uid = "TST-early-0000001", Type = "plate_read", LaneCode = "IN-1", OccurredAt = now.AddMinutes(-3), Plate = "A" }, plateJpeg: new byte[] { 0xFF, 0xD8, 1 });
var ob2 = new Outbox(dir);
var peek = ob2.Peek(10);
Check("佇列依發生時間排序", peek.Count == 2 && peek[0].Event.Plate == "A");
Check("事件上傳前不傳照片", !ob2.PendingImages(peek.Select(p => p.Event.Uid).ToHashSet()).Any());
ob2.Ack(peek[0].File);
Check("確認後才刪除", ob2.EventCount == 1);
Check("事件上傳後照片可上傳", ob2.PendingImages(ob2.Peek(10).Select(p => p.Event.Uid).ToHashSet()).Count() == 1);

// ---------- 4. 車道流程（斷網、模擬相機） ----------
var settings = new Settings { DataDir = dir, Simulate = true };
var flushed = 0;
var ctx = new LaneController.Context(settings, ob2, st, () => null, "TST", () => flushed++);
var inCam = new SimCamera("IN"); var outCam = new SimCamera("OUT");
var entryLane = new LaneController(ctx, new LaneConfig { Code = "IN-1", Direction = "entry" }, inCam, new FkDisplay(inCam, 100), "cam-in", 0, 1);
var exitLane = new LaneController(ctx, new LaneConfig { Code = "OUT-1", Direction = "exit" }, outCam, new FkDisplay(outCam, 100), "cam-out", 0, 1);
entryLane.Start(); exitLane.Start();

inCam.InjectPlate("NEW-1234");
Check("入場：斷網也立刻開閘", inCam.GateOpens == 1);
Check("入場：顯示卡有送出歡迎文字", inCam.Rs485Sent.Count >= 2);
inCam.InjectPlate("NEW-1234");
Check("入場：10 秒內重複辨識只算一次", inCam.GateOpens == 1);
Check("入場：本機記錄在場", st.Inside("NEW1234") is not null);
foreach (var bogus in new[] { "Unlicensed", "无牌", "unknown", "ABCDEFG", "123" }) inCam.InjectPlate(bogus);
Check("入場：相機回「Unlicensed／无牌／unknown」等非車牌時不開閘、不記錄", inCam.GateOpens == 1 && st.Inside("UNLICENSED") is null);

outCam.InjectPlate("ABC-1234");
Check("出口：斷網未付款預設不開閘", outCam.GateOpens == 0);
outCam.InjectPlate("PAID-001");
Check("出口：斷網已付款放行", outCam.GateOpens == 1);
outCam.InjectPass(1);
Check("出口：通過後從場內移除", st.Inside("PAID001") is null);
outCam.InjectPlate("LOW-0001", confidence: 0.4);
Check("出口：信心值過低不開閘", outCam.GateOpens == 1);

settings.OfflineUnpaidExit = "open";
outCam.InjectPlate("ABC-1234", at: DateTimeOffset.Now.AddSeconds(30));
Check("出口：設定為斷網放行時開閘並記錄", outCam.GateOpens == 2);
var events = ob2.Peek(100).Select(p => p.Event).ToList();
Check("事件都有寫入佇列", events.Count(e => e.Type == "plate_read") >= 5 && events.Any(e => e.Type == "vehicle_passed"));
Check("斷網放行有記錄待補收金額", events.Any(e => e.Type == "gate_opened" && e.Payload is { } p && p.ContainsKey("offlineUnpaidAmount")));
Check("事件 uid 格式符合雲端規則", events.All(e => System.Text.RegularExpressions.Regex.IsMatch(e.Uid, @"^[\w.:-]{8,100}$")));

// ---- 車停在相機前被重複辨識（ICE 約每 20 秒重報）
var dupState = new LocalState();
var dupCam = new SimCamera("IN4");
_ = new LaneController(new LaneController.Context(settings, new Outbox(Path.Combine(dir, "ob4")), dupState, () => null, "TST", () => { }),
    new LaneConfig { Code = "IN-4", Direction = "entry" }, dupCam, null, "cam-in4", 0, 1);
var t0 = DateTimeOffset.Now;
for (var i = 0; i < 6; i++) dupCam.InjectPlate("DUP-0001", at: t0.AddSeconds(i * 20));
Check("同一台車停在相機前 2 分鐘（每 20 秒重報）：只開閘一次", dupCam.GateOpens == 1);
Check("重複辨識不會把入場時間改晚", dupState.Inside("DUP0001")!.EntryAt == t0);
dupCam.InjectPlate("DUP-0001", at: t0.AddSeconds(100 + 60));
Check("離開超過 30 秒後再來：算新的一次", dupCam.GateOpens == 2 && dupState.Inside("DUP0001")!.EntryAt == t0);

// ---- 顯示板文字與滿位
Check("顯示板：預設文字代入車牌", DisplayTexts.Render(null, "entry_car", "ABC-1234").SequenceEqual(new[] { "ABC-1234", "歡迎光臨", "" }));
Check("顯示板：代入金額、空位", DisplayTexts.Render(null, "exit_unpaid", amount: 120)[1] == "120 元" && DisplayTexts.Render(null, "entry_idle", free: 12)[0] == "空位 12");
Check("顯示板：超過 4 個中文字會裁掉", DisplayTexts.Fit("歡迎光臨本場") == "歡迎光臨" && DisplayTexts.Fit("ABCD-12345") == "ABCD-123");
Check("顯示板：雲端文字優先", DisplayTexts.Render(new Dictionary<string, string[]> { ["entry_car"] = new[] { "{車牌}", "您好", "" } }, "entry_car", "X")[1] == "您好");
Check("月租保留 17:30–08:00 跨午夜", DisplayTexts.InReserveWindow(new TimeSpan(23, 0, 0), "17:30", "08:00") && !DisplayTexts.InReserveWindow(new TimeSpan(12, 0, 0), "17:30", "08:00"));
Check("空位：保留時段扣保留數", DisplayTexts.FreeSpaces(30, 20, 2, 8, true) == 2 && DisplayTexts.FreeSpaces(30, 20, 2, 8, false) == 8);

var fullState = new LocalState();
fullState.Apply(new EdgeConfig
{
    OpenSessions = { new OpenSession("f1", "AAA-1111", now.AddMinutes(-30), 0), new OpenSession("f2", "BBB-2222", now.AddMinutes(-20), 0) },
    MonthlyWhitelist = { new MonthlyPlate("MON-7777", "M7", DateTime.Now.AddDays(10).ToString("yyyy-MM-dd")) },
    Display = new DisplayConfig { TotalSpaces = 2, MonthlyReserve = 0, FullBlocksEntry = true },
});
var ob3 = new Outbox(Path.Combine(dir, "ob3"));
var fullCtx = new LaneController.Context(settings, ob3, fullState, () => null, "TST", () => { });
var fullCam = new SimCamera("IN2");
var fullLane = new LaneController(fullCtx, new LaneConfig { Code = "IN-2", Direction = "entry" }, fullCam, new FkDisplay(fullCam, 100), "cam-in2", 0, 1);
Check("滿位：空位為 0", fullState.FreeSpaces(DateTime.Now) == 0);
fullCam.InjectPlate("NEW-5555");
Check("滿位：臨停車不開閘", fullCam.GateOpens == 0 && fullState.Inside("NEW5555") is null);
Check("滿位：事件標記 refused=full（雲端不建立紀錄）", ob3.Peek(10).Any(p => p.Event.Payload is { } pl && pl.TryGetValue("refused", out var v) && v?.ToString() == "full"));
fullCam.InjectPlate("MON-7777");
Check("滿位：月租車照常開閘", fullCam.GateOpens == 1);
fullState.Display!.FullBlocksEntry = false;
fullCam.InjectPlate("NEW-6666");
Check("滿位不開閘關閉時：照常開閘", fullCam.GateOpens == 2);
var sentBefore = fullCam.Rs485Sent.Count;
fullLane.Tick();
Check("入口：忙碌中不送平常顯示", fullCam.Rs485Sent.Count == sentBefore);

var idleState = new LocalState();
idleState.Apply(new EdgeConfig { Display = new DisplayConfig { TotalSpaces = 30 } });
var idleCam = new SimCamera("IN3");
var idleLane = new LaneController(new LaneController.Context(settings, ob3, idleState, () => null, "TST", () => { }),
    new LaneConfig { Code = "IN-3", Direction = "entry" }, idleCam, new FkDisplay(idleCam, 100), "cam-in3", 0, 1);
idleLane.Tick();
var idlePkt = idleCam.Rs485Sent.LastOrDefault();
Check("入口：平常顯示「空位 30」（第 2 行、常駐）", idleCam.Rs485Sent.Count == 1 && idlePkt is not null
    && FindBytes(idlePkt, System.Text.Encoding.BigEndianUnicode.GetBytes("空位 30")) && FindBytes(idlePkt, new byte[] { 2, 0, 2, 0 }));
idleLane.Tick();
Check("入口：數字沒變不重送", idleCam.Rs485Sent.Count == 1);
Check("沒有顯示板設定（舊版雲端）時不顯示空位、不擋車", st.FreeSpaces(DateTime.Now) is null);

// ---- 出口平常顯示（後台「出口・沒車」）
{
    var exState = new LocalState();
    exState.Apply(new EdgeConfig { Display = new DisplayConfig { TotalSpaces = 30 } });
    var exCam = new SimCamera("OUT3");
    var exLane = new LaneController(new LaneController.Context(settings, ob3, exState, () => null, "TST", () => { }),
        new LaneConfig { Code = "OUT-3", Direction = "exit" }, exCam, new FkDisplay(exCam, 100), "cam-out3", 0, 1);
    exLane.Tick();
    Check("出口：預設全空白，不送字（維持顯示板原本的字）", exCam.Rs485Sent.Count == 0);
    exState.Display!.Texts = new() { ["exit_idle"] = new[] { "", "謝謝光臨", "" } };
    exLane.Tick();
    var exPkt = exCam.Rs485Sent.LastOrDefault();
    Check("出口：後台填字後送第 3 行、常駐", exCam.Rs485Sent.Count == 1 && exPkt is not null
        && FindBytes(exPkt, System.Text.Encoding.BigEndianUnicode.GetBytes("謝謝光臨")) && FindBytes(exPkt, new byte[] { 3, 0, 2, 0 }));
    exLane.Tick();
    Check("出口：文字沒變不重送", exCam.Rs485Sent.Count == 1);
    exState.Display!.Texts = new() { ["exit_idle"] = new[] { "請慢行", "", "" } };
    exLane.Tick();
    Check("出口：文字改了先取消舊字（改空白的行不留舊字）再送新字", exCam.Rs485Sent.Count == 3
        && exCam.Rs485Sent[1][5] == ParkDodo.Edge.FkProtocol.FkPacketBuilder.CmdCancelTemp
        && FindBytes(exCam.Rs485Sent[2], System.Text.Encoding.BigEndianUnicode.GetBytes("請慢行")));
    exState.Display!.Texts = new() { ["exit_idle"] = new[] { "", "", "" } };
    exLane.Tick();
    Check("出口：改回全空白時取消系統的字", exCam.Rs485Sent.Count == 4 && exCam.Rs485Sent[3][5] == ParkDodo.Edge.FkProtocol.FkPacketBuilder.CmdCancelTemp);
    exLane.Tick();
    Check("出口：全空白不重複取消", exCam.Rs485Sent.Count == 4);
}

// ---- 顯示板時鐘對時（0x10：年後兩位、月、日、時、分、秒）
{
    var tp = new ParkDodo.Edge.FkProtocol.FkPacketBuilder(100).SetTime(new DateTime(2026, 12, 18, 13, 22, 5));
    Check("對時封包：指令 0x10、6 bytes 數值、CRC 正確", tp[5] == 0x10 && tp[7] == 6
        && tp[8..14].SequenceEqual(new byte[] { 0x1A, 0x0C, 0x12, 0x0D, 0x16, 0x05 }) && ParkDodo.Edge.FkProtocol.FkPacketBuilder.Verify(tp));
    var tb = new ParkDodo.Edge.FkProtocol.FkPacketBuilder(100).SetTime(new DateTime(2026, 12, 18, 13, 22, 5), bcd: true);
    Check("對時封包：BCD 格式", tb[8..14].SequenceEqual(new byte[] { 0x26, 0x12, 0x18, 0x13, 0x22, 0x05 }));

    var clkCam = new SimCamera("IN5");
    var clkLane = new LaneController(new LaneController.Context(settings, ob3, new LocalState(), () => null, "TST", () => { }),
        new LaneConfig { Code = "IN-5", Direction = "entry" }, clkCam, new FkDisplay(clkCam, 100), "cam-in5", 0, 1);
    Check("對時：相機離線時不送", !clkLane.SyncClockIfDue(new DateTime(2026, 12, 18, 13, 0, 0)) && clkCam.Rs485Sent.Count == 0);
    clkCam.Start();
    Check("對時：啟動後第一次會送", clkLane.SyncClockIfDue(new DateTime(2026, 12, 18, 13, 0, 0)) && clkCam.Rs485Sent.LastOrDefault()?[5] == 0x10);
    Check("對時：同一天不重送", !clkLane.SyncClockIfDue(new DateTime(2026, 12, 18, 23, 59, 0)) && !clkLane.SyncClockIfDue(new DateTime(2026, 12, 19, 2, 59, 0)));
    Check("對時：隔天凌晨 3 點後再送一次", clkLane.SyncClockIfDue(new DateTime(2026, 12, 19, 3, 0, 0)));
}

// ---- 即時影像：FFmpeg 串流切 JPEG（用 ffmpeg 內建測試畫面代替 RTSP）
{
    var ms = new MemoryStream();
    var j1 = new byte[] { 0xFF, 0xD8, 1, 2, 0xFF, 0x00, 3, 0xFF, 0xD9 };
    var j2 = new byte[] { 0xFF, 0xD8, 9, 9, 0xFF, 0xD9 };
    ms.Write(new byte[] { 7, 7 }); ms.Write(j1); ms.Write(j2); ms.Position = 0;
    var mr = new MjpegReader(ms);
    Check("MJPEG：切出第一張", mr.Next()!.SequenceEqual(j1));
    Check("MJPEG：切出第二張、結尾回 null", mr.Next()!.SequenceEqual(j2) && mr.Next() is null);
    Check("RTSP 錯誤訊息遮密碼", RtspLive.Mask("rtsp://admin:secret@1.2.3.4:554/x 401") == "rtsp://***@1.2.3.4:554/x 401");
    Check("RTSP 網址：密碼特殊字元會編碼", RtspLive.Url(new Settings { RtspPath = "live" }, "192.168.56.100", "a@b:c") == "rtsp://admin:a%40b%3Ac@192.168.56.100:554/live");
    static bool HasFfmpeg(string? ff)
    {
        if (ff is null) return false;
        try { using var chk = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(ff, "-version") { RedirectStandardOutput = true })!; return chk.WaitForExit(5000) && chk.ExitCode == 0; }
        catch (System.ComponentModel.Win32Exception) { return false; }   // CI 機器沒裝 ffmpeg
    }
    if (RtspLive.ResolveFfmpeg(new Settings()) is { } ff && HasFfmpeg(ff))
    {
        using var live = new RtspLive(ff, _ => new[] { "-re", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=5" });
        byte[]? frame = null;
        for (var i = 0; i < 40 && frame is null; i++) { frame = live.Latest("10.0.0.1"); if (frame is null) Thread.Sleep(250); }
        Check("即時影像：FFmpeg 取得 JPEG 畫面", frame is { Length: > 1000 } && frame[0] == 0xFF && frame[1] == 0xD8);
    }
    else Console.WriteLine("（略過：這台沒有 ffmpeg）");
}

Directory.Delete(dir, true);
Console.WriteLine(failed == 0 ? $"ALL EDGE TESTS PASSED（{passed} 項）" : $"{failed} 項失敗，{passed} 項通過");
return failed == 0 ? 0 : 1;

static bool FindBytes(byte[] hay, byte[] needle)
{
    for (var i = 0; i + needle.Length <= hay.Length; i++)
        if (hay.AsSpan(i, needle.Length).SequenceEqual(needle)) return true;
    return false;
}
