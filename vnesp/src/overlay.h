#pragma once
#include "common.h"

class Overlay {
public:
    bool Create(DWORD pid);
    void Destroy();

    bool Pump();
    void FitToGame();
    void Raise();
    bool GameFocused() const;
    void SetPanelOpen(bool open);
    bool PanelOpen() const { return panelOpen_; }
    bool TakePanelClick(int& x, int& y, bool& rightButton);
    void BeginPanelDrag();
    void EndPanelDrag();
    bool TakePanelMove(int& x, int& y);
    bool HaveGame() const { return game_ != nullptr; }
    HWND GameWnd() const { return game_; }

    void Begin(int w, int h);
    void End();

    HDC Dc() const { return mem_; }
    int W() const { return w_; }
    int H() const { return h_; }

private:
    static LRESULT CALLBACK WndProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam);
    void Ensure(int w, int h);

    HWND    hwnd_ = nullptr;
    HDC     mem_  = nullptr;
    HBITMAP bmp_  = nullptr;
    HBITMAP old_  = nullptr;
    HBRUSH  keyBr_ = nullptr;
    HWND    game_ = nullptr;
    wchar_t cls_[24]{};
    int     w_ = 0, h_ = 0;
    DWORD   pid_ = 0;
    bool    dead_ = false;
    bool    panelOpen_ = false;
    bool    clickPending_ = false;
    bool clickRight_ = false;
    bool movePending_ = false;
    bool panelDragging_ = false;
    int     clickX_ = 0;
    int     clickY_ = 0;
    int     moveX_ = 0;
    int     moveY_ = 0;

    // 直前に確定した窓の位置と大きさ。動いていなければ列挙を飛ばす
    int     lastX_ = 0, lastY_ = 0, lastW_ = 0, lastH_ = 0;
};