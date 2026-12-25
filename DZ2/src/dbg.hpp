#pragma once
#include <atomic>
#include <cstdint>

struct Dbg {
    std::atomic<uintptr_t> base{ 0 }, world{ 0 }, gi{ 0 }, lp{ 0 }, pc{ 0 }, pawn{ 0 };
    std::atomic<uintptr_t> level{ 0 }, actors{ 0 };
    std::atomic<uintptr_t> objects{ 0 }, names{ 0 };
    std::atomic<int> scanMode{ 0 }, count{ 0 }, attrsOk{ 0 }, meshOk{ 0 }, boundsOk{ 0 }, hpOk{ 0 }, out{ 0 };
    std::atomic<int> objCount{ 0 }, objNamesOk{ 0 }, pcByObj{ 0 }, camValid{ 0 };
    std::atomic<uintptr_t> camLocX{ 0 }, camLocY{ 0 }, camLocZ{ 0 };
    std::atomic<int> camFov10{ 0 };
    std::atomic<int> charN{ 0 };
};

inline Dbg g_dbg;