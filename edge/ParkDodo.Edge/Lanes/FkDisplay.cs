using ParkDodo.Edge.Cameras;
using ParkDodo.Edge.FkProtocol;
using ParkDodo.Edge.Util;

namespace ParkDodo.Edge.Lanes;

/// <summary>
/// FK 顯示語音卡（經相機 RS-485 透傳；相機 RS485-1 要設「透傳」模式）。只送「可自動發送」的顯示指令（臨時文字、取消臨時顯示、語音、時鐘對時）；
/// 廣告、音量、地址、波特率、加解密等參數指令廠商註明自動發送可能損壞硬體，本程式不會發送。
/// 顯示板 4 行 × 4 個中文字：第 1 行是顯示板自己的時鐘，程式只送第 2–4 行，空字串的行不送（維持原本的字）。
/// 語音只在設定了語音編號時播放（各卡燒錄內容不同）。
/// </summary>
public sealed class FkDisplay(ILaneCamera camera, byte address, IReadOnlyDictionary<string, byte>? voices = null)
{
    private readonly FkPacketBuilder _fk = new(address);
    private readonly object _lock = new();

    /// <summary>送第 2–4 行。seconds=0 代表常駐直到下一次更新。color：1 紅 2 綠 3 黃。</summary>
    public void Lines(IReadOnlyList<string> line234, byte seconds = 15, byte color = 2, string? voice = null)
    {
        lock (_lock)
        {
            for (var i = 0; i < 3 && i < line234.Count; i++)
                if (!string.IsNullOrWhiteSpace(line234[i])) Send(_fk.TempText((byte)(i + 2), DisplayTexts.Fit(line234[i]), seconds, color));
            if (voice is not null && voices is not null && voices.TryGetValue(voice, out var id)) Send(_fk.PlayVoice(id));
        }
    }

    /// <summary>取消第 2–4 行的臨時顯示（第 1 行時鐘不動）</summary>
    public void Clear() { lock (_lock) Send(_fk.CancelTemp(0x0E)); }

    /// <summary>顯示卡時鐘格式：true＝直接用數值，false＝BCD（2026-12-18 南屯入口、出口顯示板實測：數值格式正確）</summary>
    public const bool ClockBinary = true;

    public static DateTime TaipeiNow() => DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(8)).DateTime;

    /// <summary>把顯示板第 1 行時鐘對成台灣時間；回傳是否送出成功</summary>
    public bool SyncClock()
    {
        lock (_lock) return Send(_fk.SetTime(TaipeiNow(), bcd: !ClockBinary));
    }

    private bool Send(byte[] packet)
    {
        var ok = camera.SendRs485(packet);
        if (!ok) Log.Warn($"顯示卡指令送出失敗（{camera.Name}）");
        Thread.Sleep(60);   // 連續封包間隔，避免顯示卡漏收
        return ok;
    }
}
