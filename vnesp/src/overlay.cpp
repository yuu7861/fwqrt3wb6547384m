#include "overlay.h"
#include <windowsx.h>

// 透過色。純黒をキーにする
static const COLORREF KEY = RGB(0, 0, 0);
static HWND g_game = nullptr;
static long g_bestArea = 0;

LRESULT CALLBACK Overlay::WndProc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    Overlay* self = reinterpret_cast<Overlay*>(GetWindowLongPtrW(h, GWLP_USERDATA));
    if (m == WM_NCCREATE) {
        const CREATESTRUCTW* create = reinterpret_cast<const CREATESTRUCTW*>(l);
        self = static_cast<Overlay*>(create->lpCreateParams);
        SetWindowLongPtrW(h, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    }
    if (self && self->panelOpen_ && m == WM_NCHITTEST)
        return HTCLIENT;
    if (self && self->panelOpen_ &&
        (m == WM_LBUTTONDOWN || m == WM_RBUTTONDOWN)) {
        self->clickX_ = GET_X_LPARAM(l);
        self->clickY_ = GET_Y_LPARAM(l);
        self->clickRight_ = m == WM_RBUTTONDOWN;
        self->clickPending_ = true;
        return 0;
    }
    if (self && self->panelDragging_ && m == WM_MOUSEMOVE) {
        self->moveX_ = GET_X_LPARAM(l);
        self->moveY_ = GET_Y_LPARAM(l);
        self->movePending_ = true;
        return 0;
    }
    if (self && self->panelDragging_ && m == WM_LBUTTONUP) {
        self->moveX_ = GET_X_LPARAM(l);
        self->moveY_ = GET_Y_LPARAM(l);
        self->movePending_ = true;
        self->EndPanelDrag();
        return 0;
    }
    if (m == WM_DESTROY) { PostQuitMessage(0); return 0; }
    return DefWindowProcW(h, m, w, l);
}

bool Overlay::Create(DWORD pid)
{
    pid_ = pid;

    static const wchar_t* hex = L"0123456789abcdef";
    cls_[0] = L'V';
    cls_[1] = L'n';
    for (int i = 0; i < 8; ++i) cls_[2 + i] = hex[rand() % 16];
    cls_[10] = 0;

    WNDCLASSEXW wc{ sizeof(wc) };
    wc.lpfnWndProc   = WndProc;
    wc.hInstance     = GetModuleHandleW(nullptr);
    wc.hCursor       = LoadCursorW(nullptr, IDC_ARROW);
    wc.lpszClassName = cls_;
    wc.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
    RegisterClassExW(&wc);

    hwnd_ = CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_LAYERED |
        WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        cls_, L"", WS_POPUP,
        0, 0, 640, 480,
        nullptr, nullptr, wc.hInstance, this);
    if (!hwnd_) return false;
    SetPanelOpen(false);

    // 塗りつぶし用のブラシは毎フレーム作らない
    if (!keyBr_) keyBr_ = CreateSolidBrush(KEY);

    SetLayeredWindowAttributes(hwnd_, KEY, 255, LWA_COLORKEY);
    ShowWindow(hwnd_, SW_SHOWNOACTIVATE);
    return true;
}

void Overlay::Destroy()
{
    SetPanelOpen(false);
    if (mem_ && old_) { SelectObject(mem_, old_); old_ = nullptr; }
    if (bmp_) { DeleteObject(bmp_); bmp_ = nullptr; }
    if (mem_) { DeleteDC(mem_); mem_ = nullptr; }
    if (keyBr_) { DeleteObject(keyBr_); keyBr_ = nullptr; }
    if (hwnd_) DestroyWindow(hwnd_);
    if (cls_[0]) UnregisterClassW(cls_, GetModuleHandleW(nullptr));
    hwnd_ = nullptr;
    panelOpen_ = false;
    clickPending_ = false;

    // 位置の記憶も捨てる。作り直した窓に古い矩形を当てない
    lastX_ = lastY_ = lastW_ = lastH_ = 0;
}

void Overlay::SetPanelOpen(bool open)
{
    EndPanelDrag();
    panelOpen_ = open;
    clickPending_ = false;
    movePending_ = false;
    if (!hwnd_) return;

    LONG_PTR style = GetWindowLongPtrW(hwnd_, GWL_EXSTYLE);
    if (open) style &= ~static_cast<LONG_PTR>(WS_EX_TRANSPARENT);
    else style |= WS_EX_TRANSPARENT;
    SetWindowLongPtrW(hwnd_, GWL_EXSTYLE, style);
    SetWindowPos(hwnd_, nullptr, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER |
                 SWP_NOACTIVATE | SWP_FRAMECHANGED);
}

bool Overlay::TakePanelClick(int& x, int& y, bool& rightButton)
{
    if (!clickPending_) return false;
    clickPending_ = false;
    x = clickX_;
    y = clickY_;
    rightButton = clickRight_;
    return true;
}

void Overlay::BeginPanelDrag()
{
    if (!panelOpen_ || !hwnd_) return;
    panelDragging_ = true;
    SetCapture(hwnd_);
}

void Overlay::EndPanelDrag()
{
    panelDragging_ = false;
    if (hwnd_ && GetCapture() == hwnd_) ReleaseCapture();
}

bool Overlay::TakePanelMove(int& x, int& y)
{
    if (!movePending_) return false;
    movePending_ = false;
    x = moveX_;
    y = moveY_;
    return true;
}

bool Overlay::Pump()
{
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
        if (m.message == WM_QUIT) dead_ = true;
        TranslateMessage(&m);
        DispatchMessageW(&m);
    }
    return !dead_;
}

static BOOL CALLBACK FindGame(HWND h, LPARAM lp)
{
    DWORD p = 0;
    GetWindowThreadProcessId(h, &p);
    if (p != *(DWORD*)lp) return TRUE;

    RECT r{};
    if (!GetClientRect(h, &r)) return TRUE;

    const long w = r.right - r.left;
    const long ht = r.bottom - r.top;
    if (w < 200 || ht < 150) return TRUE;

    long area = w * ht;
    if (IsWindowVisible(h)) area += 200000000L;
    if (area <= g_bestArea) return TRUE;

    g_bestArea = area;
    g_game = h;
    return TRUE;
}

void Overlay::Ensure(int w, int h)
{
    if (w == w_ && h == h_ && mem_) return;

    if (mem_ && old_) { SelectObject(mem_, old_); old_ = nullptr; }
    if (bmp_) { DeleteObject(bmp_); bmp_ = nullptr; }
    if (mem_) { DeleteDC(mem_); mem_ = nullptr; }

    mem_ = CreateCompatibleDC(nullptr);
    if (!mem_) return;

    BITMAPINFO bi{};
    bi.bmiHeader.biSize        = sizeof(BITMAPINFOHEADER);
    bi.bmiHeader.biWidth       = w;
    bi.bmiHeader.biHeight      = -h;
    bi.bmiHeader.biPlanes      = 1;
    bi.bmiHeader.biBitCount    = 32;
    bi.bmiHeader.biCompression = BI_RGB;

    void* bits = nullptr;
    bmp_ = CreateDIBSection(mem_, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!bmp_) return;

    old_ = (HBITMAP)SelectObject(mem_, bmp_);
    w_ = w;
    h_ = h;
}

void Overlay::FitToGame()
{
    if (g_game && !IsWindow(g_game)) { g_game = nullptr; game_ = nullptr; }

    // 窓が生きていれば、まず矩形だけ見る。動いていなければ列挙しない。
    // EnumWindows は他プロセスの窓も跨いで回るので、毎回やると地味に重い。
    // 位置も大きさも変わっていないなら、DIB の寸法を確かめるだけで戻す
    if (g_game) {
        RECT cr{};
        POINT tl{ 0, 0 };
        if (GetClientRect(g_game, &cr) && ClientToScreen(g_game, &tl)) {
            if (tl.x == lastX_ && tl.y == lastY_ &&
                cr.right == lastW_ && cr.bottom == lastH_) {
                Ensure(lastW_, lastH_);
                return;
            }
        }
    }

    DWORD pid = pid_;
    g_bestArea = 0;
    EnumWindows(FindGame, (LPARAM)&pid);
    game_ = g_game;

    int x = 0, y = 0, w = 0, h = 0;

    if (g_game) {
        RECT cr{};
        GetClientRect(g_game, &cr);
        POINT tl{ 0, 0 };
        ClientToScreen(g_game, &tl);
        x = tl.x;
        y = tl.y;
        w = cr.right;
        h = cr.bottom;
    }

    if (w <= 0 || h <= 0) {
        x = 0;
        y = 0;
        w = GetSystemMetrics(SM_CXSCREEN);
        h = GetSystemMetrics(SM_CYSCREEN);
    }
    if (w <= 0 || h <= 0) return;

    SetWindowPos(hwnd_, HWND_TOPMOST, x, y, w, h,
                 SWP_NOACTIVATE | SWP_SHOWWINDOW);

    lastX_ = x;
    lastY_ = y;
    lastW_ = w;
    lastH_ = h;

    Ensure(w, h);
}

void Overlay::Raise()
{
    if (hwnd_)
        SetWindowPos(hwnd_, HWND_TOPMOST, 0, 0, 0, 0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

bool Overlay::GameFocused() const
{
    if (!g_game || !IsWindow(g_game)) return false;
    HWND fg = GetForegroundWindow();
    return fg == g_game || (fg && IsChild(g_game, fg));
}

void Overlay::Begin(int w, int h)
{
    if (!mem_) return;

    if (!keyBr_) keyBr_ = CreateSolidBrush(KEY);

    RECT r{ 0, 0, w, h };
    FillRect(mem_, &r, keyBr_);

    SetBkMode(mem_, TRANSPARENT);
}

void Overlay::End()
{
    if (!mem_ || !hwnd_) return;

    HDC dc = GetDC(hwnd_);
    if (!dc) return;
    BitBlt(dc, 0, 0, w_, h_, mem_, 0, 0, SRCCOPY);
    ReleaseDC(hwnd_, dc);
}