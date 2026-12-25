// main.cpp
#include "common.h"
#include "offsets.h"
#include "proc.h"
#include "ue.h"
#include "esp.h"
#include "overlay.h"
#include <cwchar>
#include <cwctype>
#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <climits>
#include <sstream>
#include <iomanip>
#include <locale>
#include <tlhelp32.h>
#include <dbghelp.h>
#include <excpt.h>
#include <intrin.h>
#include <mmsystem.h>

#pragma comment(lib, "dbghelp.lib")
#pragma comment(lib, "winmm.lib")

Config g_Cfg;

// 診断ファイルの書き出し。既定は無効。Pause で切り替える
bool g_Diag = false;

// 発火判定の半径倍率。esp.cpp が読む
float g_TrigScale = 1.f;

static Proc    g_Proc;
static Ue      g_Ue;
static Esp     g_Esp;
static Overlay g_Ov;
static Ctx     g_Ctx;

static std::wstring g_DiagDir;
static std::wstring g_ConfigPath;
static bool g_Live = false;
static bool g_ConfigDirty = false;
static bool g_ConfigSaveError = false;
static ULONG64 g_ConfigSaveAt = 0;
static HFONT g_PanelFont = nullptr;
static HBRUSH g_PanelBg = nullptr;
static HBRUSH g_PanelRowBg = nullptr;
static HBRUSH g_PanelDisabledBg = nullptr;
static HPEN g_PanelBorderPen = nullptr;
static HPEN g_PanelTrackPen = nullptr;
static HPEN g_PanelMarkerPen = nullptr;
static HBRUSH g_PanelMarkerBrush = nullptr;
static int g_KeyCapture = -1;
static bool g_PanelDragging = false;
static int g_PanelDragOffsetX = 0;
static int g_PanelDragOffsetY = 0;
static int g_PanelScroll = 0;
static int g_PanelScrollKey = 0;
static ULONGLONG g_PanelScrollRepeatAt = 0;
static bool g_ResetAllConfirm = false;

// Tick と描画の間隔。QPC の µs で測り、8ms を約 125Hz で回す
static const ULONGLONG kFrameUs = 8000;
static const ULONGLONG kIdleUs  = 40000;

// キー入力の走査間隔。333Hz で 16 個叩くと 5000 回/秒になる
static const ULONG64 kKeyMs = 15;

// トリガー判定だけは別周期で回す。GetTickCount64 は約 15.6ms 刻みで
// 3ms を分解できないため、こちらは QPC の µs で測る。
// ここが検出遅れの上限そのもの。1500 で 0.66ms 周期
static const ULONGLONG kTrigUs     = 1500;
static const ULONGLONG kTrigIdleUs = 33000;

// 自転に落とす残り時間。これ未満は Sleep より自転が速い
static const ULONGLONG kSpinUs = 200;

// コンバーターとの共有メモリ。RT の押下・解放・素通しだけを渡す。
// ゲームには一切触らないので、AC から見えるものは増えない
static const wchar_t* kTrigName = L"Local\\vnesp_trig";

struct TrigShm {
    ULONG32 Magic;   // 0x31475254 ('TRG1')。相手側の存在確認
    ULONG32 Seq;     // 更新ごとに +1。止まったら相手は素通しへ戻す
    ULONG32 Enabled; // 機能が有効か
    ULONG32 Want;    // 0 = 未関与 / 1 = RT 押下 / 2 = RT 解放
    ULONG32 Held;    // 表示用。コンバーターが書く。こちらは読まない
    ULONG32 Have;    // 1 = 対象あり（表示用）
    ULONG32 DistM;   // 対象距離 (m)（表示用）
    ULONG32 AgeMs;   // Want を書いてからの経過
};

static HANDLE   g_TrigMap = nullptr;
static TrigShm* g_TrigShm = nullptr;
static ULONG32  g_TrigWant = 0;
static ULONG64  g_TrigChanged = 0;

static const wchar_t* kAimName = L"Local\\vnesp_aim";

struct AimShm {
    ULONG32 Magic;       // 0x314D4941 ('AIM1')
    ULONG32 Seq;         // 奇数 = 書き込み中
    ULONG32 Enabled;
    ULONG32 Active;
    ULONG32 Have;
    ULONG32 TgtId;
    ULONG32 DistM;
    ULONG32 AgeMs;
    float YawErrDeg;
    float PitchErrDeg;
    float Weight;
    float OutputGain;
    float MaxIncrement;
};
static_assert(sizeof(AimShm) == 52, "AimShm layout must remain exactly 52 bytes");

static HANDLE  g_AimMap = nullptr;
static AimShm* g_AimShm = nullptr;
static ULONG64 g_AimRetryAt = 0;
// 共有メモリへ最後に書いた QPC µs 時刻
static ULONG64 g_AimWriteAt = 0;

// ここから下は µs。QPC 由来なので型も単位も揃える
static ULONGLONG g_TrigOnAt = 0;
static ULONGLONG g_TrigOffAt = 0;
static ULONGLONG g_TrigDownAt = 0;
static ULONGLONG g_TrigOkAt = 0;
static ULONGLONG g_TrigTapAt = 0;
static ULONGLONG g_TrigLastShot = 0;
static ULONGLONG g_TrigRejoinAt = 0;
static bool      g_TrigPress = false;
static bool      g_TrigSkip = false;
static ULONG32   g_TrigDelay = 20000;
static ULONG32   g_TrigHold = 70000;
static ULONG32   g_TrigGrace = 150000;

// ===== 離脱猶予 =====
// 照準が外れてからも RT を握り続ける時間 (µs)。
// 一瞬の外れで切らないための本体。ここが「途切れ」の直接の調整点。
// 大きくするほど粘る。大きくしすぎると対象が去った後も撃ち続ける。
// 反応速度とは別枠なので、遅延を詰めてもここは触らない
static const ULONG32 TRIG_GRACE_MIN = 220000;  // 620ms
static const ULONG32 TRIG_GRACE_MAX = 400000;  // 900ms

// 猶予切れで離した直後、対象が戻った時の再押下遅延 (µs)。
// 通常の立ち上がりを待つと繋ぎ目が段になるので詰める
static const ULONG32 TRIG_REJOIN_MIN = 5000;
static const ULONG32 TRIG_REJOIN_MAX = 20000;

// 再押下を短縮するのは解放からこの時間内だけ。過ぎたら通常の立ち上がりへ戻す
static const ULONG32 TRIG_REJOIN_WIN = 500000;

// 繋ぎ直し時の連射下限 (µs)。通常は 150ms だが、繋ぎ目だけ詰める
static const ULONG32 TRIG_GAP_REJOIN = 45000;

// 交戦回数と見送り回数。率が意図どおりか後から数えるためのもの
static ULONG32  g_TrigEng = 0;
static ULONG32  g_TrigSkipN = 0;

// セッションごとの開閉レート係数。起動時に 0.7〜1.8 で 1 回だけ引く。
// 周期全体に掛かるので、セッションによって開閉の頻度そのものが変わる
static float g_HandleScale = 1.f;

// 単調増加の µs 時計。GetTickCount64 の 15.6ms 丸めを避けるために使う
static LARGE_INTEGER g_QpcFreq{};

// 高分解能ウェイタブルタイマ。Sleep(1) の分解能に頼らずに待つ
static HANDLE g_Timer = nullptr;

static inline ULONGLONG QpcUs()
{
    LARGE_INTEGER c;
    QueryPerformanceCounter(&c);
    return (ULONGLONG)((double)c.QuadPart * 1000000.0 / (double)g_QpcFreq.QuadPart);
}

static const wchar_t* kCands[] = {
    L"SolarlandClient-Win64-Shipping.exe",
    L"Farlight84Client-Win64-Shipping.exe",
    L"Farlight84-Win64-Shipping.exe",
    L"Solarland-Win64-Shipping.exe",
    L"Farlight-Win64-Shipping.exe",
    L"Farlight84.exe"
};

static inline bool Plaus2(ULONG64 v)
{
    return v >= 0x10000 && !(v >> 47) && !(v & 7);
}

static void RandStem(wchar_t* out, size_t n)
{
    static const wchar_t* hex = L"0123456789abcdef";
    const int k = 8;
    if (n < (size_t)k + 1) { if (n) out[0] = 0; return; }
    for (int i = 0; i < k; ++i) out[i] = hex[rand() % 16];
    out[k] = 0;
}

static void SideFile(const wchar_t* suffix, wchar_t* out, size_t n)
{
    swprintf_s(out, n, L"%s\\vnesp%s", g_DiagDir.c_str(), suffix);
}

// 置き場所を毎回変える。固定パスは目立つ
static bool PickDir(wchar_t* out, size_t n)
{
    wchar_t tmp[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, tmp)) return false;

    const int k = rand() % 3;

    if (k == 2) {
        wchar_t la[MAX_PATH]{};
        if (GetEnvironmentVariableW(L"LOCALAPPDATA", la, MAX_PATH) > 0) {
            std::wstring d = std::wstring(la) + L"\\Temp";
            if (GetFileAttributesW(d.c_str()) != INVALID_FILE_ATTRIBUTES) {
                wcsncpy_s(out, n, d.c_str(), _TRUNCATE);
                return true;
            }
        }
    }

    if (k == 1) {
        wchar_t stem[16]{};
        RandStem(stem, 16);
        std::wstring d = std::wstring(tmp) + stem;
        if (CreateDirectoryW(d.c_str(), nullptr)) {
            wcsncpy_s(out, n, d.c_str(), _TRUNCATE);
            return true;
        }
    }

    wcsncpy_s(out, n, tmp, _TRUNCATE);
    return true;
}

// 末尾にゴミを足してハッシュを毎回変える。
// PE のローダはセクションテーブルしか見ないので、後置のバイトは無害
static void PadFile(const std::wstring& path)
{
    HANDLE f = CreateFileW(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ, nullptr,
                           OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) return;

    const DWORD n = 256 + (DWORD)(rand() % 3841);
    std::vector<BYTE> b(n);
    for (DWORD i = 0; i < n; ++i) b[i] = (BYTE)(rand() & 0xFF);

    DWORD w = 0;
    WriteFile(f, b.data(), n, &w, nullptr);

    // 更新時刻もばらす。コピー直後は元ファイルと同じ値になる
    FILETIME ft{};
    ULARGE_INTEGER u{};
    u.QuadPart = (ULONGLONG)GetTickCount64() * 10000ULL +
                 (ULONGLONG)(rand() % 100000) * 10000ULL;
    ft.dwLowDateTime  = u.LowPart;
    ft.dwHighDateTime = u.HighPart;
    SetFileTime(f, nullptr, nullptr, &ft);

    CloseHandle(f);
}

// 例外で落ちた時の出力先。VNESP_DIR が無ければ exe の場所
static void CrashDir(wchar_t* out, size_t n)
{
    if (!g_DiagDir.empty()) {
        wcsncpy_s(out, n, g_DiagDir.c_str(), _TRUNCATE);
        return;
    }

    wchar_t p[MAX_PATH]{};
    if (GetModuleFileNameW(nullptr, p, MAX_PATH)) {
        wchar_t* s = wcsrchr(p, L'\\');
        if (s) *s = 0;
    }
    wcsncpy_s(out, n, p, _TRUNCATE);
}

// 落ちた場所を残す。ダイアログは出さない（ゲームの前面を奪わないため）。
// 例外コード・例外アドレス・そのアドレスが属するモジュールを書き、
// 続けてミニダンプを落とす
static LONG WINAPI OnCrash(EXCEPTION_POINTERS* ep)
{
    wchar_t dir[MAX_PATH]{};
    CrashDir(dir, MAX_PATH);

    DWORD code = 0;
    ULONG64 addr = 0;

    if (ep && ep->ExceptionRecord) {
        code = ep->ExceptionRecord->ExceptionCode;
        addr = (ULONG64)ep->ExceptionRecord->ExceptionAddress;
    }

    wchar_t mod[MAX_PATH]{};
    ULONG64 modBase = 0;

    HMODULE hm = nullptr;
    if (addr && GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                                   GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                                   (LPCWSTR)addr, &hm) && hm) {
        modBase = (ULONG64)hm;
        GetModuleFileNameW(hm, mod, MAX_PATH);
    }

    wchar_t line[1024]{};
    swprintf_s(line,
        L"code=%08X addr=%llX base=%llX mod=%s\n"
        L"game=%d gameBase=%llX gameSize=%llX pid=%u\n"
        L"world=%llX gs=%llX pc=%llX pcm=%llX pawn=%llX\n"
        L"ticks=%d ents=%d cross=%d on=%d n=%d gdi=%d trig=%d want=%u\n",
        code, addr, modBase, mod[0] ? mod : L"-",
        g_Proc.Pid() ? 1 : 0, g_Proc.Base(), (ULONG64)g_Proc.Size(), g_Proc.Pid(),
        g_Ctx.World, g_Ctx.GameState, g_Ctx.PC, g_Ctx.PCM, g_Ctx.Pawn,
        g_Esp.Ticks(), g_Esp.Count(), g_Cross ? 1 : 0, g_Esp.CrossOn() ? 1 : 0,
        g_Esp.CrossCount(), g_Esp.GdiCount(), g_Trig ? 1 : 0, g_TrigWant);

    wchar_t path[MAX_PATH]{};
    swprintf_s(path, L"%s\\vnesp_crash.txt", dir);

    char ab[1200]{};
    WideCharToMultiByte(CP_ACP, 0, line, -1, ab, (int)sizeof(ab), nullptr, nullptr);

    HANDLE f = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ, nullptr,
                           CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f != INVALID_HANDLE_VALUE) {
        DWORD wrote = 0;
        WriteFile(f, ab, (DWORD)strlen(ab), &wrote, nullptr);
        CloseHandle(f);
    }

    // スタックが無いと仮説を絞れない。ダンプも残す
    wchar_t dmp[MAX_PATH]{};
    swprintf_s(dmp, L"%s\\vnesp_crash.dmp", dir);

    HANDLE df = CreateFileW(dmp, GENERIC_WRITE, FILE_SHARE_READ, nullptr,
                            CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (df != INVALID_HANDLE_VALUE) {
        MINIDUMP_EXCEPTION_INFORMATION ei{};
        ei.ThreadId = GetCurrentThreadId();
        ei.ExceptionPointers = ep;
        ei.ClientPointers = FALSE;

        MiniDumpWriteDump(GetCurrentProcess(), GetCurrentProcessId(), df,
                          MiniDumpNormal, ep ? &ei : nullptr, nullptr, nullptr);
        CloseHandle(df);
    }

    return EXCEPTION_EXECUTE_HANDLER;
}

static void DumpProcs()
{
    wchar_t p[MAX_PATH]{};
    SideFile(L"_procs.txt", p, MAX_PATH);

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    HANDLE s = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (s != INVALID_HANDLE_VALUE) {
        PROCESSENTRY32W pe{ sizeof(pe) };
        if (Process32FirstW(s, &pe)) {
            do { fwprintf(f, L"%6u  %s\n", pe.th32ProcessID, pe.szExeFile); }
            while (Process32NextW(s, &pe));
        }
        CloseHandle(s);
    }
    fclose(f);
}

// GameState と World の配列候補を残す。オフセット検証用。
// これは数百回の読みを伴うので、診断が切っている間は丸ごと飛ばす
static void DumpArrays(FILE* f, ULONG64 gsPtr)
{
    if (!g_Diag) return;

    fwprintf(f, L"--- world ptrs ---\n");

    for (ULONG64 a = 0; a < 0x400; a += 8) {
        if (!g_Ctx.World) break;

        ULONG64 g = 0;
        if (!g_Proc.Read(g_Ctx.World + a, g) || !Plaus2(g)) continue;

        int32_t n = -1, mx = -1;
        g_Proc.Read(g + ugs::PlayerArray + 8, n);
        g_Proc.Read(g + ugs::PlayerArray + 0x0C, mx);
        if (n <= 0 || n > 200 || mx < n) continue;

        fwprintf(f, L"wp @%llX = %llX n=%d max=%d\n", a, g, n, mx);
    }

    fwprintf(f, L"--- gs arrays ---\n");
    if (!gsPtr) return;

    for (ULONG64 a = 0; a < 0x800; a += 8) {
        ULONG64 arr = 0;
        int32_t n = 0, mx = 0;
        if (!g_Proc.Read(gsPtr + a, arr) || !Plaus2(arr)) continue;
        if (!g_Proc.Read(gsPtr + a + 8, n) || n < 1 || n > 200) continue;
        if (!g_Proc.Read(gsPtr + a + 0x0C, mx) || mx < n || mx > 4096) continue;

        int good = 0;
        for (int32_t i = 0; i < n && i < 8; ++i) {
            ULONG64 ps = 0, pw = 0, rt = 0;
            if (!g_Proc.Read(arr + (ULONG64)i * 8, ps) || !Plaus2(ps)) continue;
            if (!g_Proc.Read(ps + ups::PawnPrivate, pw) || !Plaus2(pw)) continue;
            if (!g_Proc.Read(pw + aactor::RootComponent, rt) || !Plaus2(rt)) continue;
            ++good;
        }

        fwprintf(f, L"arr off=%llX n=%d max=%d good=%d\n", a, n, mx, good);
    }
}

// 診断。既定は無効で、終了時だけは必ず書く（why の頭が 'e'）
static void DumpDiag(const char* why)
{
    if (!g_Diag && !(why && why[0] == 'e')) return;

    wchar_t p[MAX_PATH]{};
    SideFile(L"_diag.txt", p, MAX_PATH);

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"why=%hs live=%d scanned=%d best=%d axis=%d fovAuto=%d fovVert=%d teamOff=%X cand=%X mode=%d myTeam=%u ally=%d teamOk=%d dead=%d deadN=%d downN=%d healN=%d state=%d skel=%d hp=%d\n",
             why ? why : "-", g_Live ? 1 : 0, g_Ue.Scanned() ? 1 : 0, g_Ue.BestScore(),
             g_Esp.FovAxis(), g_FovAuto ? 1 : 0, g_FovVert ? 1 : 0,
             g_Esp.TeamOff(), g_Esp.CandOff(),
             g_Esp.TeamMode(), (unsigned)g_Esp.MyTeam(), g_Esp.AllyCount(),
             g_Esp.TeamFound() ? 1 : 0, g_Dead ? 1 : 0, g_Esp.DeadCount(),
             g_Esp.DownCount(), g_Esp.HealCount(), g_State ? 1 : 0,
             g_Skel ? 1 : 0, g_Hp ? 1 : 0);
    fwprintf(f, L"pid=%u base=%llX rva=%llX rvaOk=%d\n",
             g_Proc.Pid(), g_Proc.Base(), g_Ue.RvaAddr(), g_Ue.RvaOk() ? 1 : 0);
    fwprintf(f, L"World=%llX GS=%llX PC=%llX PCM=%llX Pawn=%llX LP=%llX\n",
             g_Ctx.World, g_Ctx.GameState, g_Ctx.PC, g_Ctx.PCM, g_Ctx.Pawn, g_Ctx.LP);
    fwprintf(f, L"OffPOV=%llX OffFovRel=%llX OffAxis=%llX OffPlayerArray=%llX OffPcm=%llX\n",
             g_Ctx.OffPOV, g_Ctx.OffFovRel, g_Ctx.OffAxis, g_Ctx.OffPlayerArray, g_Ctx.OffPcm);
    fwprintf(f, L"OffRootComp=%llX OffRelLoc=%llX OffName=%llX\n",
             g_Ctx.OffRootComp, g_Ctx.OffRelLoc, g_Ctx.OffName);

    fwprintf(f, L"wnd=%d w=%d h=%d focus=%d\n",
             g_Ov.HaveGame() ? 1 : 0, g_Ov.W(), g_Ov.H(), g_Ov.GameFocused() ? 1 : 0);
    fwprintf(f, L"ticks=%d camFail=%d arrFail=%d skelOk=%d skelFail=%d meshOff=%X meshFail=%d arrSkelFail=%d\n",
             g_Esp.Ticks(), g_Esp.CamFails(), g_Esp.ArrFails(), g_Esp.SkelOk(), g_Esp.SkelFail(),
             g_Esp.MeshOff(), g_Esp.MeshFails(), g_Esp.ArrSkelFails());
    fwprintf(f, L"hpOk=%d hpFail=%d shdOk=%d shdFail=%d fovSrc=%d fovAgree=%d\n",
             g_Esp.HpOk(), g_Esp.HpFail(), g_Esp.ShdOk(), g_Esp.ShdFail(),
             g_Esp.FovSrc(), g_Esp.FovAgree() ? 1 : 0);
    fwprintf(f, L"vis=%d visOff=%X visN=%d visHidden=%d visRound=%d visCand=%d\n",
             g_Vis ? 1 : 0, g_Esp.VisOff(), g_Esp.VisCount(), g_Esp.VisHidden(),
             g_Esp.VisRound(), g_Esp.VisCand());
    fwprintf(f, L"cross=%d on=%d n=%d d=%.0f bt=%.1f pawn=%llX gdi=%d\n",
             g_Cross ? 1 : 0, g_Esp.CrossOn() ? 1 : 0, g_Esp.CrossCount(),
             g_Esp.CrossDist(), g_Esp.CrossBest(), g_Esp.CrossPawn(), g_Esp.GdiCount());

    // トリガー。shm=0 ならコンバーターが居ないか名前が違う
    // held は表示用。読んでいないので 0 でも動作に影響しない
    // eng と skipN は累計。率が意図どおりかはこの 2 つで数える
    // hscale はセッション係数。grace は今回の猶予、rj は繋ぎ直し中か
    fwprintf(f, L"trig=%d shm=%d want=%u seq=%u held=%u have=%u dm=%u scale=%.2f skip=%d eng=%u skipN=%u hscale=%.2f grace=%u rj=%d\n",
             g_Trig ? 1 : 0, g_TrigShm ? 1 : 0, g_TrigWant,
             g_TrigShm ? g_TrigShm->Seq : 0,
             g_TrigShm ? g_TrigShm->Held : 0,
             g_TrigShm ? g_TrigShm->Have : 0,
             g_TrigShm ? g_TrigShm->DistM : 0,
             g_TrigScale, g_TrigSkip ? 1 : 0, g_TrigEng, g_TrigSkipN, g_HandleScale,
             g_TrigGrace,
             (g_TrigRejoinAt && QpcUs() - g_TrigRejoinAt < TRIG_REJOIN_WIN) ? 1 : 0);

    ULONG64 gsPtr = 0;
    int32_t gsArrN = -1, gsArrMx0C = -1, gsArrMx10 = -1;
    if (g_Ctx.World && g_Proc.Read(g_Ctx.World + uworld::GameState, gsPtr) && gsPtr) {
        g_Proc.Read(gsPtr + ugs::PlayerArray + 8, gsArrN);
        g_Proc.Read(gsPtr + ugs::PlayerArray + 0x0C, gsArrMx0C);
        g_Proc.Read(gsPtr + ugs::PlayerArray + 0x10, gsArrMx10);
    }
    fwprintf(f, L"gsPtr=%llX gsArrN=%d gsArrMx0C=%d gsArrMx10=%d\n",
             gsPtr, gsArrN, gsArrMx0C, gsArrMx10);

    int32_t paNum = -1, paMax = -1;
    if (g_Ctx.GameState && g_Ctx.OffPlayerArray) {
        g_Proc.Read(g_Ctx.GameState + g_Ctx.OffPlayerArray + 8, paNum);
        g_Proc.Read(g_Ctx.GameState + g_Ctx.OffPlayerArray + 0x0C, paMax);
    }
    fwprintf(f, L"paNum=%d paMax=%d\n", paNum, paMax);

    FVector  rc{};
    FRotator rr{};
    float    rf = 0.f, rpub = 0.f;
    const int camOk = (g_Ctx.PCM && g_Proc.Read(g_Ctx.PCM + g_Ctx.OffPOV, rc)) ? 1 : 0;
    const int rotOk = (g_Ctx.PCM && g_Proc.Read(g_Ctx.PCM + g_Ctx.OffPOV + pov::Rotation, rr)) ? 1 : 0;
    const int fovOk = (g_Ctx.PCM && g_Proc.Read(g_Ctx.PCM + g_Ctx.OffPOV + g_Ctx.OffFovRel, rf)) ? 1 : 0;
    g_Proc.Read(g_Ctx.PCM + apcm::CameraCacheFov, rpub);
    fwprintf(f, L"raw camOk=%d rotOk=%d fovOk=%d\n", camOk, rotOk, fovOk);
    fwprintf(f, L"raw loc=%.1f %.1f %.1f rot=%.1f %.1f fov=%.2f fovPub=%.2f\n",
             rc.X, rc.Y, rc.Z, rr.Pitch, rr.Yaw, rf, rpub);

    const FVector cl = g_Esp.CamLoc();
    fwprintf(f, L"cam=%.1f %.1f %.1f fov=%.2f n=%d\n",
             cl.X, cl.Y, cl.Z, g_Esp.CamFov(), g_Esp.Count());

    DumpArrays(f, gsPtr);

    for (const auto& t : g_Ue.Trace())
        fwprintf(f, L"trace %hs\n", t.c_str());

    for (const auto& c : g_Ue.Top())
        fwprintf(f, L"cand slot=%llX val=%llX score=%d\n", c.Slot, c.Val, c.Score);

    fclose(f);
}

// フレーム間隔の実測。Phase 0 の比較用に追記していく。
// 平均が 8ms を大きく超えるなら描画、最大だけ跳ねるなら書き出し
static void DumpFrame(double avg, ULONG64 max, ULONG64 n)
{
    if (!g_Diag) return;

    wchar_t p[MAX_PATH]{};
    SideFile(L"_frame.txt", p, MAX_PATH);

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"a") != 0 || !f) return;

    fwprintf(f, L"avg=%.2f max=%llu n=%llu\n", avg, max, n);
    fclose(f);
}

static bool RelaunchRandom()
{
    wchar_t mark[8]{};
    if (GetEnvironmentVariableW(L"VNESP_RAND", mark, 8) > 0) return false;

    wchar_t self[MAX_PATH]{};
    if (!GetModuleFileNameW(nullptr, self, MAX_PATH)) return false;

    wchar_t dir[MAX_PATH]{};
    if (!PickDir(dir, MAX_PATH)) return false;

    wchar_t stem[16]{};
    RandStem(stem, 16);

    std::wstring dst = std::wstring(dir) + L"\\" + stem + L".exe";
    if (!CopyFileW(self, dst.c_str(), FALSE)) return false;

    PadFile(dst);

    wchar_t self2[MAX_PATH]{};
    wcscpy_s(self2, self);
    wchar_t* s = wcsrchr(self2, L'\\');
    if (s) *s = 0;

    SetEnvironmentVariableW(L"VNESP_RAND", L"1");
    SetEnvironmentVariableW(L"VNESP_DIR", self2);

    wchar_t cmd[MAX_PATH * 2]{};
    swprintf_s(cmd, L"\"%s\"", dst.c_str());

    STARTUPINFOW si{ sizeof(si) };
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(dst.c_str(), cmd, nullptr, nullptr, FALSE,
                        0, nullptr, dir, &si, &pi))
        return false;

    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return true;
}

// メニューは内容が変わらないのでブラシを 1 度だけ作る
static HBRUSH g_MenuBg   = nullptr;
static HBRUSH g_ChromeBg = nullptr;
static HBRUSH g_DotLive  = nullptr;
static HBRUSH g_DotWait  = nullptr;
static HPEN   g_ChromePen = nullptr;

static void FreeChrome()
{
    if (g_MenuBg)   { DeleteObject(g_MenuBg);   g_MenuBg = nullptr; }
    if (g_ChromeBg) { DeleteObject(g_ChromeBg); g_ChromeBg = nullptr; }
    if (g_DotLive)  { DeleteObject(g_DotLive);  g_DotLive = nullptr; }
    if (g_DotWait)  { DeleteObject(g_DotWait);  g_DotWait = nullptr; }
    if (g_ChromePen){ DeleteObject(g_ChromePen); g_ChromePen = nullptr; }
    if (g_PanelBg) { DeleteObject(g_PanelBg); g_PanelBg = nullptr; }
    if (g_PanelRowBg) { DeleteObject(g_PanelRowBg); g_PanelRowBg = nullptr; }
    if (g_PanelDisabledBg) {
        DeleteObject(g_PanelDisabledBg);
        g_PanelDisabledBg = nullptr;
    }
    if (g_PanelBorderPen) {
        DeleteObject(g_PanelBorderPen);
        g_PanelBorderPen = nullptr;
    }
    if (g_PanelTrackPen) { DeleteObject(g_PanelTrackPen); g_PanelTrackPen = nullptr; }
    if (g_PanelMarkerPen) { DeleteObject(g_PanelMarkerPen); g_PanelMarkerPen = nullptr; }
    if (g_PanelMarkerBrush) {
        DeleteObject(g_PanelMarkerBrush);
        g_PanelMarkerBrush = nullptr;
    }
    if (g_PanelFont) { DeleteObject(g_PanelFont); g_PanelFont = nullptr; }
}

static const wchar_t* FovAxisName()
{
    if (!g_FovAuto) return g_FovVert ? L"v" : L"h";
    return L"auto";
}

static void FormatKey(ULONG32 key, wchar_t* output, size_t outputCount);

static void Menu(HDC dc, int w)
{
    static const wchar_t* const labels[KEY_PANEL] = {
        L"ESP", L"box", L"name", L"dist", L"menu", L"fov axis",
        L"team", L"dead", L"skel", L"hp/shd", L"cross", L"trig",
        L"reload", L"quit", L"vis", L"ally", L"state", L"diag", L"aim"
    };
    const int n = KEY_PANEL;

    const int right = w - 12;
    const int left  = right - 132;

    RECT r{ left, 30, right, 50 + 18 * n + 30 };
    FillRect(dc, &r, g_MenuBg);

    SetTextColor(dc, RGB(225, 225, 225));
    for (int i = 0; i < n; ++i) {
        wchar_t key[32]{};
        wchar_t line[64]{};
        FormatKey(g_Cfg.Key[i], key, sizeof(key) / sizeof(key[0]));
        swprintf_s(line, L"%s %s", key, labels[i]);
        TextOutW(dc, left + 8, 40 + i * 18, line, (int)wcslen(line));
    }

    wchar_t st[280]{};
    wsprintfW(st, L"esp:%d box:%d tgt:%d dead:%d down:%d skel:%d hp:%d vis:%d cross:%d trig:%d aim:%d diag:%d fov:%d%s axis:%s team:%d ally:%d state:%d",
              g_Cfg.Esp ? 1 : 0, g_Cfg.Box ? 1 : 0, g_Esp.Count(), g_Esp.DeadCount(),
              g_Esp.DownCount(), g_Skel ? 1 : 0, g_Hp ? 1 : 0, g_Vis ? 1 : 0,
              g_Cross ? 1 : 0, g_Trig ? 1 : 0, g_AimAssist ? 1 : 0, g_Diag ? 1 : 0,
              (int)g_Esp.CamFov(), g_FovVert ? L"v" : L"h", FovAxisName(),
              g_Esp.TeamFound() ? 1 : 0, g_Cfg.AllyEsp ? 1 : 0, g_State ? 1 : 0);
    SetTextColor(dc, RGB(140, 190, 255));
    TextOutW(dc, left + 8, 40 + n * 18 + 2, st, (int)wcslen(st));
}

static void Chrome(HDC dc, int w, int h)
{
    HGDIOBJ op = SelectObject(dc, g_ChromePen);
    HGDIOBJ ob = SelectObject(dc, GetStockObject(NULL_BRUSH));
    Rectangle(dc, 2, 2, w - 2, h - 2);
    SelectObject(dc, ob);
    SelectObject(dc, op);

    RECT d{ w / 2 - 1, h / 2 - 1, w / 2 + 2, h / 2 + 2 };
    FillRect(dc, &d, g_Live ? g_DotLive : g_DotWait);

    wchar_t tm[24]{};
    switch (g_Esp.TeamMode()) {
    case 1:  wsprintfW(tm, L"T%u/%d", (unsigned)g_Esp.MyTeam(), g_Esp.AllyCount()); break;
    case 3:  wsprintfW(tm, L"P%d", g_Esp.AllyCount()); break;
    case 2:  wsprintfW(tm, L"A%d", g_Esp.AllyCount()); break;
    default:
        if (g_Esp.TeamFound()) wsprintfW(tm, L"S/%X", g_Esp.TeamOff());
        else                   wsprintfW(tm, L"0");
        break;
    }

    // トリガー。shm は相手側の存在、w は今の出力 (0 未関与 / 1 押下 / 2 解放)
    wchar_t tg[32]{};
    wsprintfW(tg, L"%s%u", g_TrigShm ? L"ok/" : L"no/", g_TrigWant);
    wchar_t aim[32]{};
    wsprintfW(aim, L"%s%d/%d",
              g_AimShm ? L"ok/" : L"no/",
              g_AimAssist ? 1 : 0,
              (g_AimShm && g_AimShm->Active) ? 1 : 0);

    wchar_t st[640]{};

    if (!g_Ov.HaveGame())
        wsprintfW(st, L"vnesp pid=%u | no window | tgt:%d", GetCurrentProcessId(), g_Esp.Count());
    else if (!g_Live)
        wsprintfW(st, L"vnesp pid=%u | waiting (F10 reload) | tgt:%d", GetCurrentProcessId(), g_Esp.Count());
    else
        wsprintfW(st, L"vnesp pid=%u | tgt:%d dead:%d down:%d heal:%d | skel:%d ok:%d ng:%d | hp:%d ok:%d ng:%d | shd ok:%d ng:%d | fov:%d%s axis:%s ag:%d | vis:%d/%d off:%X r:%d/%d | cross:%d/%d %dm | trig:%s | aim:%s | team:%s | allyEsp:%d | state:%d | camFail:%d",
                  GetCurrentProcessId(), g_Esp.Count(), g_Esp.DeadCount(), g_Esp.DownCount(),
                  g_Esp.HealCount(), g_Skel ? 1 : 0,
                  g_Esp.SkelOk(), g_Esp.SkelFail(), g_Hp ? 1 : 0, g_Esp.HpOk(), g_Esp.HpFail(),
                  g_Esp.ShdOk(), g_Esp.ShdFail(),
                  (int)g_Esp.CamFov(), g_FovVert ? L"v" : L"h", FovAxisName(),
                  g_Esp.FovAgree() ? 1 : 0,
                  g_Esp.VisCount(), g_Esp.VisHidden(), g_Esp.VisOff(),
                  g_Esp.VisRound(), g_Esp.VisCand(),
                  g_Esp.CrossOn() ? 1 : 0, g_Esp.CrossCount(), (int)(g_Esp.CrossDist() + 0.5f),
                  tg, aim, tm, g_Cfg.AllyEsp ? 1 : 0, g_State ? 1 : 0, g_Esp.CamFails());

    RECT r{ 8, 6, 8 + 8 * (int)wcslen(st) + 12, 24 };
    FillRect(dc, &r, g_ChromeBg);

    SetTextColor(dc, g_Live ? RGB(120, 255, 160) : RGB(255, 200, 90));
    TextOutW(dc, 12, 8, st, (int)wcslen(st));
}

static int Jitter(int base, int span)
{
    return base + (int)(rand() % (span + 1));
}

// 周期用。セッション係数を掛けて、セッションごとに開閉レートを変える
static int JitterS(int base, int span)
{
    const int b = (int)((float)base * g_HandleScale);
    const int s = (int)((float)span * g_HandleScale);
    return b + (int)(rand() % (s + 1));
}

// 何も出さない間は消した 1 枚だけ描いて、以降は BitBlt ごと省く。
// レイヤード + カラーキーは 1 枚ごとに全画面合成が走るので、
// 描く物が無いフレームを流すのは丸損
static bool g_Cleared = false;

static const int PANEL_WIDTH = 260;
static const int PANEL_TITLE_HEIGHT = 22;
static const int PANEL_ROW_HEIGHT = 18;

enum PanelRowKind {
    PANEL_SECTION,
    PANEL_AIM_TOGGLE,
    PANEL_AIM_SETTING,
    PANEL_KEY,
    PANEL_TOGGLE,
    PANEL_ESP_SETTING,
    PANEL_BUTTON
};

enum PanelButtonId {
    PANEL_RESET_AIM,
    PANEL_RESET_KEYS,
    PANEL_SAVE,
    PANEL_CLOSE,
    PANEL_RESET_ALL
};

enum EspToggleId {
    TOGGLE_LITE,
    TOGGLE_ESP,
    TOGGLE_BOX,
    TOGGLE_NAME,
    TOGGLE_DIST,
    TOGGLE_TEAM,
    TOGGLE_DEAD,
    TOGGLE_SKEL,
    TOGGLE_HP,
    TOGGLE_CROSS,
    TOGGLE_VIS,
    TOGGLE_ALLY,
    TOGGLE_STATE,
    TOGGLE_MENU,
    TOGGLE_DIAG,
    TOGGLE_COUNT
};

struct PanelRow {
    PanelRowKind Kind;
    int Index;
    int Y;
};

static const wchar_t* const kToggleLabels[TOGGLE_COUNT] = {
    L"軽量モード", L"ESP", L"Box", L"Name", L"表示距離", L"Team", L"Dead",
    L"Skeleton", L"HP", L"Cross", L"Visibility", L"Ally ESP",
    L"State", L"Menu", L"Diagnostics"
};
static const bool kToggleDefaults[TOGGLE_COUNT] = {
    false, true, true, true, true, true, true, true, true, true,
    false, false, true, true, false
};

static const wchar_t* const kKeyLabels[KEY_COUNT] = {
    L"ESP", L"Box", L"Name", L"Distance", L"Menu", L"FOV axis",
    L"Team", L"Dead", L"Skeleton", L"HP", L"Cross", L"Trigger",
    L"Reload", L"Quit", L"Visibility", L"Ally ESP", L"State",
    L"Diagnostics", L"Aim assist", L"Panel"
};

static float AimSettingValue(int id)
{
    switch (id) {
    case AIM_GAIN: return g_Cfg.AimGain;
    case AIM_NEAR_FULL_DEG: return g_Cfg.AimNearFullDeg;
    case AIM_NEAR_ZERO_DEG: return g_Cfg.AimNearZeroDeg;
    case AIM_SETTLE_DEG: return g_Cfg.AimSettleDeg;
    case AIM_SETTLE_MS: return (float)g_Cfg.AimSettleMs;
    case AIM_MAX_DIST_M: return g_Cfg.AimMaxDistM;
    case AIM_CLAMP_DEG: return g_Cfg.AimClampDeg;
    case AIM_SKIP_RATE: return g_Cfg.AimSkipRate;
    case AIM_OUTPUT_GAIN: return g_Cfg.AimOutputGain;
    default: return 0.f;
    }
}

static void SetAimSetting(int id, float value)
{
    if (id < 0 || id >= AIM_SETTING_COUNT) return;
    const AimSettingSpec& spec = AIM_SETTING_SPECS[id];
    value = std::clamp(value, spec.Minimum, spec.Maximum);
    switch (id) {
    case AIM_GAIN: g_Cfg.AimGain = value; break;
    case AIM_NEAR_FULL_DEG: g_Cfg.AimNearFullDeg = value; break;
    case AIM_NEAR_ZERO_DEG: g_Cfg.AimNearZeroDeg = value; break;
    case AIM_SETTLE_DEG: g_Cfg.AimSettleDeg = value; break;
    case AIM_SETTLE_MS: g_Cfg.AimSettleMs = (int)(value + 0.5f); break;
    case AIM_MAX_DIST_M: g_Cfg.AimMaxDistM = value; break;
    case AIM_CLAMP_DEG: g_Cfg.AimClampDeg = value; break;
    case AIM_SKIP_RATE: g_Cfg.AimSkipRate = value; break;
    case AIM_OUTPUT_GAIN: g_Cfg.AimOutputGain = value; break;
    default: break;
    }
    if (id == AIM_NEAR_FULL_DEG && g_Cfg.AimNearFullDeg >= g_Cfg.AimNearZeroDeg) {
        g_Cfg.AimNearZeroDeg = std::min(
            AIM_SETTING_SPECS[AIM_NEAR_ZERO_DEG].Maximum,
            g_Cfg.AimNearFullDeg + AIM_SETTING_SPECS[AIM_NEAR_ZERO_DEG].Step);
    }
    else if (id == AIM_NEAR_ZERO_DEG && g_Cfg.AimNearZeroDeg <= g_Cfg.AimNearFullDeg) {
        g_Cfg.AimNearFullDeg = std::max(
            AIM_SETTING_SPECS[AIM_NEAR_FULL_DEG].Minimum,
            g_Cfg.AimNearZeroDeg - AIM_SETTING_SPECS[AIM_NEAR_FULL_DEG].Step);
    }
}

static float EspSettingValue(int id)
{
    switch (id) {
    case ESP_SKEL_DIST_M: return g_Cfg.SkelMaxDistM;
    case ESP_HP_DIST_M: return g_Cfg.HpMaxDistM;
    case ESP_DETAIL_DIST_M: return g_Cfg.DetailDistM;
    default: return 0.f;
    }
}

static void SetEspSetting(int id, float value)
{
    if (id < 0 || id >= ESP_SETTING_COUNT) return;
    const AimSettingSpec& spec = ESP_SETTING_SPECS[id];
    value = std::clamp(value, spec.Minimum, spec.Maximum);
    switch (id) {
    case ESP_SKEL_DIST_M: g_Cfg.SkelMaxDistM = value; break;
    case ESP_HP_DIST_M: g_Cfg.HpMaxDistM = value; break;
    case ESP_DETAIL_DIST_M: g_Cfg.DetailDistM = value; break;
    default: break;
    }
}

static bool ToggleValue(int id)
{
    switch (id) {
    case TOGGLE_LITE: return g_Cfg.LiteMode;
    case TOGGLE_ESP: return g_Cfg.Esp;
    case TOGGLE_BOX: return g_Cfg.Box;
    case TOGGLE_NAME: return g_Cfg.Name;
    case TOGGLE_DIST: return g_Cfg.Dist;
    case TOGGLE_TEAM: return g_TeamCol;
    case TOGGLE_DEAD: return g_Dead;
    case TOGGLE_SKEL: return g_Skel;
    case TOGGLE_HP: return g_Hp;
    case TOGGLE_CROSS: return g_Cross;
    case TOGGLE_VIS: return g_Vis;
    case TOGGLE_ALLY: return g_Cfg.AllyEsp;
    case TOGGLE_STATE: return g_State;
    case TOGGLE_MENU: return g_Cfg.Menu;
    case TOGGLE_DIAG: return g_Diag;
    default: return false;
    }
}

static bool ToggleEnabled(int id)
{
    if (g_Cfg.Esp) return true;
    switch (id) {
    case TOGGLE_LITE:
        return true;
    case TOGGLE_BOX:
    case TOGGLE_NAME:
    case TOGGLE_DIST:
    case TOGGLE_TEAM:
    case TOGGLE_DEAD:
    case TOGGLE_SKEL:
    case TOGGLE_HP:
    case TOGGLE_CROSS:
    case TOGGLE_ALLY:
    case TOGGLE_STATE:
        return false;
    default:
        return true;
    }
}

static bool g_LitePrevMenu = true;
static bool g_LitePrevCross = true;
static bool g_LitePrevState = true;
static bool g_LitePrevVis = false;
static bool g_LitePrevDiag = false;

static void SetToggleValue(int id, bool value);

static void SetLiteMode(bool on)
{
    if (on == g_Cfg.LiteMode) return;

    if (on) {
        g_LitePrevMenu = g_Cfg.Menu;
        g_LitePrevCross = g_Cross;
        g_LitePrevState = g_State;
        g_LitePrevVis = g_Vis;
        g_LitePrevDiag = g_Diag;

        SetToggleValue(TOGGLE_MENU, false);
        SetToggleValue(TOGGLE_CROSS, false);
        SetToggleValue(TOGGLE_STATE, false);
        SetToggleValue(TOGGLE_VIS, false);
        SetToggleValue(TOGGLE_DIAG, false);
    }
    else {
        SetToggleValue(TOGGLE_MENU, g_LitePrevMenu);
        SetToggleValue(TOGGLE_CROSS, g_LitePrevCross);
        SetToggleValue(TOGGLE_STATE, g_LitePrevState);
        SetToggleValue(TOGGLE_VIS, g_LitePrevVis);
        SetToggleValue(TOGGLE_DIAG, g_LitePrevDiag);
    }

    g_Cfg.LiteMode = on;
}

static void SetToggleValue(int id, bool value)
{
    switch (id) {
    case TOGGLE_LITE:
        SetLiteMode(value);
        break;
    case TOGGLE_ESP: g_Cfg.Esp = value; break;
    case TOGGLE_BOX: g_Cfg.Box = value; break;
    case TOGGLE_NAME: g_Cfg.Name = value; break;
    case TOGGLE_DIST: g_Cfg.Dist = value; break;
    case TOGGLE_TEAM: g_TeamCol = value; break;
    case TOGGLE_DEAD: g_Dead = value; break;
    case TOGGLE_SKEL: g_Skel = value; break;
    case TOGGLE_HP: g_Hp = value; break;
    case TOGGLE_CROSS: g_Cross = value; break;
    case TOGGLE_VIS:
        if (g_Vis != value) {
            g_Vis = value;
            g_Esp.ResetVis();
        }
        break;
    case TOGGLE_ALLY: g_Cfg.AllyEsp = value; break;
    case TOGGLE_STATE: g_State = value; break;
    case TOGGLE_MENU: g_Cfg.Menu = value; break;
    case TOGGLE_DIAG:
        if (g_Diag != value) {
            g_Diag = value;
            g_Esp.SetDiag(g_Diag ? g_DiagDir : std::wstring());
        }
        break;
    default: break;
    }
}

static void SetRuntimeDefaults()
{
    g_Cfg = Config{};
    g_LitePrevMenu = true;
    g_LitePrevCross = true;
    g_LitePrevState = true;
    g_LitePrevVis = false;
    g_LitePrevDiag = false;
    g_TeamCol = true;
    g_Dead = true;
    g_Skel = true;
    g_Hp = true;
    g_Cross = true;
    g_Trig = true;
    g_AimAssist = false;
    g_State = true;
    g_Vis = false;
    g_Diag = false;
    g_FovVert = true;
    g_FovAuto = true;
}

static void MarkConfigDirty()
{
    g_ConfigDirty = true;
    g_ConfigSaveAt = GetTickCount64() + 500;
    g_ConfigSaveError = false;
}

static bool ParseFloat(const std::string& value, float& result)
{
    char* end = nullptr;
    const float parsed = std::strtof(value.c_str(), &end);
    if (end == value.c_str() || !end || *end != '\0' || !std::isfinite(parsed))
        return false;
    result = parsed;
    return true;
}

static bool ParseInt(const std::string& value, int& result)
{
    char* end = nullptr;
    const long parsed = std::strtol(value.c_str(), &end, 10);
    if (end == value.c_str() || !end || *end != '\0' ||
        parsed < (long)INT_MIN || parsed > (long)INT_MAX)
        return false;
    result = (int)parsed;
    return true;
}

static bool ParseBool(const std::string& value, bool& result)
{
    if (value == "1" || value == "true") { result = true; return true; }
    if (value == "0" || value == "false") { result = false; return true; }
    return false;
}

static void Trim(std::string& value)
{
    const size_t first = value.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) { value.clear(); return; }
    const size_t last = value.find_last_not_of(" \t\r\n");
    value = value.substr(first, last - first + 1);
}

static void ResetAimSettings()
{
    for (int i = 0; i < AIM_SETTING_COUNT; ++i)
        SetAimSetting(i, AIM_SETTING_SPECS[i].DefaultValue);
    g_AimAssist = false;
}

static void ResetEspSettings()
{
    for (int i = 0; i < ESP_SETTING_COUNT; ++i)
        SetEspSetting(i, ESP_SETTING_SPECS[i].DefaultValue);
}

static void ResetKeySettings()
{
    const Config defaults{};
    for (int i = 0; i < KEY_COUNT; ++i)
        g_Cfg.Key[i] = defaults.Key[i];
}

static void ResetAllSettings()
{
    g_KeyCapture = -1;
    g_ResetAllConfirm = false;
    g_PanelScroll = 0;
    g_PanelScrollKey = 0;
    g_PanelScrollRepeatAt = 0;
    SetRuntimeDefaults();
    g_Esp.ResetVis();
    g_Esp.ResetAimTarget();
    g_Esp.SetDiag(std::wstring());
    g_ConfigDirty = true;
    g_ConfigSaveError = false;
}

static void ApplyConfigEntry(const std::string& name, const std::string& value)
{
    float number = 0.f;
    int integer = 0;
    bool boolean = false;

    for (int i = 0; i < AIM_SETTING_COUNT; ++i) {
        if (name == AIM_SETTING_SPECS[i].Name) {
            const AimSettingSpec& spec = AIM_SETTING_SPECS[i];
            if (i == AIM_SETTLE_MS) {
                if (!ParseInt(value, integer)) integer = (int)spec.DefaultValue;
                SetAimSetting(i, (float)std::clamp(integer,
                    (int)spec.Minimum, (int)spec.Maximum));
            }
            else {
                if (!ParseFloat(value, number)) number = spec.DefaultValue;
                SetAimSetting(i, std::clamp(number, spec.Minimum, spec.Maximum));
            }
            return;
        }
    }

    for (int i = 0; i < ESP_SETTING_COUNT; ++i) {
        if (name == ESP_SETTING_SPECS[i].Name) {
            const AimSettingSpec& spec = ESP_SETTING_SPECS[i];
            if (!ParseFloat(value, number)) number = spec.DefaultValue;
            SetEspSetting(i, std::clamp(number, spec.Minimum, spec.Maximum));
            return;
        }
    }

    if (name.size() >= 4 && name.compare(0, 3, "Key") == 0) {
        int index = -1;
        if (ParseInt(name.substr(3), index) && index >= 0 && index < KEY_COUNT) {
            if (!ParseInt(value, integer)) integer = (int)Config{}.Key[index];
            g_Cfg.Key[index] = (ULONG32)std::clamp(integer, 0, 255);
        }
        return;
    }

    if (name == "PanelRight" || name == "PanelTop") {
        if (!ParseInt(value, integer)) integer = name == "PanelRight" ? 12 : 30;
        if (name == "PanelRight") g_Cfg.PanelRight = std::max(0, integer);
        else g_Cfg.PanelTop = std::max(0, integer);
        return;
    }

    int toggle = -1;
    if (name == "Esp") toggle = TOGGLE_ESP;
    else if (name == "Box") toggle = TOGGLE_BOX;
    else if (name == "Name") toggle = TOGGLE_NAME;
    else if (name == "Dist") toggle = TOGGLE_DIST;
    else if (name == "Team") toggle = TOGGLE_TEAM;
    else if (name == "Dead") toggle = TOGGLE_DEAD;
    else if (name == "Skel") toggle = TOGGLE_SKEL;
    else if (name == "Hp") toggle = TOGGLE_HP;
    else if (name == "Cross") toggle = TOGGLE_CROSS;
    else if (name == "Vis") toggle = TOGGLE_VIS;
    else if (name == "Ally") toggle = TOGGLE_ALLY;
    else if (name == "State") toggle = TOGGLE_STATE;
    else if (name == "Menu") toggle = TOGGLE_MENU;
    else if (name == "Diag") toggle = TOGGLE_DIAG;

    if (toggle >= 0) {
        if (!ParseBool(value, boolean)) boolean = kToggleDefaults[toggle];
        SetToggleValue(toggle, boolean);
        return;
    }

    if (name == "Trig") {
        if (!ParseBool(value, boolean)) boolean = true;
        g_Trig = boolean;
    }
    else if (name == "AimAssist") {
        if (!ParseBool(value, boolean)) boolean = false;
        g_AimAssist = boolean;
    }
    else if (name == "FovVert") {
        if (!ParseBool(value, boolean)) boolean = true;
        g_FovVert = boolean;
    }
    else if (name == "FovAuto") {
        if (!ParseBool(value, boolean)) boolean = true;
        g_FovAuto = boolean;
    }
    else if (name == "Lite") {
        if (!ParseBool(value, boolean)) boolean = false;
        g_Cfg.LiteMode = boolean;
    }
}

static void LoadConfig()
{
    SetRuntimeDefaults();
    g_ConfigPath = g_DiagDir + L"\\vnesp_cfg.txt";
    HANDLE file = CreateFileW(g_ConfigPath.c_str(), GENERIC_READ, FILE_SHARE_READ,
                              nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;

    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size) || size.QuadPart < 0 || size.QuadPart > 65536) {
        CloseHandle(file);
        return;
    }
    std::string contents((size_t)size.QuadPart, '\0');
    DWORD read = 0;
    const BOOL ok = contents.empty() ||
        (ReadFile(file, &contents[0], (DWORD)contents.size(), &read, nullptr) &&
         read == contents.size());
    CloseHandle(file);
    if (!ok) return;
    if (contents.size() >= 3 &&
        (unsigned char)contents[0] == 0xEF &&
        (unsigned char)contents[1] == 0xBB &&
        (unsigned char)contents[2] == 0xBF)
        contents.erase(0, 3);

    std::istringstream input(contents);
    std::string line;
    while (std::getline(input, line)) {
        const size_t comment = line.find('#');
        if (comment != std::string::npos) line.erase(comment);
        const size_t equal = line.find('=');
        if (equal == std::string::npos) continue;
        std::string name = line.substr(0, equal);
        std::string value = line.substr(equal + 1);
        Trim(name);
        Trim(value);
        if (!name.empty()) ApplyConfigEntry(name, value);
    }

    if (g_Cfg.LiteMode) {
        g_LitePrevMenu = g_Cfg.Menu;
        g_LitePrevCross = g_Cross;
        g_LitePrevState = g_State;
        g_LitePrevVis = g_Vis;
        g_LitePrevDiag = g_Diag;
        SetToggleValue(TOGGLE_MENU, false);
        SetToggleValue(TOGGLE_CROSS, false);
        SetToggleValue(TOGGLE_STATE, false);
        SetToggleValue(TOGGLE_VIS, false);
        SetToggleValue(TOGGLE_DIAG, false);
    }
}

static bool SaveConfig()
{
    if (g_ConfigPath.empty()) return false;

    std::ostringstream text;
    text.imbue(std::locale::classic());
    text << std::setprecision(9);
    text << "# vnesp settings\n";
    for (int i = 0; i < AIM_SETTING_COUNT; ++i)
        text << AIM_SETTING_SPECS[i].Name << '=' << AimSettingValue(i) << '\n';
    for (int i = 0; i < ESP_SETTING_COUNT; ++i)
        text << ESP_SETTING_SPECS[i].Name << '=' << EspSettingValue(i) << '\n';
    text << "AimAssist=" << (g_AimAssist ? 1 : 0) << '\n';
    text << "Esp=" << (g_Cfg.Esp ? 1 : 0) << '\n';
    text << "Box=" << (g_Cfg.Box ? 1 : 0) << '\n';
    text << "Name=" << (g_Cfg.Name ? 1 : 0) << '\n';
    text << "Dist=" << (g_Cfg.Dist ? 1 : 0) << '\n';
    text << "Team=" << (g_TeamCol ? 1 : 0) << '\n';
    text << "Dead=" << (g_Dead ? 1 : 0) << '\n';
    text << "Skel=" << (g_Skel ? 1 : 0) << '\n';
    text << "Hp=" << (g_Hp ? 1 : 0) << '\n';
    text << "Cross=" << ((g_Cfg.LiteMode ? g_LitePrevCross : g_Cross) ? 1 : 0) << '\n';
    text << "Vis=" << ((g_Cfg.LiteMode ? g_LitePrevVis : g_Vis) ? 1 : 0) << '\n';
    text << "Ally=" << (g_Cfg.AllyEsp ? 1 : 0) << '\n';
    text << "State=" << ((g_Cfg.LiteMode ? g_LitePrevState : g_State) ? 1 : 0) << '\n';
    text << "Menu=" << ((g_Cfg.LiteMode ? g_LitePrevMenu : g_Cfg.Menu) ? 1 : 0) << '\n';
    text << "Diag=" << ((g_Cfg.LiteMode ? g_LitePrevDiag : g_Diag) ? 1 : 0) << '\n';
    text << "Trig=" << (g_Trig ? 1 : 0) << '\n';
    text << "FovVert=" << (g_FovVert ? 1 : 0) << '\n';
    text << "FovAuto=" << (g_FovAuto ? 1 : 0) << '\n';
    text << "Lite=" << (g_Cfg.LiteMode ? 1 : 0) << '\n';
    text << "PanelRight=" << g_Cfg.PanelRight << '\n';
    text << "PanelTop=" << g_Cfg.PanelTop << '\n';
    for (int i = 0; i < KEY_COUNT; ++i)
        text << "Key" << i << '=' << g_Cfg.Key[i] << '\n';

    const std::string data = text.str();
    std::wstring temporary = g_ConfigPath + L".tmp";
    HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr,
                              CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    DWORD written = 0;
    const BOOL ok = WriteFile(file, data.data(), (DWORD)data.size(), &written, nullptr) &&
                    written == data.size();
    const BOOL flushed = ok && FlushFileBuffers(file);
    CloseHandle(file);
    if (!flushed) return false;
    return MoveFileExW(temporary.c_str(), g_ConfigPath.c_str(),
                       MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != FALSE;
}

static void SaveConfigNow()
{
    g_ConfigSaveError = !SaveConfig();
    g_ConfigDirty = g_ConfigSaveError;
    if (g_ConfigDirty) g_ConfigSaveAt = GetTickCount64() + 500;
}

static bool BuildPanelRows(PanelRow* rows, int capacity, int& count)
{
    count = 0;
    auto add = [&](PanelRowKind kind, int index) {
        if (count >= capacity) return false;
        rows[count] = { kind, index, PANEL_TITLE_HEIGHT + 4 + count * PANEL_ROW_HEIGHT };
        ++count;
        return true;
    };
    if (!add(PANEL_SECTION, 0) || !add(PANEL_AIM_TOGGLE, 0)) return false;
    for (int i = 0; i < AIM_SETTING_COUNT; ++i)
        if (!add(PANEL_AIM_SETTING, i)) return false;
    if (!add(PANEL_BUTTON, PANEL_RESET_AIM) ||
        !add(PANEL_SECTION, 1)) return false;
    for (int i = 0; i < KEY_COUNT; ++i)
        if (!add(PANEL_KEY, i)) return false;
    if (!add(PANEL_BUTTON, PANEL_RESET_KEYS) ||
        !add(PANEL_SECTION, 2)) return false;
    for (int i = 0; i < TOGGLE_COUNT; ++i)
        if (!add(PANEL_TOGGLE, i)) return false;
    if (!add(PANEL_SECTION, 3)) return false;
    for (int i = 0; i < ESP_SETTING_COUNT; ++i)
        if (!add(PANEL_ESP_SETTING, i)) return false;
    return add(PANEL_BUTTON, PANEL_SAVE) &&
           add(PANEL_BUTTON, PANEL_CLOSE) &&
           add(PANEL_BUTTON, PANEL_RESET_ALL);
}

static int PanelContentHeight()
{
    PanelRow rows[64]{};
    int count = 0;
    BuildPanelRows(rows, 64, count);
    return PANEL_TITLE_HEIGHT + 8 + count * PANEL_ROW_HEIGHT;
}

static int PanelHeight()
{
    const int available = std::max(0, g_Ov.H() - 20);
    return std::min(PanelContentHeight(), available);
}

static int PanelMaxScroll()
{
    return std::max(0, PanelContentHeight() - PanelHeight());
}

static void ApplyPanelScrollKey(int key)
{
    switch (key) {
    case VK_UP: g_PanelScroll -= PANEL_ROW_HEIGHT; break;
    case VK_DOWN: g_PanelScroll += PANEL_ROW_HEIGHT; break;
    case VK_PRIOR: g_PanelScroll -= PanelHeight() * 4 / 5; break;
    case VK_NEXT: g_PanelScroll += PanelHeight() * 4 / 5; break;
    default: break;
    }
    g_PanelScroll = std::clamp(g_PanelScroll, 0, PanelMaxScroll());
}

static void SetSettingsPanelOpen(bool open)
{
    g_KeyCapture = -1;
    g_ResetAllConfirm = false;
    g_PanelScroll = 0;
    g_PanelScrollKey = 0;
    g_PanelScrollRepeatAt = 0;
    g_Ov.SetPanelOpen(open);
}

static int PanelLeft()
{
    const int width = std::max(0, g_Ov.W());
    const int maxRight = std::max(0, width - PANEL_WIDTH);
    return std::max(0, width - PANEL_WIDTH -
                    std::clamp(g_Cfg.PanelRight, 0, maxRight));
}

static int PanelTop()
{
    return std::clamp(g_Cfg.PanelTop, 0,
                      std::max(0, g_Ov.H() - PanelHeight() - 20));
}

static void DrawPanelText(HDC dc, int x, int y, const wchar_t* text, COLORREF color)
{
    SetTextColor(dc, color);
    TextOutW(dc, x, y, text, (int)wcslen(text));
}

static void FormatKey(ULONG32 key, wchar_t* output, size_t outputCount)
{
    if (!key) { wcscpy_s(output, outputCount, L"未設定"); return; }
    const UINT scan = MapVirtualKeyW(key, MAPVK_VK_TO_VSC);
    const LONG keyData = (LONG)(scan << 16);
    if (!GetKeyNameTextW(keyData, output, (int)outputCount)) {
        swprintf_s(output, outputCount, L"VK%02X", (unsigned)key);
    }
}

static void FormatAimValue(int id, wchar_t* output, size_t outputCount)
{
    switch (id) {
    case AIM_GAIN: swprintf_s(output, outputCount, L"%.2f", g_Cfg.AimGain); break;
    case AIM_NEAR_FULL_DEG:
        swprintf_s(output, outputCount, L"%.2f°", g_Cfg.AimNearFullDeg); break;
    case AIM_NEAR_ZERO_DEG:
        swprintf_s(output, outputCount, L"%.2f°", g_Cfg.AimNearZeroDeg); break;
    case AIM_SETTLE_DEG:
        swprintf_s(output, outputCount, L"%.2f°", g_Cfg.AimSettleDeg); break;
    case AIM_SETTLE_MS:
        swprintf_s(output, outputCount, L"%dms", g_Cfg.AimSettleMs); break;
    case AIM_MAX_DIST_M:
        swprintf_s(output, outputCount, L"%.0fm", g_Cfg.AimMaxDistM); break;
    case AIM_CLAMP_DEG:
        swprintf_s(output, outputCount, L"%.2f°", g_Cfg.AimClampDeg); break;
    case AIM_SKIP_RATE:
        swprintf_s(output, outputCount, L"%.2f", g_Cfg.AimSkipRate); break;
    case AIM_OUTPUT_GAIN:
        swprintf_s(output, outputCount, L"%.3f", g_Cfg.AimOutputGain); break;
    default: output[0] = 0; break;
    }
}

static void FormatEspValue(int id, wchar_t* output, size_t outputCount)
{
    switch (id) {
    case ESP_SKEL_DIST_M: swprintf_s(output, outputCount, L"%.0fm", g_Cfg.SkelMaxDistM); break;
    case ESP_HP_DIST_M: swprintf_s(output, outputCount, L"%.0fm", g_Cfg.HpMaxDistM); break;
    case ESP_DETAIL_DIST_M:
        swprintf_s(output, outputCount, L"%.0fm", g_Cfg.DetailDistM); break;
    default: output[0] = 0; break;
    }
}

// スライダ 1 行。トラックと値を描く
static void DrawSliderRow(HDC dc, int left, int y, int id, bool aim)
{
    wchar_t value[32]{};
    if (aim) FormatAimValue(id, value, sizeof(value) / sizeof(value[0]));
    else     FormatEspValue(id, value, sizeof(value) / sizeof(value[0]));

    const AimSettingSpec& spec = aim ? AIM_SETTING_SPECS[id] : ESP_SETTING_SPECS[id];
    const float current = aim ? AimSettingValue(id) : EspSettingValue(id);

    const int trackLeft = left + 122;
    const int trackRight = left + 197;
    const int trackY = y + 9;

    HGDIOBJ oldTrackPen = SelectObject(dc, g_PanelTrackPen);
    MoveToEx(dc, trackLeft, trackY, nullptr);
    LineTo(dc, trackRight, trackY);

    const float ratio = (current - spec.Minimum) / (spec.Maximum - spec.Minimum);
    const int marker = trackLeft + (int)(std::clamp(ratio, 0.f, 1.f) *
                                         (trackRight - trackLeft));

    HGDIOBJ oldMarkerPen = SelectObject(dc, g_PanelMarkerPen);
    HGDIOBJ oldMarkerBrush = SelectObject(dc, g_PanelMarkerBrush);
    Ellipse(dc, marker - 3, trackY - 3, marker + 4, trackY + 4);
    SelectObject(dc, oldMarkerBrush);
    SelectObject(dc, oldMarkerPen);
    SelectObject(dc, oldTrackPen);

    DrawPanelText(dc, left + 202, y + 2, value, RGB(255, 220, 120));
}

// トラックのクリック位置から値を決める。Shift で刻みを 1/5 に落とす
static void ApplySliderClick(int id, int localX, bool aim)
{
    const AimSettingSpec& spec = aim ? AIM_SETTING_SPECS[id] : ESP_SETTING_SPECS[id];
    const int trackLeft = 122;
    const int trackRight = 197;
    const float ratio = std::clamp(
        (float)(localX - trackLeft) / (float)(trackRight - trackLeft), 0.f, 1.f);
    const float step = spec.Step * ((GetAsyncKeyState(VK_SHIFT) & 0x8000) ? 0.2f : 1.f);
    const float raw = spec.Minimum + ratio * (spec.Maximum - spec.Minimum);
    const float snapped = spec.Minimum +
        floorf((raw - spec.Minimum) / step + 0.5f) * step;

    if (aim) SetAimSetting(id, std::clamp(snapped, spec.Minimum, spec.Maximum));
    else     SetEspSetting(id, std::clamp(snapped, spec.Minimum, spec.Maximum));
}

static void DrawSettingsPanel(HDC dc)
{
    if (!dc || !g_Ov.PanelOpen()) return;
    PanelRow rows[64]{};
    int count = 0;
    if (!BuildPanelRows(rows, 64, count)) return;

    const int left = PanelLeft();
    const int top = PanelTop();
    const int height = PanelHeight();
    g_PanelScroll = std::clamp(g_PanelScroll, 0, PanelMaxScroll());
    RECT bounds{ left, top, left + PANEL_WIDTH, top + height };
    FillRect(dc, &bounds, g_PanelBg);
    RECT title{ left, top, left + PANEL_WIDTH, top + PANEL_TITLE_HEIGHT };
    FillRect(dc, &title, g_PanelRowBg);

    HGDIOBJ oldFont = g_PanelFont ? SelectObject(dc, g_PanelFont) : nullptr;
    SetBkMode(dc, TRANSPARENT);
    DrawPanelText(dc, left + 8, top + 4, L"vnesp 設定  (ドラッグで移動)", RGB(140, 190, 255));

    static const wchar_t* const sections[] = { L"[AIM]", L"[KEYS]", L"[ESP]", L"[表示距離]" };
    const int savedDc = SaveDC(dc);
    IntersectClipRect(dc, left + 1, top + PANEL_TITLE_HEIGHT,
                      left + PANEL_WIDTH - 1, top + height - 1);
    for (int i = 0; i < count; ++i) {
        const PanelRow& row = rows[i];
        const int y = top + row.Y - g_PanelScroll;
        if (y + PANEL_ROW_HEIGHT <= top + PANEL_TITLE_HEIGHT ||
            y >= top + height) continue;
        RECT area{ left + 1, y, left + PANEL_WIDTH - 1, y + PANEL_ROW_HEIGHT };
        FillRect(dc, &area, row.Kind == PANEL_SECTION ? g_PanelBg : g_PanelRowBg);

        if (row.Kind == PANEL_SECTION) {
            DrawPanelText(dc, left + 7, y + 2, sections[row.Index], RGB(140, 190, 255));
            continue;
        }
        if (row.Kind == PANEL_AIM_TOGGLE) {
            DrawPanelText(dc, left + 8, y + 2, L"エイム補助", RGB(225, 225, 225));
            DrawPanelText(dc, left + PANEL_WIDTH - 52, y + 2,
                          g_AimAssist ? L"ON" : L"OFF", RGB(255, 220, 120));
            continue;
        }
        if (row.Kind == PANEL_AIM_SETTING) {
            static const wchar_t* const labels[AIM_SETTING_COUNT] = {
                L"補正強さ", L"近距離全開", L"近距離終了", L"停止角度",
                L"待ち時間", L"アシスト距離", L"出力上限", L"間引き",
                L"出力ゲイン"
            };
            DrawPanelText(dc, left + 8, y + 2, labels[row.Index], RGB(225, 225, 225));
            DrawSliderRow(dc, left, y, row.Index, true);
            continue;
        }
        if (row.Kind == PANEL_ESP_SETTING) {
            static const wchar_t* const labels[ESP_SETTING_COUNT] = {
                L"スケルトン距離", L"HP表示距離", L"詳細距離"
            };
            DrawPanelText(dc, left + 8, y + 2, labels[row.Index], RGB(225, 225, 225));
            DrawSliderRow(dc, left, y, row.Index, false);
            continue;
        }
        if (row.Kind == PANEL_KEY) {
            wchar_t value[32]{};
            if (g_KeyCapture == row.Index)
                wcscpy_s(value, L"キー入力...");
            else
                FormatKey(g_Cfg.Key[row.Index], value, sizeof(value) / sizeof(value[0]));
            DrawPanelText(dc, left + 8, y + 2, kKeyLabels[row.Index], RGB(225, 225, 225));
            const int valueX = left + PANEL_WIDTH - 92 -
                               (PanelMaxScroll() > 0 ? 6 : 0);
            DrawPanelText(dc, valueX, y + 2, value, RGB(255, 220, 120));
            continue;
        }
        if (row.Kind == PANEL_TOGGLE) {
            const bool enabled = ToggleEnabled(row.Index);
            if (!enabled) FillRect(dc, &area, g_PanelDisabledBg);
            DrawPanelText(dc, left + 8, y + 2, kToggleLabels[row.Index],
                          enabled ? RGB(225, 225, 225) : RGB(110, 110, 110));
            DrawPanelText(dc, left + PANEL_WIDTH - 52, y + 2,
                          ToggleValue(row.Index) ? L"ON" : L"OFF",
                          enabled ? RGB(255, 220, 120) : RGB(110, 110, 110));
            continue;
        }

        const wchar_t* buttonText = L"";
        if (row.Index == PANEL_RESET_AIM) buttonText = L"AIM を既定値へ";
        else if (row.Index == PANEL_RESET_KEYS) buttonText = L"キー割当を既定値へ";
        else if (row.Index == PANEL_SAVE)
            buttonText = g_ConfigSaveError ? L"設定を保存 (失敗)" :
                         g_ConfigDirty ? L"設定を保存" : L"設定を保存 (保存済)";
        else if (row.Index == PANEL_CLOSE) buttonText = L"パネルを閉じる";
        else if (row.Index == PANEL_RESET_ALL)
            buttonText = g_ResetAllConfirm ? L"もう一度で全解除" : L"全設定を解除";
        DrawPanelText(dc, left + 8, y + 2, buttonText,
                      g_ConfigSaveError ? RGB(255, 110, 110) : RGB(255, 220, 120));
    }
    if (savedDc) RestoreDC(dc, savedDc);

    if (PanelMaxScroll() > 0) {
        const int trackTop = top + PANEL_TITLE_HEIGHT + 2;
        const int trackBottom = top + height - 3;
        const int trackHeight = std::max(1, trackBottom - trackTop);
        const int thumbHeight = std::max(18,
            trackHeight * height / std::max(1, PanelContentHeight()));
        const int thumbTravel = std::max(0, trackHeight - thumbHeight);
        const int thumbTop = trackTop + (PanelMaxScroll()
            ? thumbTravel * g_PanelScroll / PanelMaxScroll() : 0);
        HGDIOBJ oldScrollPen = SelectObject(dc, g_PanelBorderPen);
        HGDIOBJ oldScrollBrush = SelectObject(dc, g_PanelMarkerBrush);
        MoveToEx(dc, left + PANEL_WIDTH - 7, trackTop, nullptr);
        LineTo(dc, left + PANEL_WIDTH - 7, trackBottom);
        Rectangle(dc, left + PANEL_WIDTH - 9, thumbTop,
                  left + PANEL_WIDTH - 5, thumbTop + thumbHeight);
        SelectObject(dc, oldScrollBrush);
        SelectObject(dc, oldScrollPen);
    }

    HGDIOBJ oldPen = SelectObject(dc, g_PanelBorderPen);
    HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(NULL_BRUSH));
    Rectangle(dc, bounds.left, bounds.top, bounds.right, bounds.bottom);
    SelectObject(dc, oldBrush);
    SelectObject(dc, oldPen);
    if (oldFont) SelectObject(dc, oldFont);
}

static void ProcessPanelClick(int x, int y, bool rightButton)
{
    if (!g_Ov.PanelOpen() || !g_Ov.GameFocused()) return;
    const int left = PanelLeft();
    const int top = PanelTop();
    const int localX = x - left;
    const int localY = y - top;
    const int height = PanelHeight();
    if (localX < 0 || localX >= PANEL_WIDTH || localY < 0 ||
        localY >= height) return;

    if (!rightButton && localY < PANEL_TITLE_HEIGHT) {
        if (!(GetAsyncKeyState(VK_LBUTTON) & 0x8000)) return;
        g_PanelDragging = true;
        g_PanelDragOffsetX = localX;
        g_PanelDragOffsetY = localY;
        g_Ov.BeginPanelDrag();
        return;
    }

    if (localX >= PANEL_WIDTH - 12) {
        if (PanelMaxScroll() > 0) {
            const int trackTop = PANEL_TITLE_HEIGHT + 2;
            const int trackBottom = height - 3;
            const int trackHeight = std::max(1, trackBottom - trackTop);
            const float ratio = std::clamp(
                (float)(localY - trackTop) / (float)trackHeight, 0.f, 1.f);
            g_PanelScroll = std::clamp(
                (int)(ratio * PanelMaxScroll() + 0.5f), 0, PanelMaxScroll());
            g_ResetAllConfirm = false;
        }
        return;
    }

    PanelRow rows[64]{};
    int count = 0;
    if (!BuildPanelRows(rows, 64, count)) return;
    for (int i = 0; i < count; ++i) {
        PanelRow& row = rows[i];
        const int contentY = localY + g_PanelScroll;
        if (localY < PANEL_TITLE_HEIGHT || localY >= height ||
            localY < row.Y - g_PanelScroll ||
            contentY < row.Y || contentY >= row.Y + PANEL_ROW_HEIGHT) continue;
        if (row.Kind != PANEL_BUTTON || row.Index != PANEL_RESET_ALL)
            g_ResetAllConfirm = false;

        if (row.Kind == PANEL_AIM_TOGGLE) {
            if (rightButton) g_AimAssist = false;
            else g_AimAssist = !g_AimAssist;
            MarkConfigDirty();
        }
        else if (row.Kind == PANEL_AIM_SETTING) {
            if (rightButton) SetAimSetting(row.Index, AIM_SETTING_SPECS[row.Index].DefaultValue);
            else ApplySliderClick(row.Index, localX, true);
            MarkConfigDirty();
        }
        else if (row.Kind == PANEL_ESP_SETTING) {
            if (rightButton) SetEspSetting(row.Index, ESP_SETTING_SPECS[row.Index].DefaultValue);
            else ApplySliderClick(row.Index, localX, false);
            MarkConfigDirty();
        }
        else if (row.Kind == PANEL_KEY) {
            if (rightButton) {
                const Config defaults{};
                g_Cfg.Key[row.Index] = defaults.Key[row.Index];
                MarkConfigDirty();
            }
            else {
                g_KeyCapture = row.Index;
                g_PanelScrollKey = 0;
                g_PanelScrollRepeatAt = 0;
            }
        }
        else if (row.Kind == PANEL_TOGGLE) {
            if (!ToggleEnabled(row.Index)) return;
            SetToggleValue(row.Index, rightButton ? kToggleDefaults[row.Index]
                                                  : !ToggleValue(row.Index));
            MarkConfigDirty();
        }
        else if (row.Kind == PANEL_BUTTON && !rightButton) {
            if (row.Index == PANEL_RESET_AIM) {
                ResetAimSettings();
                MarkConfigDirty();
            }
            else if (row.Index == PANEL_RESET_KEYS) {
                ResetKeySettings();
                MarkConfigDirty();
            }
            else if (row.Index == PANEL_SAVE) SaveConfigNow();
            else if (row.Index == PANEL_CLOSE) SetSettingsPanelOpen(false);
            else if (row.Index == PANEL_RESET_ALL) {
                if (!g_ResetAllConfirm) g_ResetAllConfirm = true;
                else {
                    ResetAllSettings();
                    SaveConfigNow();
                }
            }
        }
        return;
    }
}

static void ProcessPanelInput()
{
    int x = 0, y = 0;
    bool rightButton = false;
    if (g_Ov.TakePanelClick(x, y, rightButton))
        ProcessPanelClick(x, y, rightButton);
    if (g_PanelDragging) {
        g_PanelScrollKey = 0;
        g_PanelScrollRepeatAt = 0;
    }
    else if (!g_Ov.PanelOpen()) {
        g_PanelScrollKey = 0;
        g_PanelScrollRepeatAt = 0;
    }
    else if (!g_Ov.GameFocused() || g_KeyCapture >= 0) {
        g_PanelScrollKey = 0;
        g_PanelScrollRepeatAt = 0;
    }
    else {
        // パネルのスクロールは ↑↓ と PgUp/PgDn のみ。
        // Home/End は既定割当の Reload/Quit として動作させる。
        static const int scrollKeys[] = {
            VK_UP, VK_DOWN, VK_PRIOR, VK_NEXT
        };
        int heldKey = 0;
        int triggeredKey = 0;
        for (int key : scrollKeys) {
            const SHORT state = GetAsyncKeyState(key);
            if (state & 0x8000) {
                heldKey = key;
                if (state & 1) triggeredKey = key;
                break;
            }
        }
        const ULONGLONG now = QpcUs();
        if (!heldKey) {
            g_PanelScrollKey = 0;
            g_PanelScrollRepeatAt = 0;
        }
        else if (heldKey != g_PanelScrollKey) {
            g_PanelScrollKey = heldKey;
            if (triggeredKey == heldKey)
                ApplyPanelScrollKey(heldKey);
            g_PanelScrollRepeatAt = now + 40000;
            if (triggeredKey == heldKey) g_ResetAllConfirm = false;
        }
        else if (now >= g_PanelScrollRepeatAt) {
            ApplyPanelScrollKey(heldKey);
            g_PanelScrollRepeatAt = now + 40000;
            g_ResetAllConfirm = false;
        }
    }
    if (!g_PanelDragging) return;
    if (g_Ov.GameFocused() && g_Ov.TakePanelMove(x, y)) {
        const int newLeft = std::clamp(x - g_PanelDragOffsetX,
                                       0, std::max(0, g_Ov.W() - PANEL_WIDTH));
        const int newTop = std::clamp(y - g_PanelDragOffsetY,
                                      0, std::max(0, g_Ov.H() - PanelHeight() - 20));
        g_Cfg.PanelRight = g_Ov.W() - newLeft - PANEL_WIDTH;
        g_Cfg.PanelTop = newTop;
        MarkConfigDirty();
    }
    if (!(GetAsyncKeyState(VK_LBUTTON) & 0x8000)) {
        g_PanelDragging = false;
        g_Ov.EndPanelDrag();
    }
}

static void Toggle(int index, bool& quitRequested, bool& reloadRequested)
{
    switch (index) {
    case KEY_ESP: SetToggleValue(TOGGLE_ESP, !ToggleValue(TOGGLE_ESP)); MarkConfigDirty(); break;
    case KEY_BOX: SetToggleValue(TOGGLE_BOX, !ToggleValue(TOGGLE_BOX)); MarkConfigDirty(); break;
    case KEY_NAME: SetToggleValue(TOGGLE_NAME, !ToggleValue(TOGGLE_NAME)); MarkConfigDirty(); break;
    case KEY_DIST: SetToggleValue(TOGGLE_DIST, !ToggleValue(TOGGLE_DIST)); MarkConfigDirty(); break;
    case KEY_MENU: SetToggleValue(TOGGLE_MENU, !ToggleValue(TOGGLE_MENU)); MarkConfigDirty(); break;
    case KEY_FOV:
        if (g_FovAuto) { g_FovAuto = false; g_FovVert = true; }
        else if (g_FovVert) g_FovVert = false;
        else g_FovAuto = true;
        MarkConfigDirty();
        break;
    case KEY_TEAM: SetToggleValue(TOGGLE_TEAM, !ToggleValue(TOGGLE_TEAM)); MarkConfigDirty(); break;
    case KEY_DEAD: SetToggleValue(TOGGLE_DEAD, !ToggleValue(TOGGLE_DEAD)); MarkConfigDirty(); break;
    case KEY_SKEL: SetToggleValue(TOGGLE_SKEL, !ToggleValue(TOGGLE_SKEL)); MarkConfigDirty(); break;
    case KEY_HP: SetToggleValue(TOGGLE_HP, !ToggleValue(TOGGLE_HP)); MarkConfigDirty(); break;
    case KEY_CROSS: SetToggleValue(TOGGLE_CROSS, !ToggleValue(TOGGLE_CROSS)); MarkConfigDirty(); break;
    case KEY_TRIG: g_Trig = !g_Trig; MarkConfigDirty(); break;
    case KEY_RELOAD: reloadRequested = true; break;
    case KEY_QUIT: quitRequested = true; break;
    case KEY_VIS: SetToggleValue(TOGGLE_VIS, !ToggleValue(TOGGLE_VIS)); MarkConfigDirty(); break;
    case KEY_ALLY: SetToggleValue(TOGGLE_ALLY, !ToggleValue(TOGGLE_ALLY)); MarkConfigDirty(); break;
    case KEY_STATE: SetToggleValue(TOGGLE_STATE, !ToggleValue(TOGGLE_STATE)); MarkConfigDirty(); break;
    case KEY_DIAG: SetToggleValue(TOGGLE_DIAG, !ToggleValue(TOGGLE_DIAG)); MarkConfigDirty(); break;
    case KEY_AIM:
        g_AimAssist = !g_AimAssist;
        MarkConfigDirty();
        break;
    case KEY_PANEL:
        SetSettingsPanelOpen(!g_Ov.PanelOpen());
        break;
    default: break;
    }
}

static bool CaptureKeyBinding()
{
    if (g_KeyCapture < 0 || !g_Ov.PanelOpen() || !g_Ov.GameFocused())
        return false;
    int captured = 0;
    for (int key = 1; key < 256; ++key) {
        if (key == VK_LBUTTON || key == VK_RBUTTON || key == VK_MBUTTON ||
            key == VK_XBUTTON1 || key == VK_XBUTTON2)
            continue;
        if (!(GetAsyncKeyState(key) & 1)) continue;
        if (!captured) captured = key;
    }
    if (!captured) return false;
    if (captured == VK_ESCAPE) {
        g_KeyCapture = -1;
        return true;
    }
    // ↑↓/PgUp/PgDn は割り当て可能。パネル表示中のみスクロールが優先される。
    // Home/End を Reload/Quit 以外へ割り当てても、スクロールとは競合しない。
    for (int i = 0; i < KEY_COUNT; ++i) {
        if (i != g_KeyCapture && g_Cfg.Key[i] == (ULONG32)captured)
            g_Cfg.Key[i] = 0;
    }
    g_Cfg.Key[g_KeyCapture] = (ULONG32)captured;
    g_KeyCapture = -1;
    MarkConfigDirty();
    return true;
}

static void Render()
{
    if (g_Ov.W() < 100) return;

    const bool esp  = (g_Live && g_Cfg.Esp);
    const bool menu = g_Cfg.Menu;
    const bool panel = g_Ov.PanelOpen();

    if (!esp && !menu && !panel) {
        if (g_Cleared) return;
        g_Cleared = true;
        g_Ov.Begin(g_Ov.W(), g_Ov.H());
        g_Ov.End();
        return;
    }
    g_Cleared = false;

    g_Ov.Begin(g_Ov.W(), g_Ov.H());
    if (esp) g_Esp.Draw(g_Ov.Dc());
    if (menu) {
        Chrome(g_Ov.Dc(), g_Ov.W(), g_Ov.H());
        Menu(g_Ov.Dc(), g_Ov.W());
    }
    if (panel) DrawSettingsPanel(g_Ov.Dc());
    g_Ov.End();
}

// ===== トリガー =====
// 共有メモリを開く。既にあれば繋がる（相手が先でも後でも動く）
static void TrigOpen()
{
    g_TrigMap = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0,
                                   sizeof(TrigShm), kTrigName);
    if (!g_TrigMap) return;

    g_TrigShm = (TrigShm*)MapViewOfFile(g_TrigMap, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(TrigShm));
    if (!g_TrigShm) return;

    memset(g_TrigShm, 0, sizeof(TrigShm));
    g_TrigShm->Magic = 0x31475254;
}

static void TrigClose()
{
    if (g_TrigShm) {
        g_TrigShm->Want = 0;
        g_TrigShm->Enabled = 0;
        ++g_TrigShm->Seq;
        UnmapViewOfFile(g_TrigShm);
        g_TrigShm = nullptr;
    }
    if (g_TrigMap) { CloseHandle(g_TrigMap); g_TrigMap = nullptr; }
}

static void TrigWrite(ULONG32 want, bool have, int distM)
{
    if (!g_TrigShm) return;

    const ULONG64 now = GetTickCount64();
    if (want != g_TrigWant) { g_TrigWant = want; g_TrigChanged = now; }

    // 奇数 = 書き込み中 / 偶数 = 安定。読む側は偶数でしか採用しない。
    // 上げる側と下げる側で必ず挟む。片方だけだと破れを検出できない
    ++g_TrigShm->Seq;
    _ReadWriteBarrier();

    g_TrigShm->Enabled = g_Trig ? 1 : 0;
    g_TrigShm->Want = g_TrigWant;
    g_TrigShm->Have = have ? 1 : 0;
    g_TrigShm->DistM = (ULONG32)distM;
    g_TrigShm->AgeMs = (ULONG32)(now - g_TrigChanged);

    _ReadWriteBarrier();
    ++g_TrigShm->Seq;
}

static bool AimOpen()
{
    g_AimMap = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0,
                                  sizeof(AimShm), kAimName);
    if (!g_AimMap) return false;

    g_AimShm = (AimShm*)MapViewOfFile(g_AimMap, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(AimShm));
    if (!g_AimShm) {
        CloseHandle(g_AimMap);
        g_AimMap = nullptr;
        return false;
    }

    g_AimShm->Magic = 0;
    _ReadWriteBarrier();
    memset(g_AimShm, 0, sizeof(AimShm));
    g_AimShm->Magic = 0x314D4941;
    g_AimRetryAt = 0;
    return true;
}

static void AimWrite(bool enabled, bool live)
{
    const ULONG64 now = GetTickCount64();
    if (!g_AimShm) {
        if (now < g_AimRetryAt) return;
        g_AimRetryAt = now + 2000;
        if (!AimOpen()) return;
    }

    float yaw = 0.f, pitch = 0.f, weight = 0.f;
    ULONG32 targetId = 0, distM = 0;
    if (!enabled || !live) g_Esp.ResetAimTarget();
    const bool have = enabled && live && g_Esp.AimError(yaw, pitch, weight, targetId, distM);
    const bool active = enabled && have && weight > 0.f;

    const ULONGLONG writeNow = QpcUs();
    const ULONG32 writeAgeMs = g_AimWriteAt
        ? (ULONG32)((writeNow - g_AimWriteAt) / 1000)
        : 0;
    g_AimWriteAt = writeNow;

    ++g_AimShm->Seq;
    _ReadWriteBarrier();

    g_AimShm->Enabled = enabled ? 1 : 0;
    g_AimShm->Active = active ? 1 : 0;
    g_AimShm->Have = have ? 1 : 0;
    g_AimShm->TgtId = targetId;
    g_AimShm->DistM = distM;
    g_AimShm->AgeMs = writeAgeMs;
    g_AimShm->YawErrDeg = yaw;
    g_AimShm->PitchErrDeg = pitch;
    g_AimShm->Weight = active ? weight : 0.f;
    g_AimShm->OutputGain = g_Cfg.AimOutputGain;
    const float gainScale = (g_Cfg.AimGain / 0.8f) *
                            (g_Cfg.AimOutputGain / 0.016f);
    g_AimShm->MaxIncrement = std::clamp(0.012f * gainScale, 0.f, 0.5f);

    _ReadWriteBarrier();
    ++g_AimShm->Seq;
}

static void AimClose()
{
    if (g_AimShm) {
        ++g_AimShm->Seq;
        _ReadWriteBarrier();
        g_AimShm->Enabled = 0;
        g_AimShm->Active = 0;
        g_AimShm->Have = 0;
        g_AimShm->Weight = 0.f;
        g_AimShm->OutputGain = 0.f;
        _ReadWriteBarrier();
        ++g_AimShm->Seq;
        UnmapViewOfFile(g_AimShm);
        g_AimShm = nullptr;
    }
    if (g_AimMap) {
        CloseHandle(g_AimMap);
        g_AimMap = nullptr;
    }
}

// 押下の可否は相手が決める。物理は見ない。
// 左クリックはドライバに食われるので、押していなくても指示を出す。
// 手撃ちしたい時は End を切る。
//
// ここは「人間に見えるか」だけを目的にしている。当てにいく精度ではなく、
// 速さと揺らぎの分布が本題。一様分布だと裾が無く、境界が格子に乗る。
// 遅延は右に裾を引かせ、押下は大半を短くたまに長く、交戦ごとに判定半径を
// 振って先読みと遅れを作り、3% は一度見送り、6% で二度撃ちする。
//
// 外れには猶予を置く。照準が一瞬外れただけでは離さず、猶予を使い切って
// 初めて離す。猶予内で戻れば立ち上がりも詰めて繋ぎ直す。ここが「途切れ」の
// 調整点で、TRIG_GRACE_MIN/MAX がそのまま握る長さになる。
// 猶予は反応速度とは別枠なので、遅延を詰めても触らない。
//
// 時間はすべて µs の QPC。GetTickCount64 だと 15.6ms に丸められ、
// 遅延も押下も段になる。押下時刻が格子に乗るかどうかが主題なので必須。
//
// armed は「機能が入っていてゲームが前面」、ok は「今この瞬間に読める」。
// この 2 つを分けるのが肝。0 は未関与＝素通しなので、読めない隙間で 0 を書くと
// RT を握ったままの時に物理入力がそのまま通って撃ってしまう。
// ハンドルは開け直すため、その隙間が定期的な暴発になっていた。
// 読めない間は直前の出力を維持し、長引いた時だけ素通しへ戻す
static void TrigTick(bool armed, bool ok, ULONG64 pawn, int distM)
{
    if (!g_TrigShm) return;

    const ULONGLONG now = QpcUs();

    if (!armed) {
        g_TrigOnAt = g_TrigOffAt = g_TrigDownAt = g_TrigOkAt = 0;
        g_TrigTapAt = 0;
        g_TrigRejoinAt = 0;
        g_TrigPress = false;
        g_TrigSkip = false;
        g_TrigScale = 1.f;
        TrigWrite(0, false, 0);
        return;
    }

    // 読めない隙間。押している最中なら押したまま、離している最中なら離したまま
    if (!ok) {
        if (g_TrigOkAt && now - g_TrigOkAt < 400000) {
            TrigWrite(g_TrigWant ? g_TrigWant : 2, g_TrigPress, 0);
            return;
        }

        // 長く読めない。ここは素通しへ戻す
        g_TrigPress = false;
        g_TrigTapAt = 0;
        g_TrigOnAt = g_TrigOffAt = g_TrigDownAt = 0;
        g_TrigRejoinAt = 0;
        TrigWrite(0, false, 0);
        return;
    }

    g_TrigOkAt = now;

    // 押下中。対象があればそのまま維持し、外れても猶予を満たすまで押し続ける。
    // 猶予は最低保持とは別物で、外れっぱなしの時にしか効かない。
    // 猶予中に戻った場合はここで return するので、押し直しにならない
    if (g_TrigPress) {
        if (pawn) {
            g_TrigOffAt = 0;
            TrigWrite(1, true, distM);
            return;
        }

        if (!g_TrigOffAt) g_TrigOffAt = now;

        const bool holdOk  = (now - g_TrigDownAt >= g_TrigHold);
        const bool graceOk = (now - g_TrigOffAt >= g_TrigGrace);

        if (holdOk && graceOk) {
            g_TrigPress = false;
            g_TrigDownAt = 0;
            g_TrigOffAt = 0;
            g_TrigOnAt = 0;

            // 連射の下限は解放から数える。押下から数えると猶予ぶんを食う
            g_TrigLastShot = now;

            // ここから一定時間は繋ぎ直し扱い。立ち上がりを詰める
            g_TrigRejoinAt = now;

            // たまに二度撃ち。人間は同じ相手に続けて撃つ
            if (rand() % 100 < 6) g_TrigTapAt = now + 70000 + (rand() % 51000);

            TrigWrite(2, false, 0);
        }
        else TrigWrite(1, true, distM);

        return;
    }

    // 対象が無ければ解放で待つ。二度撃ちの予約もここで落とす
    if (!pawn) {
        g_TrigOnAt = 0;
        g_TrigTapAt = 0;
        TrigWrite(2, false, 0);
        return;
    }

    // 二度撃ち待ち。ここは遅延を挟まない
    if (g_TrigTapAt) {
        if (now < g_TrigTapAt) { TrigWrite(2, false, 0); return; }

        g_TrigTapAt = 0;
        g_TrigPress = true;
        g_TrigDownAt = now;
        g_TrigLastShot = now;
        TrigWrite(1, true, distM);
        return;
    }

    g_TrigOffAt = 0;

    // 直前に猶予切れで離しているなら繋ぎ直し。窓を過ぎたら通常へ戻す
    bool rejoin = false;
    if (g_TrigRejoinAt) {
        if (now - g_TrigRejoinAt < TRIG_REJOIN_WIN) rejoin = true;
        else g_TrigRejoinAt = 0;
    }

    if (!g_TrigOnAt) {
        g_TrigOnAt = now;

        // 遅延。繋ぎ直しは 5〜20ms、通常は 22〜52ms、5% だけ 110〜200ms。
        // 通常側の下限を下げてあるので、乗った瞬間にほぼ撃つ
        g_TrigDelay = rejoin
            ? TRIG_REJOIN_MIN + (ULONG32)(rand() % (TRIG_REJOIN_MAX - TRIG_REJOIN_MIN + 1))
            : ((rand() % 100 < 5) ? 110000 + (ULONG32)(rand() % 91000)
                                  : 22000  + (ULONG32)(rand() % 31000));

        // 押下。大半は 60〜170ms、8% だけ 250〜500ms の握り
        g_TrigHold = (rand() % 100 < 8) ? 250000 + (ULONG32)(rand() % 251000)
                                        : 60000  + (ULONG32)(rand() % 111000);

        // 外れ猶予。ここが握り続ける長さそのもの。反応速度とは別枠
        g_TrigGrace = TRIG_GRACE_MIN +
                      (ULONG32)(rand() % (TRIG_GRACE_MAX - TRIG_GRACE_MIN + 1));

        // 交戦ごとに判定半径を振る。広ければ輪の縁で撃ち（先読み）、
        // 狭ければ中心まで待つ（遅れ）。下限を 1.0 に上げて先撃ち寄りにした
        g_TrigScale = 1.00f + (float)(rand() % 36) / 100.f;

        // 撃ち漏らし。3% は一度見送る。繋ぎ直しでは見送らない
        g_TrigSkip = !rejoin && (rand() % 100 < 3);

        // 率の確認用。実戦の数と見送りの数が並ぶ
        ++g_TrigEng;
        if (g_TrigSkip) ++g_TrigSkipN;
    }

    // 見送り中。ただし 500ms 留まったら人間も観念して撃つ
    if (g_TrigSkip && now - g_TrigOnAt < 500000) { TrigWrite(2, false, 0); return; }

    // 連射の下限。繋ぎ直しだけ詰める
    const ULONG32 gap = rejoin ? TRIG_GAP_REJOIN : 150000;
    if (g_TrigLastShot && now - g_TrigLastShot < gap) { TrigWrite(2, false, 0); return; }

    if (now - g_TrigOnAt >= g_TrigDelay) {
        g_TrigPress = true;
        g_TrigDownAt = now;
        g_TrigLastShot = now;
        TrigWrite(1, true, distM);
    }
    else TrigWrite(2, false, 0);
}

// ハンドルが開けなくなった時、本当にプロセスが消えたかを見る
static bool ProcGone(DWORD pid)
{
    if (!pid) return true;

    HANDLE t = OpenProcess(SYNCHRONIZE, FALSE, pid);
    if (!t) return true;

    const bool gone = (WaitForSingleObject(t, 0) == WAIT_OBJECT_0);
    CloseHandle(t);
    return gone;
}

// アタッチし直す。ゲームを入れ直しても復帰できるようにする
static bool Reattach()
{
    g_Proc.Detach();
    g_Ctx = Ctx{};
    g_Live = false;
    g_Esp.ResetBad();

    std::wstring hit;
    const Proc::AttachResult r = g_Proc.Attach(kCands, sizeof(kCands) / sizeof(kCands[0]), hit);
    if (r != Proc::AttachResult::Ok) return false;

    // pid が変わるのでウィンドウも作り直す
    SetSettingsPanelOpen(false);
    g_Ov.Destroy();
    g_Ov.Create(g_Proc.Pid());
    return true;
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int)
{
    QueryPerformanceFrequency(&g_QpcFreq);

    srand((unsigned)GetTickCount64() ^ (unsigned)GetCurrentProcessId());
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    // 落ちた場所を残す。何より先に入れる
    SetUnhandledExceptionFilter(OnCrash);

    if (RelaunchRandom()) return 0;

    // 高分解能ウェイタブルタイマ。これが取れれば Sleep(1) の分解能に
    // 頼らずに待てるので、システム全体の分解能を下げずに済む。
    // 取れない環境だけ従来どおり 1ms に落とす
    g_Timer = CreateWaitableTimerExW(nullptr, nullptr,
                 CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
    timeBeginPeriod(1);

    // セッション係数。0.70〜1.80。周期全体に掛かる
    g_HandleScale = 0.70f + (float)(rand() % 111) / 100.f;

    {
        wchar_t d[MAX_PATH]{};
        if (GetEnvironmentVariableW(L"VNESP_DIR", d, MAX_PATH) > 0) g_DiagDir = d;
        else {
            wchar_t p[MAX_PATH]{};
            GetModuleFileNameW(nullptr, p, MAX_PATH);
            wchar_t* s = wcsrchr(p, L'\\');
            if (s) *s = 0;
            g_DiagDir = p;
        }
    }
    LoadConfig();

    std::wstring hit;
    const Proc::AttachResult ar =
        g_Proc.Attach(kCands, sizeof(kCands) / sizeof(kCands[0]), hit);

    if (ar == Proc::AttachResult::NotFound) {
        DumpProcs();
        MessageBoxW(nullptr,
            L"ゲームのプロセスが見つかりません。\n\n"
            L"ゲームを起動してから実行してください。\n"
            L"元の exe と同じ場所に vnesp_procs.txt を作りました。",
            L"vnesp", MB_ICONERROR);
        return 1;
    }

    if (ar == Proc::AttachResult::Denied) {
        std::wstring m = L"ゲームのプロセスを開けません（アクセス拒否）。\n\n"
                         L"対象: " + hit + L"\n\n"
                         L"管理者として実行してください。";
        MessageBoxW(nullptr, m.c_str(), L"vnesp", MB_ICONERROR);
        return 1;
    }

    if (ar == Proc::AttachResult::NoModule) {
        std::wstring m = L"ゲームのモジュールが見つかりません。\n\n対象: " + hit;
        MessageBoxW(nullptr, m.c_str(), L"vnesp", MB_ICONERROR);
        return 1;
    }

    g_Esp.Init(&g_Proc, &g_Ue, &g_Ctx);

    // 診断は既定で切る。空にしておけば各 Dump の先頭で弾かれる
    g_Esp.SetDiag(g_Diag ? g_DiagDir : std::wstring());

    TrigOpen();
    if (!AimOpen()) g_AimRetryAt = GetTickCount64() + 2000;

    g_MenuBg    = CreateSolidBrush(RGB(18, 18, 22));
    g_ChromeBg  = CreateSolidBrush(RGB(18, 18, 22));
    g_DotLive   = CreateSolidBrush(RGB(0, 255, 120));
    g_DotWait   = CreateSolidBrush(RGB(255, 190, 60));
    g_ChromePen = CreatePen(PS_SOLID, 3, RGB(255, 40, 40));
    g_PanelBg = CreateSolidBrush(RGB(18, 18, 22));
    g_PanelRowBg = CreateSolidBrush(RGB(30, 30, 36));
    g_PanelDisabledBg = CreateSolidBrush(RGB(24, 24, 28));
    g_PanelBorderPen = CreatePen(PS_SOLID, 1, RGB(140, 190, 255));
    g_PanelTrackPen = CreatePen(PS_SOLID, 1, RGB(100, 110, 125));
    g_PanelMarkerPen = CreatePen(PS_SOLID, 1, RGB(255, 220, 120));
    g_PanelMarkerBrush = CreateSolidBrush(RGB(255, 220, 120));
    g_PanelFont = CreateFontW(-13, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
        FIXED_PITCH | FF_MODERN, L"Consolas");

    ULONG64 fitAt = 0, cycleAt = GetTickCount64() + 2000, reopenAt = 0;
    ULONG64 dumpAt = 0, raiseAt = 0, ovAt = 0, tryAt = 0, keyAt = 0;
    ULONGLONG frameAt = 0, trigQpc = 0, attachAt = 0;

    // フレーム間隔の実測。Phase 0
    ULONG64 ftPrev = GetTickCount64(), ftMax = 0, ftSum = 0, ftN = 0;

    // 空振り開閉の期限。0 以外ならその時刻に読まずに閉じる
    ULONG64 emptyTo = 0;

    bool open = true;
    bool needAttach = false;
    bool focus = false;

    bool ovOk = g_Ov.Create(g_Proc.Pid());

    for (;;) {
        if (!g_Ov.Pump()) { DumpDiag("exit:pump"); break; }

        const ULONG64 now = GetTickCount64();
        ProcessPanelInput();

        // キーは既存どおり 15ms 間隔で走査する。
        // GetAsyncKeyState はグローバルなので、間引いても取りこぼさない
        if (now >= keyAt) {
            keyAt = now + kKeyMs;
            bool quitRequested = false;
            bool reloadRequested = false;
            if (g_KeyCapture >= 0) CaptureKeyBinding();
            else {
                for (int i = 0; i < KEY_COUNT; ++i) {
                    if (!g_Cfg.Key[i]) continue;
                    const bool pressed = (GetAsyncKeyState((int)g_Cfg.Key[i]) & 1) != 0;
                    if (!pressed) continue;
                    if (g_Ov.PanelOpen() && i != KEY_PANEL &&
                        i != KEY_RELOAD && i != KEY_QUIT) continue;
                    Toggle(i, quitRequested, reloadRequested);
                    if (quitRequested || reloadRequested) break;
                }
            }
            if (quitRequested) { DumpDiag("exit:key"); break; }
            if (reloadRequested) {
                g_Live = false;
                g_Ctx = Ctx{};
                g_Esp.ResetBad();
                emptyTo = 0;
                tryAt = 0;
            }
        }

        if (g_ConfigDirty && now >= g_ConfigSaveAt) SaveConfigNow();

        // 何も要らない間はハンドルを手放す。握りっぱなしを避ける
        const bool wantRead = g_Trig || g_Cfg.Esp || g_AimAssist;

        // 描画と読み取りは固定間隔。非フォーカス時は間引く。
        // フォーカスは 1 フレーム 1 回だけ引いて、以降は使い回す
        const ULONGLONG frameNow = QpcUs();
        const bool due = (frameNow >= frameAt);
        if (due) {
            frameAt = frameNow + (focus ? kFrameUs : kIdleUs);
            focus = g_Ov.GameFocused();
        }

        if (!ovOk) {
            if (now - ovAt > 1000) { ovAt = now; ovOk = g_Ov.Create(g_Proc.Pid()); }
        }
        else {
            // z オーダー変更は DWM の再合成を伴うので、1.5 秒に 1 回で足りる
            if (now - fitAt > 1000) { g_Ov.FitToGame(); fitAt = now; }
            if (now - raiseAt > 1500) { g_Ov.Raise(); raiseAt = now; }
        }

        // 空振り開閉。読まずに閉じる。存在させるためだけの開閉を作る
        if (open && emptyTo && now >= emptyTo) {
            emptyTo = 0;
            g_Proc.CloseOnly();
            open = false;
            reopenAt = now + Jitter(18, 45);
            cycleAt = now + JitterS(2500, 6500);
        }

        // 消えたプロセスへの再アタッチ。3 秒間隔で何度でも試す
        if (needAttach) {
            if (now >= attachAt) {
                attachAt = now + 3000;
                tryAt = now + 3000;

                if (Reattach()) {
                    needAttach = false;
                    open = true;
                    ovOk = true;
                    fitAt = 0;
                    cycleAt = now + JitterS(2500, 6500);
                    DumpDiag("attach:ok");
                }
                else DumpDiag("attach:ng");
            }
        }

        // ハンドルは不定期に開け直す。周期を広げ、1 割はその回を飛ばす
        if (open && (!wantRead || now >= cycleAt)) {
            g_Proc.CloseOnly();
            open = false;
            emptyTo = 0;

            // 12% はこの回を飛ばす。閉じている時間を長く取る
            if (wantRead && rand() % 100 < 12) reopenAt = now + JitterS(250, 750);
            else                               reopenAt = now + Jitter(18, 45);

            cycleAt = wantRead ? now + JitterS(2500, 6500) : now;
        }

        if (!open) {
            // 何も要らない間は開けに行かない
            if (wantRead && now >= reopenAt) {
                const bool okOpen = (rand() & 1) ? g_Proc.Reopen() : g_Proc.ReopenAlt();

                if (okOpen) {
                    open = true;
                    cycleAt = now + JitterS(2500, 6500);

                    // 8% は開いた直後に読まずに閉じる
                    if (rand() % 100 < 8) emptyTo = now + Jitter(120, 250);
                }
                else if (ProcGone(g_Proc.Pid())) {
                    // ゲームが落ちた。ここで終了せず再アタッチへ回す
                    needAttach = true;
                    attachAt = now + 300;
                    DumpDiag("proc:gone");
                }
                else {
                    // まだ生きている。開けるまで粘る
                    reopenAt = now + 60;
                }
            }
        }

        // 隙間の間は Resolve も Tick も回さない。
        // ここで失敗させると g_Live が落ちて waiting に化けるため
        if (open) {
            if (!g_Live) {
                if (now >= tryAt) {
                    tryAt = now + 3000;

                    std::string err;
                    g_Ue.Init(&g_Proc, err);
                    if (g_Ue.Resolve(g_Ctx, err)) g_Live = true;
                    DumpDiag(g_Live ? "ok" : err.c_str());
                }
            }
            else {
                std::string err;
                if (!g_Ue.Resolve(g_Ctx, err)) {
                    g_Live = false;
                    tryAt = now + 3000;
                    DumpDiag(err.c_str());
                }
            }
        }

        if (due) {
            // 空振り中は読まない。押下判定はキャッシュを見るので動き続ける
            if (g_Live && open && !emptyTo && g_Ov.W() >= 100) g_Esp.Tick(g_Ov.W(), g_Ov.H());

            // Tick が Ctx を捨てたなら即やり直す
            if (open && g_Esp.TakeReload()) { g_Live = false; tryAt = 0; }

            Render();
            AimWrite(g_AimAssist, g_Live && open && !emptyTo && focus);

            // フレーム間隔を積む。Phase 0
            const ULONG64 ftNow = GetTickCount64();
            const ULONG64 fd = ftNow - ftPrev;
            ftPrev = ftNow;
            ftSum += fd;
            if (fd > ftMax) ftMax = fd;
            ++ftN;
        }

        // トリガーはデータより細かい周期で回す。押下時刻を格子から外すため。
        // 判定はキャッシュ済みの ents_ を見るだけで、メモリは読まない。
        // 周期は µs で測り、丸めを避けて端数も足す
        const ULONGLONG tq = QpcUs();
        if (tq >= trigQpc) {
            trigQpc = tq + (focus ? kTrigUs : kTrigIdleUs) + (rand() % 600);

            int tdm = 0;
            const ULONG64 tp = (g_Live && open) ? g_Esp.TrigPawn(tdm) : 0;
            TrigTick(g_Trig && focus, g_Live && open, tp, tdm);
        }

        if (now - dumpAt > 2000) {
            DumpDiag(g_Live ? "run" : "wait");
            DumpFrame(ftN ? (double)ftSum / (double)ftN : 0.0, ftMax, ftN);
            ftSum = ftMax = ftN = 0;
            dumpAt = now;
        }

        // 待ち。高分解能タイマで残り時間を丸ごと眠る。
        // Sleep(0) はタイムスライスを丸ごと手放すので、自転は最後の
        // kSpinUs だけにする。_mm_pause はパイプラインを温めたまま待てる
        const ULONGLONG tw = QpcUs();
        if (tw < trigQpc) {
            const ULONGLONG left = trigQpc - tw;

            if (left > kSpinUs && g_Timer) {
                LARGE_INTEGER d{};
                d.QuadPart = -(LONGLONG)(left * 10);   // 相対 100ns
                SetWaitableTimer(g_Timer, &d, 0, nullptr, nullptr, FALSE);
                WaitForSingleObject(g_Timer, INFINITE);
            }
            else if (left > kSpinUs) Sleep(1);
            else { while (QpcUs() < trigQpc) _mm_pause(); }
        }
    }

    if (g_ConfigDirty) SaveConfigNow();
    AimClose();
    TrigClose();
    SetSettingsPanelOpen(false);
    g_Ov.Destroy();
    g_Proc.Detach();
    FreeChrome();

    if (g_Timer) CloseHandle(g_Timer);
    timeEndPeriod(1);

    return 0;
}