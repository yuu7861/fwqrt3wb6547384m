#pragma once
#include <string>
#include <cstdint>
#include "mem.hpp"
#include "offsets.hpp"

namespace names {

// GNames は FNamePool の実体。RVA をそのまま使う（deref しない）
inline uintptr_t g_pool = 0;

inline bool Init() {
    g_pool = mem::Rva(off::GNames);
    return g_pool != 0;
}

inline uintptr_t Block(uint32_t b) {
    if (!g_pool || b >= 0x2000) return 0;
    return mem::Ptr(g_pool + off::FNamePool_Blocks + (uintptr_t)b * 8);
}

inline bool Resolve(uint32_t idx, std::wstring& out) {
    out.clear();
    if (!g_pool || idx == 0) return false;
    const uintptr_t blockPtr = Block(idx >> 16);
    if (!blockPtr) return false;
    const uintptr_t entry = blockPtr + (uintptr_t)(idx & 0xFFFFu) * 2u;
    uint16_t hdr = 0;
    if (!mem::Read(entry, hdr)) return false;
    const int len = hdr >> 6;
    if (len <= 0 || len > 96) return false;
    if (hdr & 1) {
        wchar_t buf[100]{};
        if (!mem::ReadRaw(entry + 2, buf, (size_t)len * 2)) return false;
        out.assign(buf, (size_t)len);
    } else {
        char buf[100]{};
        if (!mem::ReadRaw(entry + 2, buf, (size_t)len)) return false;
        for (int i = 0; i < len; ++i) out.push_back((wchar_t)(unsigned char)buf[i]);
    }
    return true;
}

inline bool NameOf(uintptr_t obj, std::wstring& out) {
    if (!obj) return false;
    const uint32_t idx = mem::ReadOr<uint32_t>(obj + off::UObject_Name, 0);
    return Resolve(idx, out);
}

inline bool ClassName(uintptr_t obj, std::wstring& out) {
    const uintptr_t cls = mem::Ptr(obj + off::UObject_Class);
    if (!cls) return false;
    return NameOf(cls, out);
}

} // namespace names