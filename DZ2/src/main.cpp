#include <windows.h>
#include <atomic>
#include <chrono>
#include <thread>
#include <vector>
#include <string>
#include <cstdio>
#include "offsets.hpp"
#include "mem.hpp"
#include "math.hpp"
#include "log.hpp"
#include "dbg.hpp"
#include "names.hpp"
#include "objects.hpp"
#include "sdk.hpp"
#include "esp.hpp"
#include "aimbot.hpp"
#include "hp.hpp"
#include "overlay.hpp"
#include "config.hpp"
#include "report.hpp"
#include "gui.hpp"

static Overlay g_ov;

struct FindCtx { DWORD pid; HWND hwnd; };

static BOOL CALLBACK EnumProc(HWND h, LPARAM lp) {
    auto* c = (FindCtx*)lp;
    DWORD p = 0;
    GetWindowThreadProcessId(h, &p);
    if (p != c->pid || !IsWindowVisible(h)) return TRUE;
    RECT r{};
    GetWindowRect(h, &r);
    if (r.right - r.left < 200) return TRUE;
    c->hwnd = h;
    return FALSE;
}

static HWND FindGameWindow(DWORD pid) {
    FindCtx c{ pid, nullptr };
    EnumWindows(EnumProc, (LPARAM)&c);
    return c.hwnd;
}

static void Worker(HWND game) {
    std::vector<Entity> list;
    HFONT font = CreateFontW(-13, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET,
                             OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                             DEFAULT_PITCH, L"Consolas");

    auto last = std::chrono::steady_clock::now();
    int frames = 0;
    auto fpsTick = last;

    while (!g_quit) {
        if (!IsWindow(game)) break;

        RECT gr{};
        if (!GetWindowRect(game, &gr)) break;
        const int w = gr.right - gr.left, h = gr.bottom - gr.top;
        if (w < 64 || h < 64) { Sleep(50); continue; }

        SetWindowPos(g_ov.hwnd(), HWND_TOPMOST, gr.left, gr.top, w, h,
                     SWP_NOACTIVATE | SWP_SHOWWINDOW);

        const Config cfg = SnapCfg();

        LocalCtx c;
        Camera cam;
        Guard(L"resolve", [&] { g_dbg.base = mem::g_base; c = sdk::ResolveLocal(); return true; });
        Guard(L"camera", [&] { cam = sdk::GetCamera(c); return true; });
        Guard(L"collect", [&] { sdk::Collect(c, cfg.maxDist, list); return true; });
        g_entCount = (int)list.size();

        if (cfg.godSelf && c.valid) Guard(L"god", [&] { hp::LockSelf(c); return true; });
        if (cfg.freezeEnemies && c.valid) Guard(L"freeze", [&] { hp::FreezeEnemies(c, list, true); return true; });

        if (cfg.espOn && g_ov.Begin(w, h)) {
            Guard(L"border", [&] { esp::DrawBorder(g_ov.dc(), w, h); return true; });
            if (cam.valid) {
                ViewMatrix vm;
                vm.Build(cam.loc, cam.rot, cam.fov, (float)w, (float)h);
                Guard(L"aim", [&] { aim::Tick(list, c, vm, cfg); return true; });
                Guard(L"esp", [&] { esp::Draw(g_ov.dc(), list, c, vm, cfg, font); return true; });
            }
            g_ov.End();
        } else if (!cfg.espOn) {
            if (g_ov.Begin(w, h)) g_ov.End();
        }

        ++frames;
        const auto now = std::chrono::steady_clock::now();
        if (std::chrono::duration_cast<std::chrono::milliseconds>(now - fpsTick).count() >= 1000) {
            g_fps = frames;
            frames = 0;
            fpsTick = now;
        }
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now - last).count();
        if (ms < 8) Sleep((DWORD)(8 - ms));
        last = std::chrono::steady_clock::now();
    }

    if (font) DeleteObject(font);
}

int main() {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    if (!mem::Init(L"Deadzone2Steam-Win64-Shipping.exe")) {
        MessageBoxW(nullptr, L"プロセスが見つかりません。ゲームを起動してください。", L"dz2", MB_ICONERROR);
        return 1;
    }
    Log(L"attached base=" + std::to_wstring(mem::g_base));
    names::Init();

    HWND game = nullptr;
    while (!g_quit && !(game = FindGameWindow(mem::g_pid))) Sleep(500);
    if (!game) return 1;

    if (!g_ov.Create(game)) { Log(L"overlay create failed"); return 1; }
    if (!gui::Create()) { Log(L"gui create failed"); return 1; }

    std::thread worker(Worker, game);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    g_quit = true;
    worker.join();
    g_ov.Destroy();
    mem::Shutdown();
    Log(L"exit");
    return 0;
}