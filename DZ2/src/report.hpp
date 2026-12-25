#pragma once
#include <windows.h>
#include <string>
#include <vector>
#include <cstdio>
#include "mem.hpp"
#include "names.hpp"
#include "objects.hpp"
#include "sdk.hpp"
#include "dbg.hpp"
#include "offsets.hpp"
#include "config.hpp"
#include "overlay.hpp"

namespace report {

inline std::wstring Build() {
    std::wstring r;
    wchar_t b[768];
    r += L"=== dz2 report ===\n";

    swprintf_s(b, L"pid %lu\nbase %llX size %llX\n", mem::g_pid,
               (unsigned long long)mem::g_base, (unsigned long long)mem::g_size);
    r += b;

    const uintptr_t go = mem::Rva(off::GObjects);
    const uintptr_t gn = mem::Rva(off::GNames);
    swprintf_s(b, L"GObjects %llX  GNames %llX\n", (unsigned long long)go, (unsigned long long)gn);
    r += b;

    names::Init();
    const int32_t on = objs::Num();
    swprintf_s(b, L"numElements %d  namePool %llX  blocks0 %llX\n", on, (unsigned long long)names::g_pool, (unsigned long long)names::Block(0));
    r += b;

    if (go && on > 0) {
        for (int32_t i = 1; i < on && i < 6; ++i) {
            const uintptr_t o = objs::At(go, i);
            std::wstring cn;
            const bool ok = names::ClassName(o, cn);
            swprintf_s(b, L"  obj[%d] %llX nameOK %d cls %s\n", i, (unsigned long long)o,
                       ok ? 1 : 0, ok ? cn.c_str() : L"<fail>");
            r += b;
        }
    }

    const uintptr_t gw = mem::Ptr(mem::Rva(off::GWorld));
    swprintf_s(b, L"GWorld raw %llX  scanMode %d\n", (unsigned long long)gw, g_dbg.scanMode.load());
    r += b;

    LocalCtx c;
    Camera cam;
    Guard(L"rep-resolve", [&] { c = sdk::ResolveLocal(); return true; });
    Guard(L"rep-cam", [&] { cam = sdk::GetCamera(c); return true; });

    swprintf_s(b, L"world %llX\ngi %llX  lp %llX\npc %llX  pawn %llX\nselfPS %llX  selfAttrs %llX  team %d\n",
               (unsigned long long)c.world, (unsigned long long)c.gi, (unsigned long long)c.lp,
               (unsigned long long)c.pc, (unsigned long long)c.pawn,
               (unsigned long long)c.selfPS, (unsigned long long)c.selfAttrs, c.selfTeam);
    r += b;

    {
        std::wstring scn, san;
        names::ClassName(c.pawn, scn);
        if (sdk::HeapPtr(c.selfAttrs)) names::ClassName(c.selfAttrs, san);
        swprintf_s(b, L"selfClass %s  selfAttrClass %s\n", scn.c_str(), san.c_str());
        r += b;
    }

    swprintf_s(b, L"camera valid %d loc %.1f %.1f %.1f rot %.1f %.1f fov %.1f\n",
               cam.valid ? 1 : 0, cam.loc.x, cam.loc.y, cam.loc.z,
               cam.rot.pitch, cam.rot.yaw, cam.fov);
    r += b;

    const uintptr_t lvl = c.level ? c.level : (c.pawn ? mem::Ptr(c.pawn + off::UObject_Outer) : 0);
    const int n = lvl ? mem::ReadOr<int32_t>(lvl + off::ULevel_Actors + 8, 0) : 0;
    swprintf_s(b, L"level %llX  actorCount %d\n", (unsigned long long)lvl, n);
    r += b;

    if (lvl && n > 0 && n < 200000) {
        const uintptr_t arr = mem::Ptr(lvl + off::ULevel_Actors);
        int shown = 0;
        for (int i = 0; i < n && shown < 40; ++i) {
            const uintptr_t a = mem::Ptr(arr + (uintptr_t)i * 8);
            if (!a) continue;
            std::wstring cn;
            names::ClassName(a, cn);
            const uintptr_t at = mem::Ptr(a + off::AOakCharacter_Attributes);
            swprintf_s(b, L"  act[%d] %llX attrs %llX cls %s\n", i, (unsigned long long)a,
                       (unsigned long long)at, cn.c_str());
            r += b;
            ++shown;
        }
    }

    if (lvl && n > 0 && n < 200000) {
        const uintptr_t arr2 = mem::Ptr(lvl + off::ULevel_Actors);
        int shown = 0;
        for (int i = 0; i < n && shown < 20; ++i) {
            const uintptr_t a = mem::Ptr(arr2 + (uintptr_t)i * 8);
            if (!sdk::HeapPtr(a)) continue;
            const uintptr_t cl = mem::Ptr(a + off::UObject_Class);
            if (!sdk::HeapPtr(cl)) continue;
            if (!sdk::IsCharClass(cl)) continue;
            std::wstring cn;
            names::ClassName(a, cn);
            swprintf_s(b, L"  CH[%d] %llX cls %s\n", i, (unsigned long long)a, cn.c_str());
            r += b;
            ++shown;
        }
        shown = 0;
        for (int i = 0; i < n && shown < 25; ++i) {
            const uintptr_t a = mem::Ptr(arr2 + (uintptr_t)i * 8);
            if (!sdk::HeapPtr(a)) continue;
            const uintptr_t at = mem::Ptr(a + off::AOakCharacter_Attributes);
            if (!sdk::HeapPtr(at)) continue;
            const uintptr_t ac = mem::Ptr(at + off::UObject_Class);
            if (!sdk::HeapPtr(ac)) continue;
            std::wstring an;
            if (!names::NameOf(ac, an)) continue;
            if (an.find(L"AttributeSet") == std::wstring::npos) continue;
            std::wstring cn;
            names::ClassName(a, cn);
            swprintf_s(b, L"  AS[%d] %llX hp %.1f/%.1f cls %s\n", i, (unsigned long long)a,
                       sdk::CurAttr(at, off::AOakAttributeSet_Health),
                       sdk::CurAttr(at, off::AOakAttributeSet_HealthMax), cn.c_str());
            r += b;
            ++shown;
        }
    }

    Guard(L"rep-probe", [&] { sdk::ProbeAttrs(lvl, mem::Ptr(lvl + off::ULevel_Actors), n, r); return true; });
    swprintf_s(b, L"ovl ok %d vis %d ulw %d mode %d err %lu ex %llX w %d h %d rect %d,%d,%d,%d  espOn %d box %d maxDist %.0f\n",
               g_ovlOk, g_ovlVis, g_ovlUlw, g_ovlMode, g_ovlErr, g_ovlExStyle, g_ovlW, g_ovlH,
               g_ovlRect[0], g_ovlRect[1], g_ovlRect[2], g_ovlRect[3],
               g_cfg.espOn ? 1 : 0, g_cfg.box ? 1 : 0, g_cfg.maxDist);
    r += b;
    swprintf_s(b, L"cnt n=%d char=%d attr=%d mesh=%d bnd=%d hp=%d out=%d\n",
               g_dbg.count.load(), g_dbg.charN.load(), g_dbg.attrsOk.load(), g_dbg.meshOk.load(),
               g_dbg.boundsOk.load(), g_dbg.hpOk.load(), g_dbg.out.load());
    r += b;

    if (c.pawn) {
        std::vector<Entity> l;
        Guard(L"rep-collect", [&] { sdk::Collect(c, 200000.f, l); return true; });
        swprintf_s(b, L"collect %d\n", (int)l.size());
        r += b;
        for (size_t i = 0; i < l.size() && i < 20; ++i) {
            swprintf_s(b, L"  ent %llX hp %.0f/%.0f d %.0f cls %s\n",
                       (unsigned long long)l[i].actor, l[i].hp, l[i].hpMax, l[i].dist, l[i].cls.c_str());
            r += b;
        }
        ViewMatrix pvm;
        pvm.Build(cam.loc, cam.rot, cam.fov, 1280.f, 720.f);
        for (size_t i = 0; i < l.size() && i < 3; ++i) {
            Vec2 pt{}, pb{};
            const Vec3 pT{ l[i].origin.x, l[i].origin.y, l[i].origin.z + l[i].extent.z };
            const Vec3 pB{ l[i].origin.x, l[i].origin.y, l[i].origin.z - l[i].extent.z };
            const double zz = (l[i].origin - cam.loc).Dot(pvm.fwd);
            const bool okT = pvm.Project(pT, pt), okB = pvm.Project(pB, pb);
            wchar_t pbb[256];
            swprintf_s(pbb, L"  proj[%d] z %.1f ok %d/%d t %.1f,%.1f b %.1f,%.1f h %.1f ext %.1f\n",
                       (int)i, zz, okT ? 1 : 0, okB ? 1 : 0, pt.x, pt.y, pb.x, pb.y,
                       pb.y - pt.y, l[i].extent.z);
            r += pbb;
        }
    }
    return r;
}

inline std::wstring ExeDir() {
    wchar_t p[MAX_PATH]{};
    const DWORD n = GetModuleFileNameW(nullptr, p, MAX_PATH);
    if (!n) return {};
    std::wstring s(p, n);
    const size_t k = s.find_last_of(L'\\');
    return (k == std::wstring::npos) ? std::wstring() : s.substr(0, k);
}

inline std::wstring Save() {
    std::vector<std::wstring> cands;
    const std::wstring d = ExeDir();
    if (!d.empty()) cands.push_back(d + L"\\dz2_report.txt");

    wchar_t tmp[MAX_PATH]{};
    if (GetTempPathW(MAX_PATH, tmp)) cands.push_back(std::wstring(tmp) + L"dz2_report.txt");

    wchar_t prof[MAX_PATH]{};
    if (GetEnvironmentVariableW(L"USERPROFILE", prof, MAX_PATH))
        cands.push_back(std::wstring(prof) + L"\\Desktop\\dz2_report.txt");

    cands.push_back(L"C:\\dz2_report.txt");

    const std::wstring t = Build();
    for (const auto& p : cands) {
        FILE* f = nullptr;
        if (_wfopen_s(&f, p.c_str(), L"w, ccs=UTF-8") != 0 || !f) continue;
        fwprintf(f, L"%s", t.c_str());
        fclose(f);
        Log(L"report saved: " + p);
        return p;
    }
    Log(L"report save FAILED");
    return {};
}

} // namespace report