using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using ParkDodo.Edge.Util;

namespace ParkDodo.Edge.Cameras;

/// <summary>
/// 後台「即時影像」：用 FFmpeg 從相機 RTSP 串流每秒取一張 JPEG（只在後台有人看時才連，30 秒沒人要就關掉）。
/// 不經相機 SDK、不觸發車牌辨識，跟開閘／辨識流程完全分開；任何錯誤只影響即時影像。
/// 需要：相機網頁 RTSP 已啟用、IPC 上已用 rtsp-password 存密碼、Edge 資料夾有 ffmpeg.exe。
/// </summary>
public sealed class RtspLive : IDisposable
{
    private readonly Dictionary<string, Grabber> _grabbers = new();
    private readonly Func<string, string[]> _inputArgs;
    private readonly string _ffmpeg;

    public RtspLive(string ffmpegPath, Func<string, string[]> inputArgsForIp)
    {
        _ffmpeg = ffmpegPath;
        _inputArgs = inputArgsForIp;
    }

    public static RtspLive? FromSettings(Settings s)
    {
        var ff = ResolveFfmpeg(s);
        if (ff is null) { Log.Warn("即時影像：找不到 ffmpeg.exe（請放在 Edge 資料夾），後台即時影像不會顯示"); return null; }
        var pw = RtspSecret.Load(s.DataDir);
        if (pw is null) { Log.Warn("即時影像：還沒設定 RTSP 密碼（請執行 ParkDodo.Edge.exe rtsp-password），後台即時影像不會顯示"); return null; }
        return new RtspLive(ff, ip => new[] { "-rtsp_transport", "tcp", "-i", Url(s, ip, pw) });
    }

    public static string? ResolveFfmpeg(Settings s)
    {
        var p = string.IsNullOrWhiteSpace(s.FfmpegPath) ? Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "ffmpeg.exe" : "ffmpeg") : s.FfmpegPath;
        if (File.Exists(p)) return p;
        return OperatingSystem.IsWindows() ? null : "ffmpeg";   // 開發機（Linux）用系統的 ffmpeg
    }

    public static string Url(Settings s, string ip, string password, string? path = null)
    {
        var pth = path ?? s.RtspPath ?? "";
        if (pth.Length > 0 && !pth.StartsWith('/')) pth = "/" + pth;
        return $"rtsp://{Uri.EscapeDataString(s.RtspUser)}:{Uri.EscapeDataString(password)}@{ip}:{s.RtspPort}{pth}";
    }

    /// <summary>最新一張畫面（8 秒內的）；第一次呼叫會開始連線，所以前幾秒會是 null</summary>
    public byte[]? Latest(string cameraIp)
    {
        Grabber g;
        lock (_grabbers)
        {
            if (!_grabbers.TryGetValue(cameraIp, out g!)) _grabbers[cameraIp] = g = new Grabber(_ffmpeg, _inputArgs(cameraIp), cameraIp);
            foreach (var other in _grabbers.Values) other.StopIfIdle();
        }
        return g.Latest();
    }

    public void Dispose() { lock (_grabbers) foreach (var g in _grabbers.Values) g.Dispose(); }

    private sealed class Grabber(string ffmpeg, string[] input, string ip) : IDisposable
    {
        private readonly object _lock = new();
        private Process? _p;
        private byte[]? _frame;
        private DateTimeOffset _frameAt, _lastWanted, _lastStart = DateTimeOffset.MinValue;
        private bool _warned;

        public byte[]? Latest()
        {
            lock (_lock)
            {
                _lastWanted = DateTimeOffset.Now;
                if (_p is null or { HasExited: true } && DateTimeOffset.Now - _lastStart > TimeSpan.FromSeconds(10)) Start();
                return _frame is not null && DateTimeOffset.Now - _frameAt < TimeSpan.FromSeconds(8) ? _frame : null;
            }
        }

        public void StopIfIdle()
        {
            lock (_lock) if (_p is { HasExited: false } && DateTimeOffset.Now - _lastWanted > TimeSpan.FromSeconds(30)) Kill();
        }

        private void Start()
        {
            _lastStart = DateTimeOffset.Now;
            var psi = new ProcessStartInfo(ffmpeg) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (var a in new[] { "-hide_banner", "-loglevel", "error", "-nostdin" }) psi.ArgumentList.Add(a);
            foreach (var a in input) psi.ArgumentList.Add(a);
            foreach (var a in new[] { "-an", "-vf", "fps=1,scale=960:-2", "-q:v", "7", "-f", "image2pipe", "-c:v", "mjpeg", "-" }) psi.ArgumentList.Add(a);
            try
            {
                var p = Process.Start(psi)!;
                _p = p;
                var err = new StringBuilder();
                p.ErrorDataReceived += (_, e) => { if (e.Data is { } d && err.Length < 2000) err.AppendLine(d); };
                p.BeginErrorReadLine();
                new Thread(() => Read(p, err)) { IsBackground = true, Name = $"rtsp {ip}" }.Start();
            }
            catch (Exception e) { Warn($"無法啟動 ffmpeg：{e.Message}"); }
        }

        private void Read(Process p, StringBuilder err)
        {
            var reader = new MjpegReader(p.StandardOutput.BaseStream);
            try
            {
                while (reader.Next() is { } jpeg)
                    lock (_lock) { _frame = jpeg; _frameAt = DateTimeOffset.Now; _warned = false; }
            }
            catch (Exception) { /* 程序被關掉 */ }
            try { p.WaitForExit(2000); } catch { }
            lock (_lock)
                if (_p == p && DateTimeOffset.Now - _lastWanted < TimeSpan.FromSeconds(30))
                    Warn($"影像串流中斷：{Mask(err.ToString().Trim())}");
        }

        private void Warn(string msg)
        {
            if (_warned) return;
            _warned = true;
            Log.Warn($"即時影像（相機 {ip}）{msg}");
        }

        private void Kill()
        {
            var p = _p; _p = null;
            try { if (p is { HasExited: false }) p.Kill(true); } catch { }
            p?.Dispose();
        }

        public void Dispose() { lock (_lock) Kill(); }
    }

    /// <summary>錯誤訊息裡的 rtsp://帳號:密碼@ 遮掉</summary>
    public static string Mask(string s) => System.Text.RegularExpressions.Regex.Replace(s, @"rtsp://[^@\s/]*@", "rtsp://***@");
}

/// <summary>從 ffmpeg image2pipe（連續的 JPEG）切出一張張圖：找 FFD8 開頭、FFD9 結尾</summary>
public sealed class MjpegReader(Stream s)
{
    private readonly byte[] _buf = new byte[64 * 1024];
    private readonly MemoryStream _cur = new();
    private int _len, _pos;
    private const int MaxFrame = 4 * 1024 * 1024;

    public byte[]? Next()
    {
        int prev = -1;
        var inFrame = false;
        _cur.SetLength(0);
        while (true)
        {
            if (_pos >= _len)
            {
                _len = s.Read(_buf, 0, _buf.Length);
                _pos = 0;
                if (_len <= 0) return null;
            }
            var b = _buf[_pos++];
            if (!inFrame)
            {
                if (prev == 0xFF && b == 0xD8) { inFrame = true; _cur.WriteByte(0xFF); _cur.WriteByte(0xD8); }
                prev = b;
                continue;
            }
            _cur.WriteByte(b);
            if (prev == 0xFF && b == 0xD9) return _cur.ToArray();
            if (_cur.Length > MaxFrame) { inFrame = false; _cur.SetLength(0); }
            prev = b;
        }
    }
}

/// <summary>
/// RTSP 密碼存在 IPC 本機（C:\ProgramData\ParkDodo\Edge\rtsp.secret），Windows 用 DPAPI（本機）加密：
/// 只有這台電腦解得開，檔案被複製走也讀不出密碼。不放 settings.json、不上傳雲端、不寫日誌。
/// </summary>
public static class RtspSecret
{
    private static string FileOf(string dataDir, string name) => Path.Combine(dataDir, name + ".secret");

    /// <summary>name：rtsp＝車道相機（預設）；camera-cam-1 …＝場內監視器</summary>
    public static void Save(string dataDir, string password, string name = "rtsp")
    {
        Directory.CreateDirectory(dataDir);
        var raw = Encoding.UTF8.GetBytes(password);
        File.WriteAllBytes(FileOf(dataDir, name), OperatingSystem.IsWindows() ? Dpapi.Protect(raw) : raw);
    }

    public static string? Load(string dataDir, string name = "rtsp")
    {
        var f = FileOf(dataDir, name);
        if (!File.Exists(f)) return null;
        try
        {
            var data = File.ReadAllBytes(f);
            return Encoding.UTF8.GetString(OperatingSystem.IsWindows() ? Dpapi.Unprotect(data) : data);
        }
        catch (Exception e) { Log.Warn($"RTSP 密碼檔讀取失敗（請重新執行 rtsp-password）：{e.Message}"); return null; }
    }

    private static class Dpapi
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct Blob { public int Size; public IntPtr Data; }

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CryptProtectData(ref Blob input, string? desc, IntPtr entropy, IntPtr reserved, IntPtr prompt, int flags, ref Blob output);

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CryptUnprotectData(ref Blob input, IntPtr desc, IntPtr entropy, IntPtr reserved, IntPtr prompt, int flags, ref Blob output);

        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr mem);

        private const int LocalMachine = 0x4, UiForbidden = 0x1;

        public static byte[] Protect(byte[] data) => Run(data, true);
        public static byte[] Unprotect(byte[] data) => Run(data, false);

        private static byte[] Run(byte[] data, bool protect)
        {
            var h = GCHandle.Alloc(data, GCHandleType.Pinned);
            try
            {
                var input = new Blob { Size = data.Length, Data = h.AddrOfPinnedObject() };
                var output = new Blob();
                var ok = protect
                    ? CryptProtectData(ref input, "ParkDodo RTSP", IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, LocalMachine | UiForbidden, ref output)
                    : CryptUnprotectData(ref input, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, UiForbidden, ref output);
                if (!ok) throw new InvalidOperationException($"DPAPI 錯誤 {Marshal.GetLastWin32Error()}");
                var result = new byte[output.Size];
                Marshal.Copy(output.Data, result, 0, output.Size);
                LocalFree(output.Data);
                return result;
            }
            finally { h.Free(); }
        }
    }
}
