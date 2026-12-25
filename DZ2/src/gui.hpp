#pragma once
#include <windows.h>
#include <string>
#include <mutex>
#include <algorithm>
#include <cstdlib>
#include "config.hpp"
#include "dbg.hpp"
#include "log.hpp"
#include "report.hpp"

#define DZ_TBM_GETPOS   (WM_USER + 0)
#define DZ_TBM_SETPOS   (WM_USER + 5)
#define DZ_TBM_SETRANGE (WM_USER + 6)
#define DZ_TBS_HORZ     0x0000
#define DZ_TBS_NOTICKS  0x0010
#define DZ_ICC_BAR_CLASSES 0x00000004

namespace gui {

struct IccEx { DWORD dwSize; DWORD dwICC; };

inline void InitCtrls() {
    HMODULE c = LoadLibraryW(L"comctl32.dll");
    if (!c) return;
    typedef BOOL(WINAPI * FnInit)(IccEx*);
    FnInit f = (FnInit)GetProcAddress(c, "InitCommonControlsEx");
    if (f) { IccEx e{ sizeof(IccEx), DZ_ICC_BAR_CLASSES }; f(&e); }
}

inline HWND g_wnd = nullptr;
inline HWND hDist = nullptr, hFov = nullptr, hSmooth = nullptr, hStatus = nullptr, hDbg = nullptr;
inline int g_tick = 0;

inline std::wstring CfgPath() {
    wchar_t p[MAX_PATH]{};
    const DWORD n = GetModuleFileNameW(nullptr, p, MAX_PATH);
    std::wstring s = n ? std::wstring(p, n) : std::wstring();
    const size_t k = s.find_last_of(L'\\');
    s = (k == std::wstring::npos) ? std::wstring() : s.substr(0, k + 1);
    s += L"dz2_cfg.ini";
    return s;
}

inline void SaveCfg() {
    const Config c = SnapCfg();
    FILE* f = nullptr;
    if (_wfopen_s(&f, CfgPath().c_str(), L"w, ccs=UTF-8") != 0 || !f) return;
    fwprintf(f,
        L"espOn=%d\nbox=%d\nhpBar=%d\nshieldBar=%d\ndist=%d\nname=%d\ncls=%d\nteam=%d\n"
        L"teamColors=%d\nheadDot=%d\naimOn=%d\naimHold=%d\nhumanize=%d\n"
        L"aimWeak=%d\naimDbg=%d\ngodSelf=%d\nfreezeEnemies=%d\n"
        L"maxDist=%.0f\naimFov=%.0f\naimSmooth=%.1f\n",
        c.espOn, c.box, c.hpBar, c.shieldBar, c.dist, c.name, c.cls, c.team,
        c.teamColors, c.headDot, c.aimOn, c.aimHold, c.humanize,
        c.aimWeak, c.aimDbg, c.godSelf, c.freezeEnemies,
        c.maxDist, c.aimFov, c.aimSmooth);
    fclose(f);
}

inline void LoadCfg() {
    FILE* f = nullptr;
    if (_wfopen_s(&f, CfgPath().c_str(), L"r, ccs=UTF-8") != 0 || !f) return;
    std::lock_guard<std::mutex> lk(g_cfgMx);
    wchar_t line[256];
    while (fgetws(line, 256, f)) {
        wchar_t* eq = wcschr(line, L'=');
        if (!eq) continue;
        *eq = 0;
        const std::wstring k = line;
        const int iv = _wtoi(eq + 1);
        const float fv = (float)_wtof(eq + 1);
        if      (k == L"espOn")         g_cfg.espOn = iv != 0;
        else if (k == L"box")           g_cfg.box = iv != 0;
        else if (k == L"hpBar")         g_cfg.hpBar = iv != 0;
        else if (k == L"shieldBar")     g_cfg.shieldBar = iv != 0;
        else if (k == L"dist")          g_cfg.dist = iv != 0;
        else if (k == L"name")          g_cfg.name = iv != 0;
        else if (k == L"cls")           g_cfg.cls = iv != 0;
        else if (k == L"team")          g_cfg.team = iv != 0;
        else if (k == L"teamColors")    g_cfg.teamColors = iv != 0;
        else if (k == L"headDot")       g_cfg.headDot = iv != 0;
        else if (k == L"aimOn")         g_cfg.aimOn = iv != 0;
        else if (k == L"aimHold")       g_cfg.aimHold = iv != 0;
        else if (k == L"humanize")      g_cfg.humanize = iv != 0;
        else if (k == L"aimWeak")       g_cfg.aimWeak = iv != 0;
        else if (k == L"aimDbg")        g_cfg.aimDbg = iv != 0;
        else if (k == L"godSelf")       g_cfg.godSelf = iv != 0;
        else if (k == L"freezeEnemies") g_cfg.freezeEnemies = iv != 0;
        else if (k == L"maxDist")       g_cfg.maxDist = std::clamp(fv, 500.f, 60000.f);
        else if (k == L"aimFov")        g_cfg.aimFov = std::clamp(fv, 20.f, 900.f);
        else if (k == L"aimSmooth")     g_cfg.aimSmooth = std::clamp(fv, 1.f, 20.f);
    }
    fclose(f);
}

inline void TouchCfg(HWND h) { SetTimer(h, 2, 500, nullptr); }

inline bool Chk(HWND h, int id) {
    return SendMessageW(GetDlgItem(h, id), BM_GETCHECK, 0, 0) == BST_CHECKED;
}
inline void SetChk(HWND h, int id, bool v) {
    SendMessageW(GetDlgItem(h, id), BM_SETCHECK, v ? BST_CHECKED : BST_UNCHECKED, 0);
}

inline void PullToCfg(HWND h) {
    {
        std::lock_guard<std::mutex> lk(g_cfgMx);
        g_cfg.espOn         = Chk(h, 100);
        g_cfg.box           = Chk(h, 101);
        g_cfg.hpBar         = Chk(h, 102);
        g_cfg.shieldBar     = Chk(h, 103);
        g_cfg.dist          = Chk(h, 104);
        g_cfg.name          = Chk(h, 105);
        g_cfg.team          = Chk(h, 106);
        g_cfg.teamColors    = Chk(h, 107);
        g_cfg.headDot       = Chk(h, 108);
        g_cfg.cls           = Chk(h, 109);
        g_cfg.aimOn         = Chk(h, 120);
        g_cfg.aimHold       = Chk(h, 121);
        g_cfg.humanize      = Chk(h, 122);
        g_cfg.aimWeak       = Chk(h, 123);
        g_cfg.aimDbg        = Chk(h, 124);
        g_cfg.godSelf       = Chk(h, 130);
        g_cfg.freezeEnemies = Chk(h, 131);
    }
    TouchCfg(h);
}

inline void PushFromCfg(HWND h) {
    Config c = SnapCfg();
    SetChk(h, 100, c.espOn);
    SetChk(h, 101, c.box);
    SetChk(h, 102, c.hpBar);
    SetChk(h, 103, c.shieldBar);
    SetChk(h, 104, c.dist);
    SetChk(h, 105, c.name);
    SetChk(h, 106, c.team);
    SetChk(h, 107, c.teamColors);
    SetChk(h, 108, c.headDot);
    SetChk(h, 109, c.cls);
    SetChk(h, 120, c.aimOn);
    SetChk(h, 121, c.aimHold);
    SetChk(h, 122, c.humanize);
    SetChk(h, 123, c.aimWeak);
    SetChk(h, 124, c.aimDbg);
    SetChk(h, 130, c.godSelf);
    SetChk(h, 131, c.freezeEnemies);
    if (hDist)   SendMessageW(hDist, DZ_TBM_SETPOS, TRUE, (LPARAM)(int)c.maxDist);
    if (hFov)    SendMessageW(hFov, DZ_TBM_SETPOS, TRUE, (LPARAM)(int)c.aimFov);
    if (hSmooth) SendMessageW(hSmooth, DZ_TBM_SETPOS, TRUE, (LPARAM)(int)c.aimSmooth);
}

inline HWND Label(HWND p, const wchar_t* t, int x, int y, int w = 260) {
    return CreateWindowExW(0, L"STATIC", t, WS_CHILD | WS_VISIBLE,
                           x, y, w, 18, p, nullptr, nullptr, nullptr);
}

inline HWND Check(HWND p, const wchar_t* t, int id, int x, int y) {
    return CreateWindowExW(0, L"BUTTON", t, WS_CHILD | WS_VISIBLE | BS_AUTOCHECKBOX,
                           x, y, 250, 20, p, (HMENU)(INT_PTR)id, nullptr, nullptr);
}

inline HWND Slider(HWND p, int id, int x, int y, int w, int lo, int hi, int val) {
    HWND s = CreateWindowExW(0, L"msctls_trackbar32", L"",
                             WS_CHILD | WS_VISIBLE | DZ_TBS_HORZ | DZ_TBS_NOTICKS,
                             x, y, w, 24, p, (HMENU)(INT_PTR)id, nullptr, nullptr);
    SendMessageW(s, DZ_TBM_SETRANGE, TRUE, MAKELPARAM(lo, hi));
    SendMessageW(s, DZ_TBM_SETPOS, TRUE, val);
    return s;
}

inline std::wstring BuildDbgText() {
    wchar_t d[700];
    swprintf_s(d,
        L"scan %d  base %llX\nworld %llX\ngi %llX  lp %llX\npc %llX  pawn %llX\n"
        L"level %llX  actors %llX\nn %d  attr %d  mesh %d\nbnd %d  hp %d  out %d\n"
        L"obj %d  names %d  cam %d",
        g_dbg.scanMode.load(), (unsigned long long)g_dbg.base.load(),
        (unsigned long long)g_dbg.world.load(),
        (unsigned long long)g_dbg.gi.load(), (unsigned long long)g_dbg.lp.load(),
        (unsigned long long)g_dbg.pc.load(), (unsigned long long)g_dbg.pawn.load(),
        (unsigned long long)g_dbg.level.load(), (unsigned long long)g_dbg.actors.load(),
        g_dbg.count.load(), g_dbg.attrsOk.load(), g_dbg.meshOk.load(),
        g_dbg.boundsOk.load(), g_dbg.hpOk.load(), g_dbg.out.load(),
        g_dbg.objCount.load(), g_dbg.objNamesOk.load(), g_dbg.camValid.load());
    return d;
}

inline LRESULT CALLBACK Proc(HWND h, UINT m, WPARAM w, LPARAM l) {
    switch (m) {
    case WM_CREATE: {
        Label(h, L"DZ2 [F7]ESP [F8]Aim [F10]God [F5/F6]Report [F9]Exit", 10, 8, 320);
        Check(h, L"ESP 有効", 100, 10, 30);
        Check(h, L"ボックス", 101, 10, 52);
        Check(h, L"HPバー", 102, 140, 52);
        Check(h, L"シールドバー", 103, 10, 74);
        Check(h, L"距離", 104, 140, 74);
        Check(h, L"名前", 105, 10, 96);
        Check(h, L"チームID", 106, 140, 96);
        Check(h, L"チーム色分け", 107, 10, 118);
        Check(h, L"ヘッドドット", 108, 140, 118);
        Check(h, L"クラス名", 109, 10, 140);

        Label(h, L"最大距離 (cm)", 10, 164);
        hDist = Slider(h, 110, 10, 182, 300, 500, 60000, 20000);

        Label(h, L"── Aimbot ──", 10, 212);
        Check(h, L"Aimbot 有効", 120, 10, 232);
        Check(h, L"サイドボタン押下中のみ", 121, 10, 254);
        Check(h, L"ヒューマナイズ", 122, 10, 276);
        Check(h, L"弱点を狙う", 123, 10, 298);
        Check(h, L"弱点マーカー表示(調整用)", 124, 10, 320);

        Label(h, L"FOV (px)", 10, 344);
        hFov = Slider(h, 111, 10, 362, 300, 20, 900, 180);

        Label(h, L"スムーズ (大=遅い)", 10, 392);
        hSmooth = Slider(h, 112, 10, 410, 300, 1, 20, 4);

        Label(h, L"── HP書き戻し ──", 10, 440);
        Check(h, L"自分無敵 (HP/シールド固定)", 130, 10, 460);
        Check(h, L"敵HP固定", 131, 10, 482);

        CreateWindowExW(0, L"BUTTON", L"診断レポートを保存 (F5 / F6)",
                        WS_CHILD | WS_VISIBLE, 10, 508, 300, 24, h, (HMENU)(INT_PTR)140, nullptr, nullptr);

        hStatus = CreateWindowExW(0, L"STATIC", L"待機中", WS_CHILD | WS_VISIBLE,
                                  10, 538, 310, 18, h, nullptr, nullptr, nullptr);

        Label(h, L"── 診断 ──", 10, 560);
        hDbg = CreateWindowExW(0, L"STATIC", L"", WS_CHILD | WS_VISIBLE,
                               10, 580, 310, 130, h, nullptr, nullptr, nullptr);

        PushFromCfg(h);
        SetTimer(h, 1, 500, nullptr);
        RegisterHotKey(h, 1, MOD_NOREPEAT, VK_F7);
        RegisterHotKey(h, 2, MOD_NOREPEAT, VK_F8);
        RegisterHotKey(h, 3, MOD_NOREPEAT, VK_F9);
        RegisterHotKey(h, 4, MOD_NOREPEAT, VK_F10);
        RegisterHotKey(h, 5, MOD_NOREPEAT, VK_F6);
        RegisterHotKey(h, 6, MOD_NOREPEAT, VK_F5);
        Log(L"gui created");
        return 0;
    }
    case WM_COMMAND: {
        const int id = LOWORD(w);
        if (id == 140) {
            const std::wstring p = report::Save();
            SetWindowTextW(hStatus, p.empty() ? L"レポート保存失敗" : p.c_str());
            return 0;
        }
        if (HIWORD(w) == BN_CLICKED) PullToCfg(h);
        return 0;
    }
    case WM_HSCROLL: {
        HWND s = (HWND)l;
        const int v = (int)SendMessageW(s, DZ_TBM_GETPOS, 0, 0);
        {
            std::lock_guard<std::mutex> lk(g_cfgMx);
            if (s == hFov) g_cfg.aimFov = (float)v;
            else if (s == hSmooth) g_cfg.aimSmooth = (float)v;
            else if (s == hDist) g_cfg.maxDist = (float)v;
        }
        TouchCfg(h);
        return 0;
    }
    case WM_HOTKEY: {
        if (w == 5 || w == 6) {
            const std::wstring p = report::Save();
            SetWindowTextW(hStatus, p.empty() ? L"レポート保存失敗" : p.c_str());
            return 0;
        }
        {
            std::lock_guard<std::mutex> lk(g_cfgMx);
            if (w == 1) g_cfg.espOn = !g_cfg.espOn;
            if (w == 2) g_cfg.aimOn = !g_cfg.aimOn;
            if (w == 4) g_cfg.godSelf = !g_cfg.godSelf;
        }
        if (w == 3) { g_quit = true; PostMessageW(h, WM_CLOSE, 0, 0); }
        PushFromCfg(h);
        TouchCfg(h);
        return 0;
    }
    case WM_TIMER: {
        if (w == 2) { KillTimer(h, 2); SaveCfg(); return 0; }
        wchar_t buf[200];
        swprintf_s(buf, L"ent %d / fps %d", g_entCount.load(), g_fps.load());
        SetWindowTextW(hStatus, buf);

        const std::wstring d = BuildDbgText();
        SetWindowTextW(hDbg, d.c_str());

        wchar_t title[160];
        swprintf_s(title, L"dz2 [w %llX n %d out %d pc %llX]",
                   (unsigned long long)g_dbg.world.load(),
                   g_dbg.count.load(), g_dbg.out.load(),
                   (unsigned long long)g_dbg.pc.load());
        SetWindowTextW(h, title);

        if (++g_tick % 4 == 0) Log(L"dbg | " + d);
        if (g_tick % 20 == 0) { const std::wstring sp = report::Save(); if (!sp.empty()) SetWindowTextW(hStatus, sp.c_str()); }
        return 0;
    }
    case WM_CLOSE:
        report::Save();
        SaveCfg();
        g_quit = true;
        KillTimer(h, 1);
        DestroyWindow(h);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

inline bool Create() {
    InitCtrls();
    LoadCfg();
    HINSTANCE hi = GetModuleHandleW(nullptr);

    WNDCLASSEXW wc{ sizeof(wc) };
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = Proc;
    wc.hInstance = hi;
    wc.hCursor = LoadCursorW(nullptr, (LPCWSTR)IDC_ARROW);
    wc.hbrBackground = (HBRUSH)(COLOR_BTNFACE + 1);
    wc.lpszClassName = L"dz2gui";
    RegisterClassExW(&wc);

    g_wnd = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, wc.lpszClassName, L"dz2 settings",
                            WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU,
                            40, 40, 340, 760, nullptr, nullptr, hi, nullptr);
    if (!g_wnd) return false;
    ShowWindow(g_wnd, SW_SHOW);
    return true;
}

} // namespace gui