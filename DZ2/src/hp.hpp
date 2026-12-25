#pragma once
#include <unordered_map>
#include "sdk.hpp"

namespace hp {

inline std::unordered_map<uintptr_t, float> g_frozen;

inline void LockSelf(const LocalCtx& c) {
    if (!c.selfAttrs) return;
    const float maxH = sdk::CurAttr(c.selfAttrs, off::AOakAttributeSet_HealthMax);
    if (maxH > 0.f) sdk::SetHealth(c.selfAttrs, maxH);
    const float maxS = sdk::CurAttr(c.selfAttrs, off::AOakAttributeSet_ShieldMax);
    if (maxS > 0.f) sdk::SetShield(c.selfAttrs, maxS);
}

inline void FreezeEnemies(const LocalCtx& c, std::vector<Entity>& list, bool enable) {
    if (!enable) { if (!g_frozen.empty()) g_frozen.clear(); return; }
    for (auto& e : list) {
        if (!sdk::IsAlive(e)) continue;
        if (e.team >= 0 && e.team == c.selfTeam) continue;
        auto it = g_frozen.find(e.actor);
        if (it == g_frozen.end()) { g_frozen.emplace(e.actor, e.hp); continue; }
        sdk::SetHealth(e.attrs, it->second);
    }
    if (g_frozen.size() > 512) g_frozen.clear();
}

} // namespace hp