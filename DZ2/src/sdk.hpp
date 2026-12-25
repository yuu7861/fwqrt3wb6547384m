#pragma once
#include <vector>
#include <string>
#include <cstdint>
#include <cmath>
#include <mutex>
#include <chrono>
#include <algorithm>
#include <unordered_map>
#include "mem.hpp"
#include "math.hpp"
#include "log.hpp"
#include "dbg.hpp"
#include "names.hpp"
#include "objects.hpp"

struct Entity {
    uintptr_t actor = 0, mesh = 0, attrs = 0, ps = 0;
    Vec3 origin{}, extent{};
    float hp = 0, hpMax = 0, shield = 0;
    int   team = -1;
    float dist = 0;
    bool  dead = false;
    std::wstring cls;
    std::wstring name;

    Vec3 head() const { return { origin.x, origin.y, origin.z + extent.z * 0.85 }; }
};

struct Camera {
    Vec3 loc{};
    Rotator rot{};
    double fov = 90.0;
    bool valid = false;
};

struct LocalCtx {
    uintptr_t world = 0, gi = 0, lp = 0, pc = 0, pawn = 0, selfPS = 0, selfAttrs = 0, level = 0;
    int selfTeam = -1;
    bool valid = false;
};

namespace sdk {

inline bool HeapPtr(uintptr_t p) {
    return p >= 0x10000 && p < 0x800000000000ull && (p & 7) == 0;
}

inline bool LooksLikeLevel(uintptr_t level) {
    if (!level || (level & 7)) return false;
    const uintptr_t data = mem::Ptr(level + off::ULevel_Actors);
    const int n = mem::ReadOr<int32_t>(level + off::ULevel_Actors + 8, 0);
    return data && n > 0 && n < 200000;
}

inline uintptr_t ScanWorld() {
    std::vector<mem::Region> regs;
    {
        std::lock_guard<std::mutex> lk(mem::g_regionMx);
        for (const auto& r : mem::g_regions)
            if (r.base >= mem::g_base && r.base < mem::g_base + mem::g_size && r.size <= 0x400000)
                regs.push_back(r);
    }
    std::vector<uint8_t> buf(1u << 20);
    for (const auto& r : regs) {
        for (uintptr_t o = 0; o < r.size; o += buf.size()) {
            const size_t n = (std::min)(buf.size(), r.size - (size_t)o);
            if (!mem::ReadRaw(r.base + o, buf.data(), n)) continue;
            for (size_t i = 0; i + 8 <= n; i += 8) {
                const uintptr_t w = *(const uintptr_t*)(buf.data() + i);
                if (!HeapPtr(w)) continue;
                if (!LooksLikeLevel(mem::Ptr(w + off::UWorld_PersistentLevel))) continue;
                if (!mem::Ptr(w + off::UWorld_OwningGameInstance)) continue;
                Log(L"world by scan -> " + std::to_wstring(w));
                return w;
            }
        }
    }
    return 0;
}

inline uintptr_t GetWorld() {
    const uintptr_t w = mem::Ptr(mem::Rva(off::GWorld));
    if (w) { g_dbg.world = w; g_dbg.scanMode = 0; return w; }

    static auto last = std::chrono::steady_clock::now() - std::chrono::seconds(30);
    const auto now = std::chrono::steady_clock::now();
    if (std::chrono::duration_cast<std::chrono::milliseconds>(now - last).count() < 4000) return 0;
    last = now;

    const uintptr_t s = ScanWorld();
    g_dbg.scanMode = s ? 1 : 2;
    if (s) g_dbg.world = s;
    return s;
}

inline uintptr_t FindControllerByObjects() {
    const uintptr_t arr = objs::Array();
    g_dbg.objects = arr;
    const int32_t n = objs::Num();
    g_dbg.objCount = n;
    if (!arr || !n) return 0;

    for (int32_t i = 1; i < n; ++i) {
        const uintptr_t o = objs::At(arr, i);
        if (!HeapPtr(o)) continue;
        std::wstring cn;
        if (!names::ClassName(o, cn)) continue;
        ++g_dbg.objNamesOk;
        if (cn.find(L"PlayerController") == std::wstring::npos) continue;
        if (!mem::Ptr(o + off::APlayerController_CameraMgr)) continue;
        if (!mem::Ptr(o + off::APlayerController_AckPawn) && !mem::Ptr(o + off::AController_Pawn)) continue;
        ++g_dbg.pcByObj;
        return o;
    }
    return 0;
}

inline LocalCtx ResolveLocal() {
    LocalCtx c{};
    static uintptr_t cachedPC = 0;

    c.world = GetWorld();
    if (c.world) {
        c.gi = mem::Ptr(c.world + off::UWorld_OwningGameInstance);
        g_dbg.gi = c.gi;
        if (c.gi) {
            const uintptr_t arr = mem::Ptr(c.gi + off::UGameInstance_LocalPlayers);
            if (arr) {
                c.lp = mem::Ptr(arr);
                g_dbg.lp = c.lp;
                if (c.lp) {
                    const uintptr_t cands[] = { 0x30, 0x28, 0x38, 0x40, 0x48 };
                    for (uintptr_t cand : cands) {
                        const uintptr_t pc = mem::Ptr(c.lp + cand);
                        if (!HeapPtr(pc)) continue;
                        if (!mem::Ptr(pc + off::APlayerController_CameraMgr)) continue;
                        c.pc = pc;
                        break;
                    }
                }
            }
        }
        c.level = mem::Ptr(c.world + off::UWorld_PersistentLevel);
    }

    if (!c.pc && cachedPC && mem::Ptr(cachedPC + off::APlayerController_CameraMgr)) c.pc = cachedPC;
    if (!c.pc) {
        c.pc = FindControllerByObjects();
        if (c.pc) cachedPC = c.pc;
    }
    g_dbg.pc = c.pc;
    if (!c.pc) return c;

    c.pawn = mem::Ptr(c.pc + off::APlayerController_AckPawn);
    if (!c.pawn) c.pawn = mem::Ptr(c.pc + off::AController_Pawn);
    g_dbg.pawn = c.pawn;
    if (!c.pawn) return c;

    c.selfAttrs = mem::Ptr(c.pawn + off::AOakCharacter_Attributes);
    c.selfPS = mem::Ptr(c.pawn + off::APawn_PlayerState);
    if (c.selfPS) c.selfTeam = mem::ReadOr<int32_t>(c.selfPS + off::AOakPlayerState_TeamId, -1);

    if (!c.level) c.level = mem::Ptr(c.pawn + off::UObject_Outer);
    if (!LooksLikeLevel(c.level)) c.level = 0;

    c.valid = true;
    return c;
}

inline float ReadFov(uintptr_t pov) {
    float a = mem::ReadOr<float>(pov + off::FMinimalViewInfo_FOV, 0.f);
    if (std::isfinite(a) && a > 1.f && a < 179.f) return a;
    float b = mem::ReadOr<float>(pov + off::FMinimalViewInfo_DesiredFOV, 0.f);
    if (std::isfinite(b) && b > 1.f && b < 179.f) return b;
    return 90.f;
}

inline Camera GetCamera(const LocalCtx& c) {
    Camera cam{};
    if (!c.pc) return cam;
    const uintptr_t cm = mem::Ptr(c.pc + off::APlayerController_CameraMgr);
    if (!HeapPtr(cm)) return cam;
    const uintptr_t pov = cm + off::APlayerCameraManager_Cache + off::FCameraCacheEntry_POV;
    if (!mem::ReadRaw(pov + off::FMinimalViewInfo_Location, &cam.loc, sizeof(Vec3))) return cam;
    if (!mem::ReadRaw(pov + off::FMinimalViewInfo_Rotation, &cam.rot, sizeof(Rotator))) return cam;
    cam.fov = (double)ReadFov(pov);
    cam.valid = cam.loc.Finite() && cam.fov > 1.0 && cam.fov < 179.0;
    g_dbg.camValid = cam.valid ? 1 : 0;
    g_dbg.camFov10 = (int)(cam.fov * 10.0);
    g_dbg.camLocX = (uintptr_t)(int64_t)cam.loc.x;
    g_dbg.camLocY = (uintptr_t)(int64_t)cam.loc.y;
    g_dbg.camLocZ = (uintptr_t)(int64_t)cam.loc.z;
    return cam;
}

inline bool IsAlive(const Entity& e) { return !e.dead && e.hp > 0.f; }

inline float CurAttr(uintptr_t attrs, uint32_t attrOff) {
    return mem::ReadOr<float>(attrs + attrOff + off::FGameplayAttributeData_CurrentValue, 0.f);
}

// ---- クラス階層でキャラクタ判定（クラス単位キャッシュ） ----
inline std::unordered_map<uintptr_t, uint8_t> g_clsCache;
inline std::unordered_map<uintptr_t, uint8_t> g_actCache;
inline std::unordered_map<uintptr_t, uint8_t> g_actOk;   // 一度でも確定した個体は固定
inline std::unordered_map<uintptr_t, uint8_t> g_asetCache;
inline std::unordered_map<uintptr_t, uint8_t> g_ctlCache;
inline uintptr_t g_cacheLevel = 0;

inline bool ChainHitsChar(uintptr_t cls) {
    uintptr_t cur = cls;
    for (int d = 0; d < 12 && HeapPtr(cur); ++d) {
        std::wstring n;
        if (names::NameOf(cur, n)) {
            if (n.find(L"OakCharacter") != std::wstring::npos) return true;
            if (n.find(L"CharBot") != std::wstring::npos) return true;
            if (n.find(L"CharPlayer") != std::wstring::npos) return true;
            if (n.find(L"OakAI") != std::wstring::npos) return true;
        }
        cur = mem::Ptr(cur + off::UStruct_SuperStruct);
    }
    return false;
}

inline bool IsCharClass(uintptr_t cls) {
    auto it = g_clsCache.find(cls);
    if (it != g_clsCache.end()) return it->second != 0;
    const bool r = ChainHitsChar(cls);
    g_clsCache.emplace(cls, r ? 1 : 0);
    return r;
}

inline bool AttrSetClassOk(uintptr_t cls) {
    auto it = g_asetCache.find(cls);
    if (it != g_asetCache.end()) return it->second != 0;
    std::wstring n;
    for (int t = 0; t < 3; ++t) {
        if (!names::NameOf(cls, n)) continue;
        const bool r = n.find(L"AttributeSet") != std::wstring::npos;
        g_asetCache.emplace(cls, r ? 1 : 0);
        return r;
    }
    return false;   // 読めなかった → キャッシュしない
}

inline bool IsCharActor(uintptr_t actor) {
    if (g_actOk.find(actor) != g_actOk.end()) return true;   // 確定済みは再判定しない
    auto it = g_actCache.find(actor);
    if (it != g_actCache.end()) return it->second != 0;
    const uintptr_t cls = mem::Ptr(actor + off::UObject_Class);
    if (!HeapPtr(cls)) return false;
    if (!IsCharClass(cls)) { g_actCache.emplace(actor, 0); return false; }

    // RPM は一時的に失敗して 0 を返すので数回試す
    uintptr_t attrs = 0;
    for (int t = 0; t < 3 && !attrs; ++t) attrs = mem::Ptr(actor + off::AOakCharacter_Attributes);
    if (!attrs || !HeapPtr(attrs)) return false;

    uintptr_t acls = 0;
    for (int t = 0; t < 3 && !acls; ++t) acls = mem::Ptr(attrs + off::UObject_Class);
    if (!acls || !HeapPtr(acls)) return false;
    if (!AttrSetClassOk(acls)) return false;

    g_actOk.emplace(actor, 1);
    g_actCache.emplace(actor, 1);
    return true;
}

inline bool IsControllerActor(uintptr_t actor) {
    auto it = g_ctlCache.find(actor);
    if (it != g_ctlCache.end()) return it->second != 0;
    bool r = false;
    std::wstring cn;
    if (names::ClassName(actor, cn)) r = cn.find(L"Controller") != std::wstring::npos;
    g_ctlCache.emplace(actor, r ? 1 : 0);
    return r;
}

inline void Collect(const LocalCtx& c, float maxDist, std::vector<Entity>& out) {
    out.clear();
    g_dbg.count = 0; g_dbg.charN = 0; g_dbg.attrsOk = 0; g_dbg.meshOk = 0;
    g_dbg.boundsOk = 0; g_dbg.hpOk = 0; g_dbg.out = 0;
    if (!c.valid || !c.level) return;

    if (c.level != g_cacheLevel || g_actCache.size() > 60000) {
        g_actCache.clear();
        if (c.level != g_cacheLevel) g_actOk.clear();
        if (g_asetCache.size() > 8000) g_asetCache.clear();
        if (g_ctlCache.size() > 8000) g_ctlCache.clear();
        if (g_clsCache.size() > 8000) g_clsCache.clear();
        g_cacheLevel = c.level;
    }

    Vec3 self{};
    const uintptr_t selfRoot = mem::Ptr(c.pawn + off::AActor_RootComponent);
    if (HeapPtr(selfRoot)) self = mem::ReadOr<Vec3>(selfRoot + off::USceneComponent_RelativeLocation, Vec3{});

    const uintptr_t actors = mem::Ptr(c.level + off::ULevel_Actors);
    const int n = mem::ReadOr<int32_t>(c.level + off::ULevel_Actors + 8, 0);
    g_dbg.level = c.level;
    g_dbg.actors = actors;
    g_dbg.count = n;
    if (!actors || n <= 0 || n > 200000) return;

    std::vector<Entity> tmp;
    tmp.reserve(64);

    std::vector<uintptr_t> seen;
    seen.reserve(64);

    for (int i = 0; i < n; ++i) {
        const uintptr_t ea = mem::Ptr(actors + (uintptr_t)i * 8);
        if (!HeapPtr(ea) || ea == c.pawn) continue;
        uintptr_t a = 0;
        if (IsCharActor(ea)) {
            a = ea;
        } else if (IsControllerActor(ea)) {
            const uintptr_t pp = mem::Ptr(ea + off::AController_Pawn);
            if (HeapPtr(pp) && pp != c.pawn && IsCharActor(pp)) a = pp;
        }
        if (!a) continue;
        if (std::find(seen.begin(), seen.end(), a) != seen.end()) continue;
        seen.push_back(a);
        ++g_dbg.charN;

        const uintptr_t attrs = mem::Ptr(a + off::AOakCharacter_Attributes);
        if (!HeapPtr(attrs)) continue;
        const uintptr_t acls = mem::Ptr(attrs + off::UObject_Class);
        if (!HeapPtr(acls)) continue;
                ++g_dbg.attrsOk;

        const float hp     = CurAttr(attrs, off::AOakAttributeSet_Health);
        const float hpMax  = CurAttr(attrs, off::AOakAttributeSet_HealthMax);
        const float shield = CurAttr(attrs, off::AOakAttributeSet_Shield);
        if (!std::isfinite(hp) || !std::isfinite(hpMax)) continue;
        if (hpMax <= 0.f || hpMax > 1000000.f) continue;
        ++g_dbg.hpOk;

        const uintptr_t root = mem::Ptr(a + off::AActor_RootComponent);
        if (!HeapPtr(root)) continue;
        const Vec3 origin = mem::ReadOr<Vec3>(root + off::USceneComponent_RelativeLocation, Vec3{});
        if (!origin.Finite()) continue;
        if (std::fabs(origin.x) > 5000000.0 || std::fabs(origin.z) > 5000000.0) continue;

        Vec3 extent{ 34.0, 34.0, 88.0 };
        const uintptr_t mesh = mem::Ptr(a + off::ACharacter_Mesh);
        if (HeapPtr(mesh)) {
            ++g_dbg.meshOk;
            Vec3 e{};
            if (mem::ReadRaw(mesh + off::USkinnedMesh_CachedBounds + off::FBoxSphereBounds_BoxExtent,
                             &e, sizeof(Vec3))) {
                if (e.Finite() && e.z > 5.0 && e.z < 500.0) { extent = e; ++g_dbg.boundsOk; }
            }
        }

        const float d = (float)(origin - self).Length();
        if (d > maxDist) continue;

        Entity en{};
        en.actor = a; en.mesh = mesh; en.attrs = attrs;
        en.origin = origin; en.extent = extent; en.dist = d;
        en.hp = hp; en.hpMax = hpMax; en.shield = shield;
        names::ClassName(a, en.cls);

        en.ps = mem::Ptr(a + off::APawn_PlayerState);
        if (HeapPtr(en.ps)) {
            en.team = mem::ReadOr<int32_t>(en.ps + off::AOakPlayerState_TeamId, -1);
            en.dead = mem::ReadOr<uint8_t>(en.ps + off::AOakPlayerState_r_bDead, 0) != 0;
            const uintptr_t nm = mem::Ptr(en.ps + off::APlayerState_PlayerName);
            if (HeapPtr(nm)) en.name = mem::ReadWStr(nm);
        }
        tmp.push_back(std::move(en));
    }

    for (auto& e : tmp) out.push_back(std::move(e));
    g_dbg.out = (int)out.size();
}

inline void ProbeAttrs(uintptr_t lvl, uintptr_t arr, int n, std::wstring& r) {
    if (!lvl || !arr || n <= 0) return;
    int clsHit = 0, shown = 0;
    for (int i = 0; i < n; ++i) {
        const uintptr_t a = mem::Ptr(arr + (uintptr_t)i * 8);
        if (!HeapPtr(a)) continue;
        const uintptr_t cls = mem::Ptr(a + off::UObject_Class);
        if (!HeapPtr(cls) || !IsCharClass(cls)) continue;
        ++clsHit;
        if (shown >= 10) continue;
        const uintptr_t at = mem::Ptr(a + off::AOakCharacter_Attributes);
        const uintptr_t q0 = mem::Ptr(at + 0x00);
        const uintptr_t q1 = mem::Ptr(at + 0x08);
        const uintptr_t q2 = mem::Ptr(at + 0x10);
        const uintptr_t q3 = mem::Ptr(at + 0x18);
        std::wstring cn, q2n;
        names::ClassName(a, cn);
        const bool q2ok = HeapPtr(q2) && names::NameOf(q2, q2n);
        wchar_t bb[420];
        swprintf_s(bb, L"  DBG[%d] a %llX at %llX q2 %llX q2ok %d q2n %s q0 %llX q1 %llX q3 %llX hp %.1f/%.1f sh %.1f cls %s\n",
                   i, (unsigned long long)a, (unsigned long long)at, (unsigned long long)q2, q2ok ? 1 : 0,
                   q2ok ? q2n.c_str() : L"<fail>", (unsigned long long)q0, (unsigned long long)q1,
                   (unsigned long long)q3, CurAttr(at, off::AOakAttributeSet_Health),
                   CurAttr(at, off::AOakAttributeSet_HealthMax), CurAttr(at, off::AOakAttributeSet_Shield),
                   cn.c_str());
        r += bb;
        ++shown;
    }
    wchar_t bb[128];
    swprintf_s(bb, L"probe2 clsHit %d\n", clsHit);
    r += bb;
}
inline bool SetHealth(uintptr_t attrs, float v) {
    mem::Write<float>(attrs + off::AOakAttributeSet_Health + off::FGameplayAttributeData_BaseValue, v);
    return mem::Write<float>(attrs + off::AOakAttributeSet_Health + off::FGameplayAttributeData_CurrentValue, v);
}

inline bool SetShield(uintptr_t attrs, float v) {
    mem::Write<float>(attrs + off::AOakAttributeSet_Shield + off::FGameplayAttributeData_BaseValue, v);
    return mem::Write<float>(attrs + off::AOakAttributeSet_Shield + off::FGameplayAttributeData_CurrentValue, v);
}

} // namespace sdk