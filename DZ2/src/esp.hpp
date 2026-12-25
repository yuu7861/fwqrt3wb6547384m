#pragma once
#include <windows.h>
#include <string>
#include <vector>
#include <algorithm>
#include <cwchar>
#include "sdk.hpp"
#include "math.hpp"
#include "config.hpp"
#include "weak.hpp"

namespace esp {

inline COLORREF TeamColor(int team, bool friendly) {
    if (!friendly) return RGB(235, 60, 60);
    switch (team & 3) {
    case 0: return RGB(60, 220, 120);
    case 1: return RGB(70, 150, 255);
    case 2: return RGB(235, 200, 60);
    default: return RGB(200, 90, 255);
    }
}

inline void DrawBorder(HDC dc, int w, int h) {
    if (w < 16 || h < 16) return;
    HPEN fp = CreatePen(PS_SOLID, 3, RGB(255, 0, 0));
    HGDIOBJ ofp = SelectObject(dc, fp);
    HGDIOBJ ob = SelectObject(dc, GetStockObject(NULL_BRUSH));
    Rectangle(dc, 2, 2, w - 2, h - 2);
    SelectObject(dc, ob);
    SelectObject(dc, ofp);
    DeleteObject(fp);
}
inline void Draw(HDC dc, const std::vector<Entity>& list, const LocalCtx& c,
                 const ViewMatrix& vm, const Config& cfg, HFONT font) {
    SetBkMode(dc, TRANSPARENT);
    HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(NULL_BRUSH));
    HGDIOBJ oldFont = SelectObject(dc, font);

    for (const auto& e : list) {
        if (!sdk::IsAlive(e)) continue;
        const bool friendly = (e.team >= 0 && e.team == c.selfTeam);

        Vec2 top{}, bot{};
        if (!vm.Project({ e.origin.x, e.origin.y, e.origin.z + e.extent.z }, top)) continue;
        if (!vm.Project({ e.origin.x, e.origin.y, e.origin.z - e.extent.z }, bot)) continue;

        const float h = bot.y - top.y;
        if (h < 3.f || h > 4000.f) continue;
        const float w = h * 0.42f;
        const float x = top.x - w * 0.5f;
        const COLORREF col = cfg.teamColors ? TeamColor(e.team, friendly) : RGB(235, 60, 60);

        if (cfg.box) {
            HPEN pen = CreatePen(PS_SOLID, 1, col);
            HGDIOBJ op = SelectObject(dc, pen);
            Rectangle(dc, (int)x, (int)top.y, (int)(x + w), (int)(top.y + h));
            SelectObject(dc, op);
            DeleteObject(pen);
        }
        if (cfg.headDot) {
            HBRUSH br = CreateSolidBrush(col);
            HGDIOBJ ob = SelectObject(dc, br);
            Ellipse(dc, (int)(top.x - 2.f), (int)(top.y - 6.f), (int)(top.x + 2.f), (int)(top.y - 2.f));
            SelectObject(dc, ob);
            DeleteObject(br);
        }
        if (cfg.hpBar) {
            const float frac = std::clamp(e.hp / e.hpMax, 0.f, 1.f);
            RECT bg{ (int)(x - 5.f), (int)top.y, (int)(x - 2.f), (int)(top.y + h) };
            HBRUSH b1 = CreateSolidBrush(RGB(1, 1, 1));
            FillRect(dc, &bg, b1);
            DeleteObject(b1);
            RECT fg{ bg.left, (int)(top.y + h * (1.f - frac)), bg.right, bg.bottom };
            HBRUSH b2 = CreateSolidBrush(RGB(60, 220, 90));
            FillRect(dc, &fg, b2);
            DeleteObject(b2);
        }
        if (cfg.shieldBar && e.shield > 0.f) {
            RECT sb{ (int)(x - 9.f), (int)top.y, (int)(x - 6.f), (int)(top.y + h * 0.5f) };
            HBRUSH b3 = CreateSolidBrush(RGB(90, 170, 255));
            FillRect(dc, &sb, b3);
            DeleteObject(b3);
        }

        wchar_t line[200]{};
        int n = 0;
        if (cfg.name && !e.name.empty())
            n += swprintf_s(line, L"%s", e.name.substr(0, 20).c_str());
        if (cfg.dist)
            n += swprintf_s(line + n, 200 - n, L"%s%.0fm", n ? L" " : L"", e.dist / 100.f);
        if (n > 0) {
            SIZE sz{};
            GetTextExtentPoint32W(dc, line, n, &sz);
            SetTextColor(dc, col);
            TextOutW(dc, (int)top.x - sz.cx / 2, (int)top.y - sz.cy - 2, line, n);
        }
        if (cfg.cls && !e.cls.empty()) {
            SIZE sz{};
            const int cn = (int)e.cls.size();
            GetTextExtentPoint32W(dc, e.cls.c_str(), cn, &sz);
            SetTextColor(dc, RGB(170, 170, 170));
            TextOutW(dc, (int)top.x - sz.cx / 2, (int)bot.y + 16, e.cls.c_str(), cn);
        }
        if (cfg.aimWeak && cfg.aimDbg) {
            Vec2 wp{};
            if (vm.Project(weak::AimPoint(e), wp)) {
                HPEN mp = CreatePen(PS_SOLID, 1, RGB(255, 255, 0));
                HGDIOBJ omp = SelectObject(dc, mp);
                MoveToEx(dc, (int)wp.x - 6, (int)wp.y, nullptr);
                LineTo(dc, (int)wp.x + 6, (int)wp.y);
                MoveToEx(dc, (int)wp.x, (int)wp.y - 6, nullptr);
                LineTo(dc, (int)wp.x, (int)wp.y + 6);
                SelectObject(dc, omp);
                DeleteObject(mp);
            }
        }
        if (cfg.team && e.team >= 0) {
            wchar_t tb[16]{};
            const int tn = swprintf_s(tb, L"T%d", e.team);
            SIZE sz{};
            GetTextExtentPoint32W(dc, tb, tn, &sz);
            SetTextColor(dc, col);
            TextOutW(dc, (int)top.x - sz.cx / 2, (int)bot.y + 2, tb, tn);
        }
    }

    SelectObject(dc, oldFont);
    SelectObject(dc, oldBrush);
}

} // namespace esp