using System.Text.RegularExpressions;

namespace ParkDodo.Edge.Lanes;

/// <summary>
/// LED 顯示板（4 行 × 4 個中文字）各情況的文字。第 1 行是顯示板自己的時鐘，系統只送第 2–4 行；
/// 空白＝不送，顯示板維持原本的字。與雲端 src/lib/display.ts 同一套預設與規則。
/// </summary>
public static class DisplayTexts
{
    public const int LineWidth = 8;   // 中文字算 2、英數字算 1

    public static readonly IReadOnlyDictionary<string, string[]> Defaults = new Dictionary<string, string[]>
    {
        ["entry_idle"] = new[] { "空位 {剩餘}", "", "" },
        ["entry_car"] = new[] { "{車牌}", "歡迎光臨", "" },
        ["entry_full"] = new[] { "車位已滿", "", "" },
        ["exit_idle"] = new[] { "", "", "" },   // 全空白＝出口維持顯示板原本的字
        ["exit_paid"] = new[] { "{車牌}", "一路順風", "" },
        ["exit_unpaid"] = new[] { "請先繳費", "{金額} 元", "" },
        ["exit_no_record"] = new[] { "查無紀錄", "請洽客服", "" },
    };

    private static readonly Regex Placeholder = new(@"\{(車牌|金額|剩餘)\}");

    /// <summary>取某情況的第 2–4 行（雲端沒給或格式不對就用預設），代入車牌／金額／剩餘並裁到一行寬度</summary>
    public static string[] Render(IReadOnlyDictionary<string, string[]>? texts, string scene, string? plate = null, long? amount = null, int? free = null)
    {
        var lines = texts is not null && texts.TryGetValue(scene, out var t) && t is { Length: 3 } ? t : Defaults[scene];
        return lines.Select(l => Fit(Placeholder.Replace(l ?? "", m => m.Groups[1].Value switch
        {
            "車牌" => plate ?? "",
            "金額" => amount?.ToString() ?? "",
            _ => free?.ToString() ?? "",
        }))).ToArray();
    }

    public static int Width(string s) => s.Sum(c => c < 0x80 ? 1 : 2);

    public static string Fit(string s)
    {
        var w = 0;
        for (var i = 0; i < s.Length; i++)
        {
            w += s[i] < 0x80 ? 1 : 2;
            if (w > LineWidth) return s[..i];
        }
        return s;
    }

    /// <summary>現在是否在月租保留時段（HH:mm，可跨午夜，例 17:30–08:00）</summary>
    public static bool InReserveWindow(TimeSpan now, string from, string until)
    {
        if (!TimeSpan.TryParse(from, out var f) || !TimeSpan.TryParse(until, out var u) || f == u) return false;
        return f < u ? now >= f && now < u : now >= f || now < u;
    }

    /// <summary>臨停可用空位：保留時段內月租至少保留 monthlyReserve 格；時段外只扣在場月租車</summary>
    public static int FreeSpaces(int total, int insideTransient, int insideMonthly, int monthlyReserve, bool reserveActive)
    {
        var monthly = reserveActive ? Math.Max(monthlyReserve, insideMonthly) : insideMonthly;
        return Math.Max(0, total - insideTransient - monthly);
    }
}
