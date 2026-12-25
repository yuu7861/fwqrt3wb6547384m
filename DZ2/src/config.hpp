#pragma once
#include <mutex>
#include <atomic>

struct Config {
    bool  espOn = true;
    bool  box = true, hpBar = true, shieldBar = true, dist = true, name = true, team = true;
    bool  teamColors = true, headDot = false, cls = false;
    bool  aimWeak = true, aimDbg = false;
    float maxDist = 20000.f;

    bool  aimOn = false, aimHold = true, humanize = true;
    float aimFov = 180.f, aimSmooth = 4.f;

    bool  godSelf = false, freezeEnemies = false;
};

inline Config      g_cfg;
inline std::mutex  g_cfgMx;

inline Config SnapCfg() { std::lock_guard<std::mutex> lk(g_cfgMx); return g_cfg; }

inline std::atomic<int>  g_entCount{ 0 };
inline std::atomic<int>  g_fps{ 0 };
inline std::atomic<bool> g_quit{ false };