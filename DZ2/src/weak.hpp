#pragma once
#include <cmath>
#include <string>
#include "mem.hpp"
#include "math.hpp"
#include "offsets.hpp"
#include "sdk.hpp"
#include "config.hpp"

namespace weak {

// クラス名(部分一致) → 弱点のローカルオフセット(cm)
//   fwd   : アクター前方 (+で正面 / -で背中側)
//   right : アクター右  (+で右)
//   up    : 上         (頭は extent.z*0.85 相当を目安に)
// 上から順に評価。一致なしは頭。aimDbg の黄色十字を見て数値を詰める。
struct Spec { const wchar_t* key; float fwd, right, up; };

inline const Spec kTable[] = {
    // ---- 実測して埋める。下は書式例 ----
    { L"SpiderQueen", -95.f,  0.f,  55.f },  // 腹部(背中側)
    { L"Spider",       16.f,  0.f,  40.f },  // 頭
    { L"Worm",        -40.f,  0.f,  20.f },
    { L"Turret",        0.f,  0.f,  30.f },
};

inline Vec3 AimPoint(const Entity& e) {
    const Vec3 head = e.head();
    const Spec* hit = nullptr;
    for (const auto& s : kTable)
        if (e.cls.find(s.key) != std::wstring::npos) { hit = &s; break; }
    if (!hit) return head;
    if (hit->fwd == 0.f && hit->right == 0.f && hit->up == 0.f) return head;

    const uintptr_t root = mem::Ptr(e.actor + off::AActor_RootComponent);
    if (!root) return head;
    const Rotator rot = mem::ReadOr<Rotator>(root + off::USceneComponent_RelativeRotation, Rotator{});
    if (!std::isfinite(rot.pitch) || !std::isfinite(rot.yaw)) return head;

    const double p = rot.pitch * 3.14159265358979323846 / 180.0;
    const double y = rot.yaw   * 3.14159265358979323846 / 180.0;
    const Vec3 f{ std::cos(p) * std::cos(y), std::cos(p) * std::sin(y), std::sin(p) };
    const Vec3 r{ -std::sin(y), std::cos(y), 0.0 };
    const Vec3 u = f.Cross(r);

    const Vec3 out = e.origin + f * (double)hit->fwd + r * (double)hit->right + u * (double)hit->up;
    return out.Finite() ? out : head;
}

} // namespace weak