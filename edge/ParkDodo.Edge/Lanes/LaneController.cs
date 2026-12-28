using ParkDodo.Edge.Cameras;
using ParkDodo.Edge.Cloud;
using ParkDodo.Edge.Util;

namespace ParkDodo.Edge.Lanes;

/// <summary>
/// 一條車道的現場邏輯。原則：開閘由現場決定（不等雲端就能放行入場），金額由雲端決定（斷網才用本機計算）。
///   入場：辨識到車牌 → 立刻開閘、顯示歡迎 → 事件寫入佇列上傳
///   出口：辨識到車牌 → 問雲端（最多 2.5 秒）→ 放行／顯示金額與付款 QR／請按對講
///         等待付款期間每 2 秒確認一次，付款完成立刻開閘
///   雷達通過訊號 → 記錄通過、出口結案
/// </summary>
public sealed class LaneController : IDisposable
{
    public sealed record Context(Settings Settings, Outbox Outbox, LocalState State, Func<CloudClient?> Cloud, string SiteCode, Action FlushNow,
        Func<string?, bool>? FlushPendingNow = null);

    private readonly Context _ctx;
    private readonly ILaneCamera _camera;
    private readonly FkDisplay? _display;
    private readonly int _relay, _passIo;
    private readonly object _lock = new();
    private (string Plate, DateTimeOffset At)? _lastRead;
    private Waiting? _waiting;
    private (string Plate, string? SessionId, DateTimeOffset At)? _lastOpened;
    private DateTimeOffset _lastPass = DateTimeOffset.MinValue;
    // 入口平常顯示（空位）：車來的訊息顯示完之後再送回來
    private DateTimeOffset _busyUntil = DateTimeOffset.MinValue, _idleAt = DateTimeOffset.MinValue;
    private string? _idleShown;
    // 顯示板時鐘：啟動後第一次相機在線時對時，之後每天凌晨 3 點後對一次；送失敗 1 分鐘後再試
    private DateTime? _clockSyncedFor;
    private DateTimeOffset _clockRetryAt = DateTimeOffset.MinValue;

    private sealed record Waiting(string Plate, string? SessionId, DateTimeOffset Since, string Reason, long? Amount);

    public string Code { get; }
    public string Direction { get; }
    public bool Active { get; set; }
    public string CameraDeviceId { get; }
    public ILaneCamera Camera => _camera;
    public bool IsExit => Direction == "exit";

    public LaneController(Context ctx, LaneConfig lane, ILaneCamera camera, FkDisplay? display, string cameraDeviceId, int relayIndex, int passIoIndex)
    {
        _ctx = ctx; _camera = camera; _display = display;
        Code = lane.Code; Direction = lane.Direction; Active = lane.Active;
        CameraDeviceId = cameraDeviceId; _relay = relayIndex; _passIo = passIoIndex;
        camera.PlateRead += r => Safe(() => OnPlate(r));
        camera.IoChanged += (i, v) => Safe(() => OnIo(i, v));
        camera.OnlineChanged += on => Safe(() => OnCameraOnline(on));
    }

    public void Start() => _camera.Start();

    // 相機斷線／恢復：記日誌並回報雲端（後台顯示斷線次數、斷線超過 1 分鐘寄信）。第一次連上不回報。
    private bool _cameraSeen;
    private void OnCameraOnline(bool on)
    {
        Log.Info($"車道 {Code} 相機{(on ? "已連線" : "離線")}");
        if (on && !_cameraSeen) { _cameraSeen = true; return; }
        _cameraSeen = true;
        _ctx.Outbox.Add(NewEvent(on ? "device_recovered" : "device_fault", DateTimeOffset.Now, null,
            payload: new() { ["device"] = "camera" }));
    }

    // ------------------------------------------------------------------ 車牌

    // 相機沒看到車牌時（手動觸發、畫面沒車）會回「Unlicensed」「无牌」「unknown」等字：不能當成車牌建立進出紀錄。
    // 台灣車牌一定有數字、長度 4–8（去掉 - 之後）。
    private static readonly HashSet<string> NotPlates = new() { "UNLICENSED", "UNKNOWN", "NOPLATE", "UNDEFINE", "UNDEFINED", "NONE", "NULL" };
    internal static bool LooksLikePlate(string normalized) =>
        normalized.Length is >= 4 and <= 8 && normalized.Any(char.IsAsciiDigit) && !NotPlates.Contains(normalized);

    private void OnPlate(PlateRead r)
    {
        var plate = LocalState.Normalize(r.Plate);
        if (!LooksLikePlate(plate) || r.FalsePlate) { Log.Info($"車道 {Code} 無效車牌「{r.Plate}」，忽略"); return; }
        lock (_lock)
        {
            // 車停在相機前，ICE 相機約每 20 秒重報一次同一車牌（12/15 南屯相機日誌）：
            // 用「滑動」視窗，只要同一車牌持續被報，就一直算同一次；視窗至少 30 秒（舊 settings.json 可能寫 10）
            if (_lastRead is { } last && last.Plate == plate && (r.At - last.At).TotalSeconds < Math.Max(_ctx.Settings.DuplicateSeconds, 30))
            {
                _lastRead = (plate, r.At);
                return;
            }
            if (_waiting is { } w && w.Plate == plate) return;   // 同一台車還在出口等付款
            _lastRead = (plate, r.At);
        }
        Log.Info($"車道 {Code} 辨識 {plate}（信心 {r.Confidence:P0}）");
        if (!Active) { Show(new[] { "暫停使用", "請洽客服", "" }, color: 1); return; }

        // 入口滿位：臨停車不開閘（月租車、已在場內的車照常進場）
        var full = !IsExit && IsFullFor(plate);
        var payload = new Dictionary<string, object?>();
        if (full) payload["refused"] = "full";
        if (r.PlateRect is { Length: 4 } rect) payload["plateRect"] = rect;   // 雲端裁「車牌＋車頭」認車照用
        var ev = NewEvent("plate_read", r.At, plate, r.Confidence, payload: payload.Count > 0 ? payload : null);
        _ctx.Outbox.Add(ev, r.PlateJpeg, r.FullJpeg);   // 先存本機，斷電也不會遺失

        if (full)
        {
            Log.Info($"車道 {Code} 臨停車位已滿，{plate} 不開閘");
            Show(Texts("entry_full", plate), color: 1, voice: "full");
            _ctx.FlushNow();
            return;
        }
        if (!IsExit) { Entry(plate, r, ev); return; }
        Exit(plate, r, ev);
    }

    private bool IsFullFor(string plate)
    {
        if (_ctx.State.Display is not { FullBlocksEntry: true }) return false;
        if (_ctx.State.IsMonthly(plate) || _ctx.State.Inside(plate) is not null) return false;
        return _ctx.State.FreeSpaces(DateTime.Now) is <= 0;
    }

    private void Entry(string plate, PlateRead r, EdgeEvent ev)
    {
        // 入場不等雲端：立刻開閘，紀錄由背景補上傳
        Open(plate, null, "entry");
        // 已在場內（例如入口前停太久被重複辨識）：不要把入場時間改晚，斷網計費才不會少收
        if (_ctx.State.Inside(plate) is null) _ctx.State.Entered(plate, r.At, null);
        Show(Texts("entry_car", plate), voice: "welcome");
        _ctx.FlushNow();
    }

    private void Exit(string plate, PlateRead r, EdgeEvent ev)
    {
        if (r.Confidence < _ctx.Settings.MinConfidence)
        {
            Show(new[] { "辨識中", "請稍候", "" }, color: 3);
            Log.Info($"車道 {Code} 信心值過低，等待重新辨識");
            return;
        }
        Decision? d = null; string? sessionId = null;
        var cloud = _ctx.Cloud();
        if (cloud is not null)
        {
            try
            {
                var res = cloud.Events(new[] { ev }, TimeSpan.FromSeconds(2.5), CancellationToken.None).GetAwaiter().GetResult();
                var er = res.Results.FirstOrDefault();
                if (er is { Status: "accepted" or "duplicate" })
                {
                    _ctx.Outbox.Ack(OutboxFileFor(ev));
                    d = er.Decision; sessionId = er.SessionId;
                }
            }
            catch (Exception e) { Log.Warn($"車道 {Code} 雲端查詢失敗，改用本機判斷：{e.Message}"); }

            // 雲端查無入場、但本機有入場紀錄：多半是入場事件還沒傳上去（網路延遲、剛進場就出場）。
            // 先把本機事件補傳，再問一次，不要直接擋車。
            if (d is { Action: "hold", Reason: "no_entry_record" } && _ctx.State.Inside(plate) is not null && _ctx.FlushPendingNow is { } flush)
            {
                Log.Info($"車道 {Code} 雲端查無 {plate} 入場，本機有紀錄，補傳後重新確認");
                if (flush(ev.Uid))
                {
                    try
                    {
                        var again = cloud.ExitCheck(Code, plate, CancellationToken.None).GetAwaiter().GetResult();
                        if (again.Decision is { } d2) { d = d2; sessionId = again.SessionId ?? sessionId; }
                    }
                    catch (Exception e) { Log.Warn($"車道 {Code} 重新確認失敗：{e.Message}"); }
                }
            }
        }
        var offline = d is null;
        d ??= _ctx.State.OfflineExit(plate, r.At);
        Apply(plate, sessionId, d, offline);
    }

    private void Apply(string plate, string? sessionId, Decision d, bool offline)
    {
        switch (d.Action)
        {
            case "open":
                lock (_lock) _waiting = null;
                Open(plate, sessionId, d.Reason);
                Show(Texts("exit_paid", plate), voice: "goodbye");
                break;
            case "pay" when offline && _ctx.Settings.OfflineUnpaidExit == "open":
                Open(plate, sessionId, "offline_unpaid", new() { ["offlineUnpaidAmount"] = d.Amount });
                Show(Texts("exit_paid", plate), voice: "goodbye");
                Log.Warn($"車道 {Code} 斷網放行未付款車輛 {plate}（NT${d.Amount}），已記錄待補收");
                break;
            case "pay":
                lock (_lock) _waiting = new Waiting(plate, sessionId, DateTimeOffset.Now, d.Reason, d.Amount);
                // 顯示板不顯示 QR Code（現場用柱子上的固定 QR Code 付款）
                if (offline) Show(new[] { "網路異常", $"{d.Amount} 元", "請按對講" }, seconds: 60, color: 1);
                else Show(Texts("exit_unpaid", plate, d.Amount), seconds: 60, color: 3, voice: "pay");
                break;
            case "hold" when d.Reason == "just_entered":
                // 剛進場就被出口相機看到（場內迴轉）：不開閘、不顯示、不等待（12/25 南屯）
                Log.Info($"車道 {Code} {plate} 剛進場，視為場內迴轉，不開閘");
                break;
            default: // hold
                lock (_lock) _waiting = new Waiting(plate, sessionId, DateTimeOffset.Now, d.Reason, null);
                Show(d.Reason == "no_entry_record" ? Texts("exit_no_record", plate) : new[] { "請稍候", "請按對講", "" }, seconds: 30, color: 1);
                Log.Info($"車道 {Code} 暫不放行 {plate}：{d.Reason}");
                break;
        }
    }

    /// <summary>每 2 秒：入口更新平常顯示（空位）；出口沒車時送平常顯示，有車在等付款就問雲端付好了沒</summary>
    public void Tick()
    {
        SyncClockIfDue(FkDisplay.TaipeiNow());
        if (!IsExit) { RefreshIdle(); return; }
        Waiting? w;
        lock (_lock) w = _waiting;
        if (w is null) { RefreshExitIdle(); return; }
        if (DateTimeOffset.Now - w.Since > TimeSpan.FromMinutes(_ctx.Settings.ExitWaitMinutes))
        {
            lock (_lock) _waiting = null;
            _display?.Clear();
            lock (_lock) _busyUntil = DateTimeOffset.MinValue;
            Log.Info($"車道 {Code} {w.Plate} 等待逾時，停止確認付款");
            return;
        }
        var cloud = _ctx.Cloud();
        if (cloud is null || w.Reason is not ("unpaid" or "overstay")) return;
        try
        {
            var r = cloud.ExitCheck(Code, w.Plate, CancellationToken.None).GetAwaiter().GetResult();
            if (r.Decision?.Action == "open")
            {
                Log.Info($"車道 {Code} {w.Plate} 已付款，開閘");
                Apply(w.Plate, r.SessionId ?? w.SessionId, r.Decision, offline: false);
            }
        }
        catch (Exception e) { Log.Warn($"車道 {Code} 付款確認失敗：{e.Message}"); }
    }

    // ------------------------------------------------------------------ 開閘與通過

    private void Open(string plate, string? sessionId, string reason, Dictionary<string, object?>? extra = null, string? commandId = null)
    {
        var ok = _camera.OpenGate(_relay);
        lock (_lock) _lastOpened = (plate, sessionId, DateTimeOffset.Now);
        var payload = new Dictionary<string, object?> { ["by"] = commandId is null ? "auto" : "remote", ["reason"] = reason, ["relayOk"] = ok };
        if (commandId is not null) payload["commandId"] = commandId;
        if (extra is not null) foreach (var (k, v) in extra) payload[k] = v;
        var ev = NewEvent("gate_opened", DateTimeOffset.Now, plate == "" ? null : plate, null, sessionId, payload);
        _ctx.Outbox.Add(ev);
        _ctx.FlushNow();
    }

    public bool RemoteOpen(GateCommand c)
    {
        Log.Info($"車道 {Code} 執行遠端開閘（{c.Reason}）");
        string plate; string? sid;
        lock (_lock) { plate = c.Plate ?? _waiting?.Plate ?? ""; sid = c.SessionId ?? _waiting?.SessionId; _waiting = null; }
        Open(plate, sid, "remote", null, c.Id);
        Show(new[] { "遠端開閘", "請通行", "" });
        return true;
    }

    private void OnIo(int index, int value)
    {
        if (index != _passIo) return;
        var passed = _ctx.Settings.PassSignalEdge == "fall" ? value == 0 : value == 1;
        if (!passed) return;
        var now = DateTimeOffset.Now;
        (string Plate, string? SessionId, DateTimeOffset At)? opened;
        lock (_lock)
        {
            if ((now - _lastPass).TotalSeconds < 3) return;   // 防彈跳
            _lastPass = now;
            opened = _lastOpened;
            _lastOpened = null;
        }
        // 只把「開閘後 2 分鐘內」的通過訊號對應到那台車
        var plate = opened is { } o && (now - o.At).TotalMinutes < 2 ? o.Plate : null;
        var ev = NewEvent("vehicle_passed", now, string.IsNullOrEmpty(plate) ? null : plate, null, opened?.SessionId);
        _ctx.Outbox.Add(ev);
        if (IsExit && !string.IsNullOrEmpty(plate)) _ctx.State.Exited(plate);
        _ctx.FlushNow();
        Log.Info($"車道 {Code} 車輛通過{(plate is null ? "" : $"：{plate}")}");
    }

    // ------------------------------------------------------------------ 顯示板

    private string[] Texts(string scene, string plate, long? amount = null) =>
        DisplayTexts.Render(_ctx.State.Display?.Texts, scene, Pretty(plate), amount, _ctx.State.FreeSpaces(DateTime.Now));

    /// <summary>車來、付款等訊息：顯示 seconds 秒，之後入口回到平常顯示</summary>
    private void Show(string[] lines, byte seconds = 15, byte color = 2, string? voice = null)
    {
        if (_display is null) return;
        _display.Lines(lines, seconds, color, voice);
        lock (_lock) { _busyUntil = DateTimeOffset.Now.AddSeconds(seconds + 1); _idleShown = null; }
    }

    /// <summary>
    /// 顯示板時鐘對時：程式啟動後第一次（相機在線時）、之後台灣時間每天 3 點後一次。
    /// 「對時日」以 3 點為界：3 點前算前一天，所以凌晨 0–3 點重開機也會先對一次，3 點後再對一次。
    /// </summary>
    public bool SyncClockIfDue(DateTime taipeiNow)
    {
        if (_display is null || !_camera.Online || DateTimeOffset.Now < _clockRetryAt) return false;
        var day = taipeiNow.AddHours(-3).Date;
        if (_clockSyncedFor == day) return false;
        if (_display.SyncClock())
        {
            _clockSyncedFor = day;
            Log.Info($"車道 {Code} 顯示板時鐘已對時（{taipeiNow:yyyy-MM-dd HH:mm:ss}）");
            return true;
        }
        _clockRetryAt = DateTimeOffset.Now.AddMinutes(1);
        return false;
    }

    /// <summary>入口平常顯示「空位 N」：數字變了才送；每 5 分鐘補送一次（顯示板重開機也會恢復）</summary>
    private void RefreshIdle()
    {
        if (_display is null || !Active) return;
        var free = _ctx.State.FreeSpaces(DateTime.Now);
        if (free is null) return;   // 雲端還沒有顯示板設定
        var now = DateTimeOffset.Now;
        // 沒空位時平常顯示改成「車位已滿」
        var lines = DisplayTexts.Render(_ctx.State.Display?.Texts, free > 0 ? "entry_idle" : "entry_full", free: free);
        var sig = string.Join("|", lines);
        lock (_lock)
        {
            if (now < _busyUntil) return;
            if (sig == _idleShown && now - _idleAt < TimeSpan.FromMinutes(5)) return;
            _idleShown = sig; _idleAt = now;
        }
        if (lines.All(string.IsNullOrWhiteSpace)) return;
        _display.Lines(lines, seconds: 0, color: free > 0 ? (byte)2 : (byte)1);
    }

    /// <summary>
    /// 出口平常顯示（後台「出口・沒車」）：沒有車在等付款時送；文字變了才送，每 5 分鐘補送一次。
    /// 後台改成全空白：取消系統送的字，回到顯示板原本的字。
    /// </summary>
    private void RefreshExitIdle()
    {
        if (_display is null || !Active || _ctx.State.Display is null) return;
        var lines = ExitIdleLines();
        var sig = string.Join("|", lines);
        var blank = lines.All(string.IsNullOrWhiteSpace);
        var now = DateTimeOffset.Now;
        bool clearFirst;
        lock (_lock)
        {
            if (now < _busyUntil) return;
            if (sig == _idleShown && (blank || now - _idleAt < TimeSpan.FromMinutes(5))) return;
            // 文字改了：先取消之前送的字（常駐），否則改成空白的那一行會一直留著舊字
            clearFirst = _idleShown is not null && sig != _idleShown && _idleShown.Replace("|", "").Trim() != "";
            _idleShown = sig; _idleAt = now;
        }
        if (clearFirst) _display.Clear();
        if (!blank) _display.Lines(lines, seconds: 0, color: 2);
    }

    internal string[] ExitIdleLines() =>
        DisplayTexts.Render(_ctx.State.Display?.Texts, "exit_idle", free: _ctx.State.FreeSpaces(DateTime.Now));

    // ------------------------------------------------------------------ 工具

    private EdgeEvent NewEvent(string type, DateTimeOffset at, string? plate, double? confidence = null, string? sessionId = null, Dictionary<string, object?>? payload = null) => new()
    {
        Uid = $"{_ctx.SiteCode}-{Guid.NewGuid():N}",
        Type = type, LaneCode = Code, OccurredAt = at, Plate = plate, Confidence = confidence, SessionId = sessionId,
        DeviceId = CameraDeviceId, Payload = payload,
    };

    private string OutboxFileFor(EdgeEvent e) =>
        Path.Combine(_ctx.Settings.DataDir, "outbox", "events", $"{e.OccurredAt.UtcTicks:D20}_{e.Uid}.json");

    /// <summary>ABC1234 → ABC-1234（顯示用）</summary>
    public static string Pretty(string plate)
    {
        var i = 0;
        while (i < plate.Length && char.IsLetter(plate[i]) == char.IsLetter(plate[0])) i++;
        return i > 0 && i < plate.Length ? $"{plate[..i]}-{plate[i..]}" : plate;
    }

    private void Safe(Action a)
    {
        try { a(); } catch (Exception e) { Log.Error($"車道 {Code} 處理失敗", e); }
    }

    public void Dispose() => _camera.Dispose();
}
