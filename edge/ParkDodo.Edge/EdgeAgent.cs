using System.Text.Json;
using ParkDodo.Edge.Cameras;
using ParkDodo.Edge.Cloud;
using ParkDodo.Edge.Lanes;
using ParkDodo.Edge.Util;

namespace ParkDodo.Edge;

/// <summary>
/// 工控機主程式：管理車道、和雲端同步。
///   心跳 15 秒；設定版本變更就重新下載；事件佇列有資料就上傳；遠端開閘指令每 2 秒取一次；照片背景上傳。
///   雲端連不上時車道照常運作（用本機副本判斷），恢復後自動補傳。
/// </summary>
public sealed class EdgeAgent : IAsyncDisposable
{
    private readonly Settings _s;
    private readonly Outbox _outbox;
    private readonly LocalState _state = new();
    private readonly CloudClient _cloud;
    private readonly Dictionary<string, LaneController> _lanes = new();
    private readonly SemaphoreSlim _flushSignal = new(0);
    private readonly CancellationTokenSource _stop = new();
    private DateTimeOffset _lastCloudOk = DateTimeOffset.MinValue;
    private long _configVersion = -1;
    private string _laneSignature = "";
    private string _siteCode = "SITE";
    private SimServer? _sim;
    private bool _keyRejected;
    private DateTimeOffset _offlineFrom = DateTimeOffset.MaxValue;   // 第一次連不上雲端的時間（之後發生的事件都標為補傳）
    // 內部心跳：每個背景迴圈每跑完一輪就記一次時間。超過 StallLimit 沒動＝卡死，程式自行結束讓排程立刻重啟
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTimeOffset> _beats = new();
    public static readonly TimeSpan StallLimit = TimeSpan.FromSeconds(120);
    private readonly SemaphoreSlim _syncFlush = new(1, 1);

    public EdgeAgent(Settings s, string deviceKey)
    {
        _s = s;
        _outbox = new Outbox(s.DataDir);
        _cloud = new CloudClient(s.CloudUrl, deviceKey);
    }

    public IReadOnlyDictionary<string, LaneController> Lanes => _lanes;
    public LocalState State => _state;
    public bool CloudOnline => DateTimeOffset.Now - _lastCloudOk < TimeSpan.FromSeconds(40);
    private string ConfigCache => Path.Combine(_s.DataDir, "config.json");

    public async Task StartAsync()
    {
        Log.Info($"ParkDodo Edge {Program.Version} 啟動・雲端 {_s.CloudUrl}・{(_s.Simulate ? "模擬模式" : "實體設備")}・待上傳 {_outbox.EventCount} 筆");
        // 先用上次下載的設定啟動車道，雲端連不上也能運作
        if (File.Exists(ConfigCache))
        {
            try { ApplyConfig(JsonSerializer.Deserialize<EdgeConfig>(await File.ReadAllTextAsync(ConfigCache), Json.Options)!, fromCache: true); }
            catch (Exception e) { Log.Error("讀取本機設定副本失敗", e); }
        }
        await RefreshConfig();
        if (_s.Simulate) { _sim = new SimServer(this, _s.SimPort); _sim.Start(); }

        _ = Loop("心跳", TimeSpan.FromSeconds(15), Heartbeat);
        _ = Loop("指令", TimeSpan.FromSeconds(2), PollCommands);
        _ = Loop("車道", TimeSpan.FromSeconds(2), () => { foreach (var l in _lanes.Values) l.Tick(); return Task.CompletedTask; });
        _ = Loop("照片", TimeSpan.FromSeconds(10), UploadImages);
        _ = FlushLoop();
        StartWatchdog();
    }

    /// <summary>卡死偵測：用獨立執行緒（不靠執行緒池，執行緒池塞住時也能運作）</summary>
    private void StartWatchdog()
    {
        new Thread(() =>
        {
            while (!_stop.IsCancellationRequested)
            {
                Thread.Sleep(10_000);
                var stalled = StalledLoops(DateTimeOffset.Now);
                if (stalled.Count == 0) continue;
                Log.Error($"偵測到程式卡住（{string.Join("、", stalled)} 超過 {StallLimit.TotalSeconds:0} 秒沒有動作），自動結束並由排程重新啟動");
                Log.Drain();
                Environment.Exit(75);
            }
        }) { IsBackground = true, Name = "watchdog" }.Start();
    }

    public List<string> StalledLoops(DateTimeOffset now) =>
        _beats.Where(b => now - b.Value > StallLimit).Select(b => b.Key).ToList();

    private void Beat(string name) => _beats[name] = DateTimeOffset.Now;

    /// <summary>
    /// 出口用：雲端說「查無入場」時，先把本機還沒上傳的事件（例如剛剛的入場）立刻補傳。
    /// 最多等 3 秒；成功回傳 true。
    /// </summary>
    public bool FlushPendingNow(string? exceptUid)
    {
        if (!_syncFlush.Wait(TimeSpan.FromSeconds(3))) return false;
        try
        {
            var batch = _outbox.Peek(100).Where(b => b.Event.Uid != exceptUid).ToList();
            if (batch.Count == 0) return true;
            var res = _cloud.Events(batch.Select(b => b.Event).ToList(), TimeSpan.FromSeconds(3), _stop.Token).GetAwaiter().GetResult();
            CloudOk();
            HandleResults(batch, res);
            Log.Info($"出口補傳本機事件 {batch.Count} 筆");
            return true;
        }
        catch (Exception e) { CloudFail(e, "補傳事件"); return false; }
        finally { _syncFlush.Release(); }
    }

    public void FlushNow() => _flushSignal.Release();

    // ------------------------------------------------------------------ 設定

    private async Task RefreshConfig()
    {
        try
        {
            var cfg = await _cloud.Config(_stop.Token);
            CloudOk();
            ApplyConfig(cfg, fromCache: false);
            var tmp = ConfigCache + ".tmp";
            await File.WriteAllTextAsync(tmp, JsonSerializer.Serialize(cfg, Json.Options));
            File.Move(tmp, ConfigCache, true);
        }
        catch (Exception e) { CloudFail(e, "下載設定"); }
    }

    private void ApplyConfig(EdgeConfig cfg, bool fromCache)
    {
        _siteCode = cfg.Site.Code;
        _state.Apply(cfg);
        _configVersion = cfg.ConfigVersion;
        var sig = string.Join("|", cfg.Lanes.Select(l => $"{l.Code}:{l.Direction}:" + string.Join(",", l.Devices.Select(d => $"{d.Id}/{d.Ip}/{d.Rs485Address}/{d.Connection?.ToJsonString()}"))));
        foreach (var l in cfg.Lanes) if (_lanes.TryGetValue(l.Code, out var lc)) lc.Active = l.Active;
        if (sig == _laneSignature) { Log.Info($"設定已更新（版本 {cfg.ConfigVersion}{(fromCache ? "，本機副本" : "")}）"); return; }

        foreach (var l in _lanes.Values) l.Dispose();
        _lanes.Clear();
        _laneSignature = sig;
        var ctx = new LaneController.Context(_s, _outbox, _state, () => CloudOnline || _lastCloudOk == DateTimeOffset.MinValue ? _cloud : null, _siteCode, FlushNow, FlushPendingNow);
        foreach (var lane in cfg.Lanes)
        {
            var cam = lane.Devices.FirstOrDefault(d => d.Type == "lpr_camera");
            if (cam is null) { Log.Warn($"車道 {lane.Code} 沒有登錄車牌辨識攝影機，略過"); continue; }
            var fk = lane.Devices.FirstOrDefault(d => d.Type == "led_voice_card");
            ILaneCamera camera = _s.Simulate ? new SimCamera($"{lane.Code} 模擬相機") : new IceCamera(lane.Code, cam.Ip ?? throw new InvalidOperationException($"車道 {lane.Code} 相機沒有 IP"), _s.EffectiveLiveSource == "sdk");
            if (cam.Ip is { } camIp) _laneCameraIp[lane.Code] = camIp;
            var display = fk is null ? null : new FkDisplay(camera, (byte)(fk.Rs485Address ?? 100), _s.Voices);
            var lc = new LaneController(ctx, lane, camera, display, cam.Id, cam.ConnInt("gate_relay", 0), cam.ConnInt("pass_io_input", 1));
            try { lc.Start(); } catch (Exception e) { Log.Error($"車道 {lane.Code} 相機啟動失敗（會繼續重試連線）", e); }
            _lanes[lane.Code] = lc;
        }
        Log.Info($"{cfg.Site.Name}（{cfg.Site.Code}）：車道 {string.Join("、", _lanes.Keys)}・場內 {_state.InsideCount} 台・設定版本 {cfg.ConfigVersion}{(fromCache ? "（本機副本）" : "")}");
    }

    // ------------------------------------------------------------------ 同步

    private async Task Heartbeat()
    {
        var devices = _lanes.Values.Select(l => new { id = l.CameraDeviceId, status = l.Camera.Online ? "online" : "offline" }).ToList();
        var drive = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(_s.DataDir))!);
        try
        {
            var hb = await _cloud.Heartbeat(new
            {
                agentVersion = Program.Version, osVersion = Environment.OSVersion.VersionString,
                queueDepth = _outbox.EventCount, diskFreeMb = drive.AvailableFreeSpace / 1048576, devices,
                cameras = _s.ExtraCameras.Where(c => c.Ip.Length > 0).Select(c => new { code = c.Code, name = c.Name }).ToList(),
            }, _stop.Token);
            CloudOk();
            if (hb.ConfigVersion != _configVersion) await RefreshConfig();
        }
        catch (Exception e) { CloudFail(e, "心跳"); }
        _outbox.TrimImages();
    }

    private async Task FlushLoop()
    {
        while (!_stop.IsCancellationRequested)
        {
            Beat("上傳事件");
            await _flushSignal.WaitAsync(TimeSpan.FromSeconds(5), _stop.Token).ContinueWith(_ => { });
            while (_flushSignal.CurrentCount > 0) await _flushSignal.WaitAsync(0);
            try
            {
                for (;;)
                {
                    var batch = _outbox.Peek(100);
                    if (batch.Count == 0) break;
                    foreach (var (_, e) in batch)
                        if (e.OccurredAt >= _offlineFrom.AddSeconds(-5) || DateTimeOffset.Now - e.OccurredAt > TimeSpan.FromMinutes(1)) e.Replayed = true;
                    EventsResponse res;
                    await _syncFlush.WaitAsync(_stop.Token);
                    try
                    {
                        res = await _cloud.Events(batch.Select(b => b.Event).ToList(), TimeSpan.FromSeconds(15), _stop.Token);
                        CloudOk();
                        HandleResults(batch, res);
                    }
                    finally { _syncFlush.Release(); }
                    Beat("上傳事件");
                    if (batch.Count < 100) break;
                }
                if (_offlineFrom != DateTimeOffset.MaxValue && _lastCloudOk > _offlineFrom && _outbox.EventCount == 0)
                {
                    Log.Info($"斷網期間的事件已全部補傳（離線開始於 {_offlineFrom:HH:mm:ss}）");
                    _offlineFrom = DateTimeOffset.MaxValue;
                }
            }
            catch (Exception e) { CloudFail(e, "上傳事件"); await Task.Delay(TimeSpan.FromSeconds(5)).ContinueWith(_ => { }); }
        }
    }

    private void HandleResults(List<(string File, EdgeEvent Event)> batch, EventsResponse res)
    {
        var byUid = res.Results.ToDictionary(r => r.Uid);
        foreach (var (file, e) in batch)
        {
            if (!byUid.TryGetValue(e.Uid, out var r)) continue;
            if (r.Status == "rejected") Log.Warn($"雲端拒絕事件 {e.Type}（{e.LaneCode} {e.Plate}）：{r.Error}");
            if (r.Status == "accepted" && e.Type == "plate_read" && r.SessionId is not null && e.Plate is not null
                && _lanes.TryGetValue(e.LaneCode, out var lane) && !lane.IsExit) _state.Entered(e.Plate, e.OccurredAt, r.SessionId);
            _outbox.Ack(file);
        }
    }

    private async Task PollCommands()
    {
        if (!CloudOnline) return;
        try
        {
            var r = await _cloud.Commands(_stop.Token);
            foreach (var c in r.Commands)
            {
                var ok = false; var detail = "";
                if (c.ExpiresAt < DateTimeOffset.Now) detail = "指令已過期，未執行";
                else if (c.Command != "open_once") detail = $"尚未支援 {c.Command}";
                else if (!_lanes.TryGetValue(c.LaneCode, out var lane)) detail = $"找不到車道 {c.LaneCode}";
                else { ok = lane.RemoteOpen(c); detail = ok ? "相機繼電器已觸發" : "開閘失敗"; }
                await _cloud.CommandResult(c.Id, ok, detail, _stop.Token);
            }
            if (r.LiveLanes is { Count: > 0 }) SendLiveSnapshots(r.LiveLanes);
        }
        catch (Exception e) { CloudFail(e, "取遠端指令"); }
    }

    // 後台有人在看即時影像的車道：拍一張上傳（每 2 秒隨取指令一次）。同一車道上一張還沒傳完就跳過，不會塞車；
    // 失敗只記一次警告，不影響開閘、辨識等主要流程。
    private readonly Dictionary<string, string> _laneCameraIp = new();
    private RtspLive? _rtsp;
    private bool _rtspTried;
    private byte[]? LiveFrame(string code, LaneController lane)
    {
        if (_s.Simulate || _s.EffectiveLiveSource != "rtsp") return lane.Camera.Snapshot();
        if (!_rtspTried) { _rtspTried = true; _rtsp = RtspLive.FromSettings(_s); }
        return _rtsp is not null && _laneCameraIp.TryGetValue(code, out var ip) ? _rtsp.Latest(ip) : null;
    }
    // 場內監視器（錄影機通道）：後台按「開始看」才抓，30 秒沒人要就關掉 FFmpeg
    private RtspLive? _camLive;
    private byte[]? CameraFrame(ExtraCamera cam)
    {
        if (_camLive is null)
        {
            var ff = RtspLive.ResolveFfmpeg(_s);
            if (ff is null) return null;
            _camLive = new RtspLive(ff, code =>
            {
                var c = _s.ExtraCameras.First(x => x.Code == code);
                var pw = RtspSecret.Load(_s.DataDir, c.SecretName) ?? "";
                return new[] { "-rtsp_transport", "tcp", "-i", c.Url(pw) };
            });
        }
        return _camLive.Latest(cam.Code);
    }
    private readonly HashSet<string> _liveBusy = new();
    private readonly HashSet<string> _liveWarned = new();
    private void SendLiveSnapshots(IEnumerable<string> laneCodes)
    {
        foreach (var code in laneCodes.Distinct().Take(8))
        {
            _lanes.TryGetValue(code, out var lane);
            var cam = lane is null ? _s.ExtraCameras.FirstOrDefault(c => c.Code == code && c.Ip.Length > 0) : null;
            if (lane is null && cam is null) continue;
            lock (_liveBusy) { if (!_liveBusy.Add(code)) continue; }
            _ = Task.Run(async () =>
            {
                try
                {
                    var jpeg = lane is not null ? LiveFrame(code, lane) : CameraFrame(cam!);
                    if (jpeg is null) return;
                    await _cloud!.UploadLive(code, jpeg, DateTimeOffset.Now, _stop.Token);
                    lock (_liveWarned) _liveWarned.Remove(code);
                }
                catch (Exception e)
                {
                    bool first; lock (_liveWarned) first = _liveWarned.Add(code);
                    if (first) Log.Warn($"車道 {code} 即時影像上傳失敗：{e.Message}");
                }
                finally { lock (_liveBusy) _liveBusy.Remove(code); }
            });
        }
    }

    private async Task UploadImages()
    {
        if (!CloudOnline) return;
        var pending = _outbox.Peek(500).Select(x => x.Event.Uid).ToHashSet();
        foreach (var (file, uid, kind) in _outbox.PendingImages(pending).Take(20))
        {
            try
            {
                await _cloud.UploadImage(uid, kind, await File.ReadAllBytesAsync(file), _stop.Token);
                File.Delete(file);
                Beat("照片");   // 網路慢時一輪可能很久，每張都回報還活著
            }
            catch (Exception e) { CloudFail(e, "上傳照片"); return; }
        }
    }

    private void CloudOk()
    {
        if (!CloudOnline && _lastCloudOk != DateTimeOffset.MinValue) Log.Info("雲端連線恢復");
        _lastCloudOk = DateTimeOffset.Now;
        _keyRejected = false;
    }

    private void CloudFail(Exception e, string what)
    {
        if (e is CloudException { Unauthorized: true })
        {
            if (!_keyRejected) Log.Error("雲端拒絕裝置金鑰：這台工控機可能已被更換或停用，請在後台重新產生配對碼並執行 pair。車道仍以本機模式運作。");
            _keyRejected = true;
            return;
        }
        if (_offlineFrom == DateTimeOffset.MaxValue)
        {
            _offlineFrom = DateTimeOffset.Now;
            Log.Warn($"雲端連線中斷（{what}：{e.Message}），車道改用本機判斷，事件先存在本機");
        }
    }

    private async Task Loop(string name, TimeSpan every, Func<Task> body)
    {
        while (!_stop.IsCancellationRequested)
        {
            try { await body(); } catch (Exception e) { Log.Error($"{name}迴圈錯誤", e); }
            Beat(name);
            await Task.Delay(every, _stop.Token).ContinueWith(_ => { });
        }
    }

    public async ValueTask DisposeAsync()
    {
        _stop.Cancel();
        _sim?.Dispose();
        _rtsp?.Dispose();
        _camLive?.Dispose();
        foreach (var l in _lanes.Values) l.Dispose();
        _cloud.Dispose();
        await Task.CompletedTask;
    }
}
