#pragma once
#include <windows.h>
#include <cmath>
#include "sdk.hpp"
#include "math.hpp"
#include "config.hpp"
#include "weak.hpp"

namespace aim {

inline Vec3 cfg_aimPoint(const Entity& e) {
    return g_cfg.aimWeak ? weak::AimPoint(e) : e.head();
}

inline bool PickTarget(const std::vector<Entity>& list, const LocalCtx& c,
                       const ViewMatrix& vm, float fovPx, Entity& out) {
    float best = fovPx;
    const float cx = vm.w * 0.5f, cy = vm.h * 0.5f;
    bool found = false;
    for (const auto& e : list) {
        if (!sdk::IsAlive(e)) continue;
        if (e.team >= 0 && e.team == c.selfTeam) continue;
        Vec2 s{};
        if (!vm.Project(cfg_aimPoint(e), s)) continue;
        const float dx = s.x - cx, dy = s.y - cy;
        const float d = std::sqrt(dx * dx + dy * dy);
        if (d > best) continue;
        best = d; out = e; found = true;
    }
    return found;
}

inline void Tick(const std::vector<Entity>& list, const LocalCtx& c,
                 const ViewMatrix& vm, const Config& cfg) {
    if (!cfg.aimOn || !c.valid) return;
    if (cfg.aimHold && !(GetAsyncKeyState(VK_XBUTTON1) & 0x8000)) return;

    Entity t{};
    if (!PickTarget(list, c, vm, cfg.aimFov, t)) return;

    Vec2 s{};
    if (!vm.Project(cfg_aimPoint(t), s)) return;

    const float cx = vm.w * 0.5f, cy = vm.h * 0.5f;
    float dx = s.x - cx, dy = s.y - cy;
    const float div = cfg.aimSmooth < 1.0f ? 1.0f : cfg.aimSmooth;
    dx /= div; dy /= div;

    if (cfg.humanize) {
        static int n = 0;
        const float j = (++n % 3 == 0) ? 0.35f : -0.15f;
        dx += j; dy -= j;
    }
    const int mx = (int)std::lround(dx), my = (int)std::lround(dy);
    if (!mx && !my) return;

    INPUT in{};
    in.type = INPUT_MOUSE;
    in.mi.dwFlags = MOUSEEVENTF_MOVE;
    in.mi.dx = mx; in.mi.dy = my;
    SendInput(1, &in, sizeof(in));
}

} // namespace aim