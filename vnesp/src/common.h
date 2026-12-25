// common.h
#pragma once
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <cstdint>
#include <cmath>
#include <algorithm>
#include <string>
#include <vector>
#include <unordered_map>

using ULONG32 = uint32_t;
using ULONG64 = uint64_t;

struct Vec2 { float X, Y; };
struct FVector { float X, Y, Z; };
struct FRotator { float Pitch, Yaw, Roll; };

enum AimSettingId {
    AIM_GAIN,
    AIM_NEAR_FULL_DEG,
    AIM_NEAR_ZERO_DEG,
    AIM_SETTLE_DEG,
    AIM_SETTLE_MS,
    AIM_MAX_DIST_M,
    AIM_CLAMP_DEG,
    AIM_SKIP_RATE,
    AIM_OUTPUT_GAIN,
    AIM_SETTING_COUNT
};

struct AimSettingSpec {
    const char* Name;
    float DefaultValue;
    float Minimum;
    float Maximum;
    float Step;
};

static constexpr AimSettingSpec AIM_SETTING_SPECS[AIM_SETTING_COUNT] = {
    { "AimGain", 0.8f, 0.20f, 3.00f, 0.05f },
    { "AimNearFullDeg", 1.2f, 0.50f, 4.00f, 0.05f },
    { "AimNearZeroDeg", 4.0f, 2.00f, 10.00f, 0.10f },
    { "AimSettleDeg", 0.5f, 0.10f, 2.00f, 0.05f },
    { "AimSettleMs", 160.f, 40.f, 400.f, 10.f },
    { "AimMaxDistM", 80.f, 30.f, 200.f, 5.f },
    { "AimClampDeg", 5.f, 2.00f, 12.00f, 0.25f },
    { "AimSkipRate", 0.2f, 0.0f, 0.5f, 0.05f },
    { "AimOutputGain", 0.016f, 0.0f, 0.50f, 0.001f }
};

// 表示の距離しきい値。棒人間と HP は別々に、詳細読みは 1 本にまとめる
enum EspSettingId {
    ESP_SKEL_DIST_M,
    ESP_HP_DIST_M,
    ESP_DETAIL_DIST_M,
    ESP_SETTING_COUNT
};

static constexpr AimSettingSpec ESP_SETTING_SPECS[ESP_SETTING_COUNT] = {
    { "SkelMaxDistM", 450.f, 50.f, 600.f, 10.f },
    { "HpMaxDistM",   300.f, 20.f, 600.f, 10.f },
    { "DetailDistM",  250.f, 50.f, 600.f, 10.f }
};

enum ConfigKeyId {
    KEY_ESP,
    KEY_BOX,
    KEY_NAME,
    KEY_DIST,
    KEY_MENU,
    KEY_FOV,
    KEY_TEAM,
    KEY_DEAD,
    KEY_SKEL,
    KEY_HP,
    KEY_CROSS,
    KEY_TRIG,
    KEY_RELOAD,
    KEY_QUIT,
    KEY_VIS,
    KEY_ALLY,
    KEY_STATE,
    KEY_DIAG,
    KEY_AIM,
    KEY_PANEL,
    KEY_COUNT
};

inline bool Finite(const FVector& v)
{
    return v.X == v.X && v.Y == v.Y && v.Z == v.Z &&
           std::fabs(v.X) < 1e9f && std::fabs(v.Y) < 1e9f && std::fabs(v.Z) < 1e9f;
}

// 解決済みのポインタと、実測で確定したオフセット。
// 0 は未解決。World と GameState 以外は、解決に成功した時だけ埋まる。
// チェーンが切れたら該当部分だけ 0 に戻して引き直す
struct Ctx {
    ULONG64 World = 0;
    ULONG64 GameState = 0;
    ULONG64 OffPlayerArray = 0;

    ULONG64 LP = 0;
    ULONG64 PC = 0;
    ULONG64 PCM = 0;
    ULONG64 OffPcm = 0;
    ULONG64 Pawn = 0;

    // POV は PCM からの相対。OffFovRel は POV 内の FOV 位置
    ULONG64 OffPOV = 0;
    ULONG64 OffFovRel = 0;
    // 軸制約は LP 側の 1 バイト
    ULONG64 OffAxis = 0;

    ULONG64 OffRootComp = 0;
    ULONG64 OffRelLoc = 0;
    ULONG64 OffName = 0;
};

struct Config {
    bool Esp  = true;
    bool Box  = true;
    bool Name = true;
    bool Dist = true;
    bool Menu = true;
    // 味方にも ESP を出すか。既定は出さない（描画と読みを丸ごと省く）
    bool AllyEsp = false;
    // 軽量モード。診断呼び出し・クローム・十字・状態・可視をまとめて止める。
    // 主力（アシスト・トリガー・箱・骨格・HP）には触らない
    bool LiteMode = false;
    float AimGain = AIM_SETTING_SPECS[AIM_GAIN].DefaultValue;
    float AimNearFullDeg = AIM_SETTING_SPECS[AIM_NEAR_FULL_DEG].DefaultValue;
    float AimNearZeroDeg = AIM_SETTING_SPECS[AIM_NEAR_ZERO_DEG].DefaultValue;
    float AimSettleDeg = AIM_SETTING_SPECS[AIM_SETTLE_DEG].DefaultValue;
    int AimSettleMs = (int)AIM_SETTING_SPECS[AIM_SETTLE_MS].DefaultValue;
    float AimMaxDistM = AIM_SETTING_SPECS[AIM_MAX_DIST_M].DefaultValue;
    float AimClampDeg = AIM_SETTING_SPECS[AIM_CLAMP_DEG].DefaultValue;
    float AimSkipRate = AIM_SETTING_SPECS[AIM_SKIP_RATE].DefaultValue;
    float AimOutputGain = AIM_SETTING_SPECS[AIM_OUTPUT_GAIN].DefaultValue;
    float SkelMaxDistM = ESP_SETTING_SPECS[ESP_SKEL_DIST_M].DefaultValue;
    float HpMaxDistM = ESP_SETTING_SPECS[ESP_HP_DIST_M].DefaultValue;
    float DetailDistM = ESP_SETTING_SPECS[ESP_DETAIL_DIST_M].DefaultValue;
    int PanelRight = 12;
    int PanelTop = 30;
    ULONG32 Key[KEY_COUNT] = {
        VK_F1, VK_F2, VK_F3, VK_F4, VK_F5, VK_OEM_3, VK_F7, VK_F8, VK_F11, VK_F12,
        VK_HOME, VK_END, VK_F10, VK_F9, VK_INSERT, VK_DELETE, VK_NEXT, VK_PAUSE,
        VK_PRIOR, VK_F6
    };
    int  MaxDist   = 450;
    int  MaxTarget = 64;
};

extern Config g_Cfg;

// 診断ファイルの書き出し。既定は無効。Pause で切り替える。
// 有効にすると毎秒 8〜10 回のファイル生成が戻るので、常用はしない
extern bool g_Diag;