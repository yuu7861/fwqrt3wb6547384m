#pragma once
#include <cstdint>
#include <string>
#include "mem.hpp"
#include "offsets.hpp"
#include "names.hpp"

namespace objs {

// GObjects は TUObjectArray の実体。RVA をそのまま使う（deref しない）
inline uintptr_t Array() { return mem::Rva(off::GObjects); }

inline int32_t Num() {
    const uintptr_t a = Array();
    if (!a) return 0;
    const int32_t n = mem::ReadOr<int32_t>(a + off::TUObjectArray_NumElems, 0);
    return (n > 0 && n < 8000000) ? n : 0;
}

inline uintptr_t At(uintptr_t arr, int32_t i) {
    const uint32_t chunk = (uint32_t)i / off::ElementsPerChunk;
    const uint32_t rem   = (uint32_t)i % off::ElementsPerChunk;
    const uintptr_t cp = mem::Ptr(arr + (uintptr_t)chunk * 8);
    if (!cp) return 0;
    return mem::Ptr(cp + (uintptr_t)rem * off::FUObjectItem_Size + off::FUObjectItem_Object);
}

} // namespace objs