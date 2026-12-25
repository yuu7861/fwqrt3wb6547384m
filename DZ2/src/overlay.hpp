#pragma once
#include <windows.h>
#include <cstring>

inline int g_ovlMode = 0;   // 0 = ULW(alpha) / 1 = colorkey(BitBlt) 自動フォールバック
inline DWORD g_ovlErr = 0;
inline long long g_ovlExStyle = 0;
inline int g_ovlOk = 0, g_ovlW = 0, g_ovlH = 0, g_ovlVis = 0, g_ovlUlw = 0;
inline int g_ovlRect[4] = { 0, 0, 0, 0 };

class Overlay {
public:
    Overlay() : hwnd_(nullptr), dc_(nullptr), dib_(nullptr), old_(nullptr), bits_(nullptr), w_(0), h_(0) {}
    ~Overlay() { Destroy(); }

    bool Create(HWND game);
    void Destroy();
    bool Begin(int w, int h);
    HDC  dc() const { return dc_; }
    void End();
    HWND hwnd() const { return hwnd_; }

private:
    void FixAlpha();

    HWND    hwnd_;
    HDC     dc_;
    HBITMAP dib_;
    HGDIOBJ old_;
    void*   bits_;
    int     w_, h_;
};

inline bool Overlay::Create(HWND game) {
    (void)game;
    HINSTANCE hi = GetModuleHandleW(nullptr);

    WNDCLASSEXW wc{ sizeof(wc) };
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = hi;
    wc.hCursor = LoadCursorW(nullptr, (LPCWSTR)IDC_ARROW);
    wc.lpszClassName = L"dz2ovl";
    RegisterClassExW(&wc);

    hwnd_ = CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        wc.lpszClassName, L"dz2", WS_POPUP,
        0, 0, 8, 8, nullptr, nullptr, hi, nullptr);
    return hwnd_ != nullptr;
}

inline void Overlay::Destroy() {
    if (dib_) {
        if (dc_) SelectObject(dc_, old_);
        DeleteObject(dib_);
        dib_ = nullptr;
    }
    if (dc_) { DeleteDC(dc_); dc_ = nullptr; }
    bits_ = nullptr; old_ = nullptr; w_ = 0; h_ = 0;
    if (hwnd_) { DestroyWindow(hwnd_); hwnd_ = nullptr; }
}

inline bool Overlay::Begin(int w, int h) {
    if (w <= 0 || h <= 0) return false;

    if (w != w_ || h != h_ || !dib_) {
        if (dib_) {
            if (dc_) SelectObject(dc_, old_);
            DeleteObject(dib_);
            dib_ = nullptr;
        }
        if (dc_) { DeleteDC(dc_); dc_ = nullptr; }

        BITMAPINFO bi{};
        bi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        bi.bmiHeader.biWidth = w;
        bi.bmiHeader.biHeight = -h;
        bi.bmiHeader.biPlanes = 1;
        bi.bmiHeader.biBitCount = 32;
        bi.bmiHeader.biCompression = BI_RGB;

        HDC screen = GetDC(nullptr);
        dc_ = CreateCompatibleDC(screen);
        ReleaseDC(nullptr, screen);
        if (!dc_) return false;

        dib_ = CreateDIBSection(dc_, &bi, DIB_RGB_COLORS, &bits_, nullptr, 0);
        if (!dib_ || !bits_) return false;

        old_ = SelectObject(dc_, dib_);
        w_ = w; h_ = h;

        SetBkMode(dc_, TRANSPARENT);
        SetStretchBltMode(dc_, HALFTONE);
        g_ovlW = w_; g_ovlH = h_; g_ovlOk = 1;
    }

    std::memset(bits_, 0, (size_t)w_ * (size_t)h_ * 4u);
    return true;
}

inline void Overlay::FixAlpha() {
    if (!bits_) return;
    DWORD* p = (DWORD*)bits_;
    const size_t n = (size_t)w_ * (size_t)h_;
    for (size_t i = 0; i < n; ++i) {
        const DWORD c = p[i] & 0x00FFFFFFu;
        p[i] = c ? (c | 0xFF000000u) : 0u;
    }
}

inline void Overlay::End() {
    if (!hwnd_ || !dib_) return;
    FixAlpha();

    g_ovlExStyle = (long long)GetWindowLongPtrW(hwnd_, GWL_EXSTYLE);

    SIZE sz{ (LONG)w_, (LONG)h_ };
    POINT src{ 0, 0 };
    BLENDFUNCTION bf{ AC_SRC_OVER, 0, 255, AC_SRC_ALPHA };

    BOOL ulw = FALSE;
    if (g_ovlMode == 0) {
        HDC sdc = GetDC(nullptr);
        ulw = UpdateLayeredWindow(hwnd_, sdc, nullptr, &sz, dc_, &src, 0, &bf, ULW_ALPHA);
        if (sdc) ReleaseDC(nullptr, sdc);
        if (!ulw) { g_ovlErr = GetLastError(); g_ovlMode = 1; }
    }
    if (g_ovlMode == 1) {
        SetLayeredWindowAttributes(hwnd_, RGB(0, 0, 0), 0, LWA_COLORKEY);
        HDC wdc = GetDC(hwnd_);
        if (wdc) { BitBlt(wdc, 0, 0, w_, h_, dc_, 0, 0, SRCCOPY); ReleaseDC(hwnd_, wdc); }
        ulw = TRUE;
    }

    g_ovlUlw = ulw ? 1 : 0;
    g_ovlVis = IsWindowVisible(hwnd_) ? 1 : 0;
    RECT rr{};
    if (GetWindowRect(hwnd_, &rr)) {
        g_ovlRect[0] = rr.left; g_ovlRect[1] = rr.top;
        g_ovlRect[2] = rr.right; g_ovlRect[3] = rr.bottom;
    }
}