#pragma once
#include <windows.h>
#include <psapi.h>
#include <tlhelp32.h>
#include <cstdint>
#include <cstdio>
#include <cwchar>
#include <string>
#include <vector>
#include <mutex>
#include <algorithm>
#include "offsets.hpp"
#pragma comment(lib, "psapi.lib")

namespace mem {

inline HANDLE    g_proc = nullptr;
inline DWORD     g_pid  = 0;
inline uintptr_t g_base = 0;
inline size_t    g_size = 0;

struct Region { uintptr_t base; size_t size; };
inline std::vector<Region> g_regions;
inline std::mutex          g_regionMx;

inline bool Valid(uintptr_t a, size_t n) {
    if (a < 0x10000) return false;
    std::lock_guard<std::mutex> lk(g_regionMx);
    auto it = std::upper_bound(g_regions.begin(), g_regions.end(), a,
        [](uintptr_t v, const Region& r) { return v < r.base; });
    if (it == g_regions.begin()) return false;
    --it;
    return a >= it->base && (a + n) <= (it->base + it->size);
}

inline void BuildRegions() {
    std::vector<Region> out;
    uintptr_t a = 0x10000;
    MEMORY_BASIC_INFORMATION mbi{};
    while (VirtualQueryEx(g_proc, (LPCVOID)a, &mbi, sizeof(mbi))) {
        if (mbi.State == MEM_COMMIT &&
            (mbi.Protect & (PAGE_READONLY | PAGE_READWRITE | PAGE_EXECUTE_READ |
                            PAGE_EXECUTE_READWRITE | PAGE_WRITECOPY | PAGE_EXECUTE_WRITECOPY)) &&
            !(mbi.Protect & PAGE_GUARD))
            out.push_back({ (uintptr_t)mbi.BaseAddress, mbi.RegionSize });
        uintptr_t next = (uintptr_t)mbi.BaseAddress + mbi.RegionSize;
        if (next <= a) break;
        a = next;
    }
    std::sort(out.begin(), out.end(), [](const Region& x, const Region& y) { return x.base < y.base; });
    std::lock_guard<std::mutex> lk(g_regionMx);
    g_regions.swap(out);
}

inline bool Init(const wchar_t* exe) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return false;
    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    for (BOOL ok = Process32FirstW(snap, &pe); ok; ok = Process32NextW(snap, &pe))
        if (_wcsicmp(pe.szExeFile, exe) == 0) { g_pid = pe.th32ProcessID; break; }
    CloseHandle(snap);
    if (!g_pid) return false;

    g_proc = OpenProcess(PROCESS_VM_READ | PROCESS_VM_WRITE | PROCESS_VM_OPERATION |
                         PROCESS_QUERY_INFORMATION, FALSE, g_pid);
    if (!g_proc) return false;

    HMODULE mods[1024]; DWORD need = 0;
    if (EnumProcessModulesEx(g_proc, mods, sizeof(mods), &need, LIST_MODULES_ALL)) {
        wchar_t path[MAX_PATH]{};
        for (DWORD i = 0; i < need / sizeof(HMODULE); ++i) {
            if (!GetModuleFileNameExW(g_proc, mods[i], path, MAX_PATH)) continue;
            const wchar_t* fn = wcsrchr(path, L'\\'); fn = fn ? fn + 1 : path;
            if (_wcsicmp(fn, exe) == 0) {
                g_base = (uintptr_t)mods[i];
                MODULEINFO mi{};
                if (GetModuleInformation(g_proc, mods[i], &mi, sizeof(mi)))
                    g_size = mi.SizeOfImage;
                break;
            }
        }
    }
    if (!g_base) return false;
    BuildRegions();
    return true;
}

inline void Shutdown() {
    if (g_proc) CloseHandle(g_proc);
    g_proc = nullptr; g_pid = 0; g_base = 0;
}

inline bool ReadRaw(uintptr_t addr, void* buf, size_t n) {
    if (!g_proc || !Valid(addr, n)) return false;
    SIZE_T got = 0;
    return ReadProcessMemory(g_proc, (LPCVOID)addr, buf, n, &got) && got == n;
}

template <class T>
inline bool Read(uintptr_t addr, T& out) { return ReadRaw(addr, &out, sizeof(T)); }

template <class T>
inline T ReadOr(uintptr_t addr, T def = T{}) { T v{}; return Read(addr, v) ? v : def; }

template <class T>
inline bool Write(uintptr_t addr, const T& v) {
    if (!g_proc || !Valid(addr, sizeof(T))) return false;
    SIZE_T put = 0;
    return WriteProcessMemory(g_proc, (LPVOID)addr, &v, sizeof(T), &put) && put == sizeof(T);
}

inline uintptr_t Ptr(uintptr_t addr) { return ReadOr<uintptr_t>(addr, 0); }

inline std::wstring ReadWStr(uintptr_t addr, int maxChars = 48) {
    if (maxChars < 2) return {};
    if (maxChars > 200) maxChars = 200;
    wchar_t buf[208]{};
    if (!ReadRaw(addr, buf, sizeof(wchar_t) * (size_t)(maxChars - 1))) return {};
    buf[maxChars - 1] = 0;
    return buf;
}

inline uintptr_t Rva(uintptr_t r) { return g_base + r; }

} // namespace mem