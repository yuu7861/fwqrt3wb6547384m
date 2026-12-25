// esp.cpp
#include "esp.h"
#include "offsets.h"
#include <cstdarg>
#include <cstring>
#include <algorithm>
#include <random>

bool g_FovVert  = true;
bool g_FovAuto  = true;
bool g_Vis      = false;
bool g_TeamCol  = true;
bool g_Dead     = true;
bool g_Skel     = true;
bool g_Hp       = true;
bool g_Cross    = true;
bool g_Trig     = true;
bool g_AimAssist = false;
bool g_State    = true;
static const float AIM_JITTER_DEG = 0.4f;
static const float AIM_GAIN_VARIATION = 0.08f;
static const float AIM_DRIFT_MIN_DEG = 0.3f;
static const float AIM_DRIFT_MAX_DEG = 0.5f;
static const float AIM_DRIFT_MIN_PERIOD_MS = 400.0f;
static const float AIM_DRIFT_MAX_PERIOD_MS = 900.0f;
static const float AIM_TWO_PI = 6.28318530718f;
static const float AIM_PITCH_SCALE = 0.6f;
static ULONG64 g_AimLastSwitchAt = 0;
static ULONGLONG g_AimBelowGateSince = 0;
static bool g_AimBelowGateTracking = false;
static bool g_AimNearActive = false;
static bool g_AimSettleActive = false;
static ULONG64 g_AimJitterPawn = 0;
static float g_AimJitterYaw = 0.f;
static float g_AimJitterPitch = 0.f;
static float g_AimDriftAmplitude = 0.f;
static float g_AimDriftPeriodMs = 0.f;
static float g_AimDriftPhase = 0.f;
static ULONGLONG g_AimDriftStartedAt = 0;
static ULONGLONG g_AimTargetAcquiredAt = 0;
static ULONG g_AimRequiredSettleMs = 0;
static std::mt19937 g_AimRng{
    static_cast<std::mt19937::result_type>(GetTickCount64() ^ (GetCurrentProcessId() << 16))
};

static float RandomAimRange(float minValue, float maxValue)
{
    return std::uniform_real_distribution<float>(minValue, maxValue)(g_AimRng);
}

static void StartAimTargetVariation(ULONG64 pawn, ULONGLONG now)
{
    g_AimJitterPawn = pawn;
    g_AimJitterYaw = RandomAimRange(-AIM_JITTER_DEG, AIM_JITTER_DEG);
    g_AimJitterPitch = RandomAimRange(-AIM_JITTER_DEG, AIM_JITTER_DEG);
    g_AimDriftAmplitude = RandomAimRange(AIM_DRIFT_MIN_DEG, AIM_DRIFT_MAX_DEG);
    g_AimDriftPeriodMs = RandomAimRange(AIM_DRIFT_MIN_PERIOD_MS, AIM_DRIFT_MAX_PERIOD_MS);
    g_AimDriftPhase = RandomAimRange(0.f, AIM_TWO_PI);
    g_AimDriftStartedAt = now;
    g_AimTargetAcquiredAt = now;
    g_AimRequiredSettleMs = static_cast<ULONG>(80 + (rand() % 141));
    g_AimBelowGateSince = 0;
    g_AimBelowGateTracking = false;
    g_AimNearActive = false;
    g_AimSettleActive = false;
}

// 縁取り付き文字。DrawCross が先に使うので前方宣言する
static void Label(HDC dc, int x, int y, const wchar_t* s, int len, COLORREF fg);

// 選択中の GDI オブジェクト数。0 でなければ DeleteObject できない。
// SelectObject は必ず Sel を通すので、ここが 0 の地点だけが削除の安全地帯
static int g_SelDepth = 0;

// SelectObject の戻りを必ず復元する。FreeGdi が間に挟まっても、
// 選択深度が 0 に戻るまで実体を消さないので DC が死なない
struct Sel {
    HDC     Dc;
    HGDIOBJ Old;
    bool    Ok;

    Sel(HDC dc, HGDIOBJ o) : Dc(dc), Old(nullptr), Ok(false)
    {
        if (!Dc || !o) return;
        Old = SelectObject(Dc, o);
        Ok = true;
        ++g_SelDepth;
    }

    ~Sel()
    {
        if (!Ok) return;
        if (Old) SelectObject(Dc, Old);
        --g_SelDepth;
    }

    Sel(const Sel&) = delete;
    Sel& operator=(const Sel&) = delete;
};

// ASolarPlayerState
static const ULONG32 PS_SAME_TEAM   = 0x0838;
static const ULONG32 PS_SOCIAL_TEAM = 0x08C0;
static const ULONG32 POS_IN_TEAM    = 0x04F8;

static const ULONG32 HI_LO = 0x0880, HI_HI = 0x08C0;
static const ULONG32 MID_LO = 0x04E0, MID_HI = 0x0520;

// チーム値の走査窓。0x0100..0x08FF を人数分だけ一括で読む
static const ULONG32 TEAM_LO  = 0x0100;
static const ULONG32 TEAM_WIN = 0x0800;
constexpr ULONG32 TEAM_SCAN_LO = MID_LO - 0x10;
constexpr ULONG32 TEAM_SCAN_LEN = (HI_HI + 0x10) - TEAM_SCAN_LO;

// ASolarGameState / ASolarTeamInfo
static const ULONG32 GS_TEAMS        = 0x0740;
static const ULONG32 GS_TEAMS_NUM    = 0x0748;
static const ULONG32 TI_TEAM_ID      = 0x02F8;
static const ULONG32 TI_TEAM_MEMBERS = 0x03B8;
static const ULONG32 TI_MEMBERS_NUM  = 0x03C0;

// ASCMPlayerState
static const ULONG32 PS_OUT_TYPE    = 0x1B71;
static const ULONG32 PS_BATTLE      = 0x1FB0;
static const ULONG32 PS_DEATH_BOX   = 0x1FE8;
static const ULONG32 PS_RESURRECT   = 0x2020;
static const ULONG32 PS_HEALTH_ST   = 0x2031;
// 死亡判定の一括読み範囲。0x1FB0 から 0x2031 までを 1 RPM で取る
static const ULONG32 PS_DEAD_WIN    = 0x0088;

// ASolarCharacter。状態は 1 帯にまとまっているので 1 RPM で全部取る。
// 0x1BA4 bIsDeathVerge / 0x1C15 LifeState / 0x1C38 CurrentRescueState /
// 0x1E60 CurrentTreatState / 0x1E6C TreatmentRecoveryRate
static const ULONG32 CH_STATE      = 0x1BA4;
static const ULONG32 CH_STATE_WIN  = 0x02D0;
static const ULONG32 CH_DOWN       = 0x0000;  // 0x1BA4
static const ULONG32 CH_LIFE       = 0x0071;  // 0x1C15
static const ULONG32 CH_RESCUE     = 0x0094;  // 0x1C38
static const ULONG32 CH_TREAT_ST   = 0x02BC;  // 0x1E60
static const ULONG32 CH_TREAT_RATE = 0x02C8;  // 0x1E6C

// ECharacterLifeState: 0 = Normal / 1 = Dead / 2 = Dissolved
static const uint8_t LIFE_NORMAL    = 0;
static const uint8_t LIFE_DEAD      = 1;
static const uint8_t LIFE_DISSOLVED = 2;

// ERescueState: 0 = None / 1 = Dying / 2 = Rescuing / 3 = BeingRescue
static const uint8_t RESC_NONE   = 0;
static const uint8_t RESC_DYING  = 1;
static const uint8_t RESC_RESCUE = 2;
static const uint8_t RESC_BEING  = 3;

// 治療状態の妥当域。CurrentTreatState は小さな列挙なので、
// ここを外れた値は別フィールドを踏んでいる
static const uint8_t TST_MIN = 1;
static const uint8_t TST_MAX = 8;
// 回復量の妥当域 (毎秒)。外れ値は化け
static const float   TRATE_MIN = 0.5f;
static const float   TRATE_MAX = 200.f;

static const ULONG32 ACHAR_CUR_MESH = 0x4778;
static const ULONG32 CH_ASC         = 0x06B8;

// カプセル走査帯。0x280..0x4A0 を 1 RPM で取る
static const ULONG32 CAP_LO   = 0x0280;
static const ULONG32 CAP_WIN  = 0x0228;

// USolarAbilitySystemComponent
static const ULONG32 ASC_ATTRS      = 0x0168;

// 属性セットの窓。0x28 から 24 要素を 4 刻みで見る
static const ULONG32 HP_WIN_BASE    = 0x0028;
static const int     HP_WIN_N       = 24;

// 実測: このビルドは提示値より +0x04 ずれている。
// 0x40/0x44 が MaxHealth の Base/Current、0x50/0x54 が CurrentHealth の
// Base/Current、0x70/0x74 がグレー HP の Base/Current。150/150/0 が並び、
// 提示値の 0x3C/0x4C/0x6C はすべて 0 を指す。埋め草の 1.14e38 は FinF で弾く。
static const ULONG32 ATTR_MAX       = 0x0044;
static const ULONG32 ATTR_CUR       = 0x0054;
static const ULONG32 ATTR_GREY      = 0x0074;
// MaxHealth.CurrentValue と CurrentHealth.CurrentValue の間隔
static const ULONG32 ATTR_PAIR      = 0x0010;
// グレー HP は CurrentHealth + 0x20
static const ULONG32 ATTR_GREY_D    = 0x0020;
// 最大値・現在値・グレーを 1 RPM で読むための長さ
static const ULONG32 ATTR_WIN       = ATTR_GREY_D + 0x14;

// シールドは ASolarCharacter の直接フィールド。ASC をたどらない。
// 提示値は MaxShieldValue 0x212C / CurrShieldValue 0x2134。
// HP と同様に +0x04 ずれている可能性があるので両方を候補にし、検証で選ぶ。
static const ULONG32 SHD_MAX        = 0x212C;
static const ULONG32 SHD_CUR        = 0x2134;
static const ULONG32 SHD_STATE      = 0x2138;
static const ULONG32 SHD_LEVEL      = 0x2198;
// 診断で一度に出す範囲
static const ULONG32 SHD_DUMP_LO    = 0x2100;
static const ULONG32 SHD_DUMP_WIN   = 0x00A4;

// EShieldState: 0 = NONE / 1 = NORMAL / 2 = RECHARGE / 3 = BREAK
static const uint8_t SHD_RECHARGE = 2;

// USkinnedMeshComponent / USkeletalMesh
static const ULONG32 SKIN_MESH      = 0x0700;
static const ULONG32 SKIN_MESH_ALT  = 0x0698;
static const ULONG32 CST            = 0x09B8;
static const ULONG32 BST            = 0x09A8;
static const ULONG32 CST_ALT        = 0x0950;
static const ULONG32 BST_ALT        = 0x0940;

static const ULONG32 TRANS_STRIDE   = 0x30;
static const ULONG32 TRANS_LOC      = 0x10;

// 一瞬の読み失敗でバーを消さないための保持時間
static const ULONG64 HOLD_MS = 1500;

// HP とシールドを実際に読みに行く間隔。毎フレーム引くと骨と合わせて重い
static const ULONG64 BAR_MS = 100;

// 回復の表示を出し続ける時間。1 回の上昇でこの間だけ点く
static const ULONG64 HEAL_MS = 600;

// 骨格の取得間隔。この間は保持を平行移動して描くだけにする。
// 1 体あたり最大 24KB の ReadBuf なので、毎フレーム引くとフレームが跳ねる
static const ULONG64 SKEL_MS = 40;

// 保持の寿命。取得間隔より十分長く取り、外れても見た目を繋ぐ
static const ULONG64 SKEL_HOLD_MS = 260;

// 1 フレームに骨を取得してよい体数。何人いても山を作らない
static const int SKEL_TICK = 2;

// 1 フレームに骨格を描いてよい体数。ents_ は距離昇順なので、
// 予算は必ず近い個体から順に配られる
static const int SKEL_MAX_DRAW = 7;

// キャッシュ slot の寿命。読みが外れてもこの間は捨てずに再試行する
static const ULONG64 SKEL_SLOT_MS = 3000;

// データ読みの連続失敗をこれだけ許す。超えたらキャッシュを捨てる
static const int SKEL_BAD_MAX = 12;

// 総当たりの掃引はとくに重い。個体ごとにこの間隔を空ける
static const ULONG64 SKEL_SWEEP_MS = 2000;

// 状態の読み間隔。125Hz では状態は変わらないので、読んだ結果を使い回す。
// 位置の凍結判定はこの間隔の間だけ粗くなるが、1500ms の判定には十分
static const ULONG64 DEAD_READ_MS = 200;
static const ULONG64 VIS_READ_MS  = 50;
constexpr ULONG64 PAWN_CACHE_MS = 500;
constexpr float PAWN_CACHE_MARGIN_M = 300.f;

// カメラ 1 フレームあたりの許容変化量。読みの化けを弾くだけで、
// 実プレイの振りはほぼ素通りさせる値にしてある。ここを絞ると
// 視点を振った時に実カメラとの差が開いたまま戻らなくなる
static const float CAM_STEP_LOC = 200.f;
static const float CAM_STEP_ROT = 40.f;
static const float CAM_STEP_FOV = 6.f;

// 先読み時間 (ms)。描画は合成待ちで必ず 1 枚遅れるので、角速度ぶん
// 進めた位置で描いて埋める。大きくすると振り出しで先行し、切り返しで
// 行き過ぎる。小さいと遅れが残る
static const float PRED_MS = 14.f;
// 先読みで動かせる上限 (度)。暴走を防ぐ
static const float PRED_MAX = 18.f;
static const float AIM_MAX_ERROR_DEG = 20.f;
static const float AIM_GATE_FULL_DPS = 400.f;
static const float AIM_GATE_ZERO_DPS = 1400.f;
static const ULONG64 AIM_TARGET_CONFIRM_MS = 80;
static const float AIM_DEADZONE_HALF_WIDTH_RATIO = 0.0f;
static const ULONG64 AIM_TARGET_SWITCH_MS = 150;

// private と公開の FOV がこの範囲で一致していれば本物とみなし、
// FOV クランプを外して即追従させる
static const float FOV_AGREE = 1.5f;

// 骨格は 1 体あたりの読みが重い。遠距離は潰れて判別できないので切る。
// 実際の上限は Config の SkelMaxDistM で、これはその絶対上限
static const float SKEL_MAX_M = 450.f;

// 定期ダンプの間隔。ファイル出力は 1 回で数百行になるので空ける
static const ULONG64 DUMP_MS = 5000;

// クロスヘア判定。半径にこのぶんだけ余裕を足す (cm)。
// 0 にすると肩幅そのままになり、遠距離で厳しすぎる
static const float CROSS_PAD = 6.f;
// これ以遠は判定しない
static const float CROSS_MAX_M = 450.f;
// レイ上の距離の上限。カプセルの値が化けた時の保険
static const float CROSS_MAX_CM = CROSS_MAX_M * 100.f;
// 1 フレームの取りこぼしで点滅させないための保持
static const ULONG64 CROSS_HOLD_MS = 50;

// 発火用の判定は表示と同じ半径を基準に、交戦ごとの g_TrigScale を掛ける。
// 倍率が 1 未満なら輪の内側で撃ち（遅れ）、1 超なら縁の外で撃つ（先読み）。
// TRIG_R_SCALE は診断に出す基準値で、実際の倍率は main.cpp が持つ
static const float TRIG_R_SCALE = 1.f;
// これ以遠は撃たない。表示と同じ距離まで
static const float TRIG_MAX_M = CROSS_MAX_M;

// カプセルの妥当域。外れたら既定値へ落とす
static const float CAP_H_MIN = 20.f,  CAP_H_MAX = 200.f;
static const float CAP_R_MIN = 5.f,   CAP_R_MAX = 100.f;

// 色キャッシュの上限。超えたらフレーム末に全消しする。
// 途中で消すと DC が選択中のハンドルを失うため、消すのは必ず安全地帯
static const size_t PEN_MAX  = 256;
static const size_t PEN2_MAX = 128;
static const size_t BR_MAX   = 256;

// 0x450 は描画のたびに進む基準の刻み。0x458 はそれより遅れて追従し、
// 可視になると現在値へ跳ね上がる。その遅れがそのまま遮蔽の経過になる。
// 0x454 は 0x450 のコピーで遮蔽でも止まらないため使わない。
// 実測: 完全可視 0.000、遮蔽物の角で引っかかった個体 0.116、
// 遮蔽 1.00/2.50/3.05/14.7/19.3。0.08（約 5 フレーム）で切ると
// 角の引っかかりも拾える
static const ULONG32 VIS_LAST_RENDER = 0x0450;
static const ULONG32 VIS_LAG_REF     = 0x0458;
// 遅れがこれを超えたら遮蔽
static const float   VIS_LAG_SEC     = 0.01f;
// 確定は 100ms 継続。解除は角で数フレーム飛ぶことがあるので 250ms 待つ
static const ULONG64 VIS_HIDE_MS     = 100;
static const ULONG64 VIS_CLEAR_MS    = 250;
// これ以遠は更新自体が来ないので判定しない
static const float   VIS_MAX_M       = 300.f;

// 生の中身を出す帯と間隔
static const ULONG32 VIS_RAW_WIN = 0x0800;
static const ULONG64 VIS_RAW_MS  = 8000;

// 死亡判定。LifeState が Dead/Dissolved なら即、ダウンなら生存扱い。
// 信号を点数で見るのは LifeState が読めない時の保険
static const ULONG64 DEAD_CONFIRM_MS = 150;
// 位置がこの時間動かなければ死体の傍証にする
static const ULONG64 DEAD_FREEZE_MS  = 1500;
// 位置の変化を見る距離 (cm)。これ未満は止まっているとみなす
static const float   DEAD_MOVE_CM    = 3.f;

// クロスヘアの色。当たりは紫、外れは灰
static const COLORREF CROSS_ON  = RGB(200, 90, 255);
static const COLORREF CROSS_OFF = RGB(170, 170, 180);

// 状態の色。ダウン=橙 / 蘇生中=緑 / 蘇生され中=青 / 回復=明緑
static const COLORREF DOWN_COL  = RGB(255, 165, 40);
static const COLORREF RESC_COL  = RGB(90, 240, 120);
static const COLORREF BEING_COL = RGB(90, 190, 255);
static const COLORREF HEAL_COL  = RGB(130, 255, 150);
static const COLORREF SHD_HEAL_COL = RGB(110, 190, 255);
static const COLORREF ENEMY_COL = RGB(255, 60, 60);
static const COLORREF ALLY_COL  = RGB(90, 220, 255);
static const COLORREF OCC_COL   = RGB(110, 110, 118);

static inline bool Plaus(ULONG64 v)
{
    return v >= 0x10000 && !(v >> 47) && !(v & 7);
}

static inline bool FinF(float v)
{
    return v == v && v > -1e30f && v < 1e30f;
}

// 先読みの刻み用。GetTickCount64 は 15.6ms 刻みなので使えない
static ULONGLONG QpcUs2()
{
    static LARGE_INTEGER f{};
    if (!f.QuadPart) QueryPerformanceFrequency(&f);

    LARGE_INTEGER c;
    QueryPerformanceCounter(&c);
    return (ULONGLONG)((double)c.QuadPart * 1000000.0 / (double)f.QuadPart);
}

static bool NearPt(const FVector& v, const FVector& c, float tol)
{
    if (!Finite(v)) return false;
    const double dx = (double)v.X - c.X;
    const double dy = (double)v.Y - c.Y;
    const double dz = (double)v.Z - c.Z;
    return dx * dx + dy * dy + dz * dz <= (double)tol * tol;
}

static FVector RotBy(const FQuatF& q, const FVector& v)
{
    const FVector qv{ q.X, q.Y, q.Z };

    const FVector t{
        qv.Y * v.Z - qv.Z * v.Y,
        qv.Z * v.X - qv.X * v.Z,
        qv.X * v.Y - qv.Y * v.X
    };
    const FVector t2{
        qv.Y * t.Z - qv.Z * t.Y,
        qv.Z * t.X - qv.X * t.Z,
        qv.X * t.Y - qv.Y * t.X
    };

    return { v.X + 2.f * (q.W * t.X + t2.X),
             v.Y + 2.f * (q.W * t.Y + t2.Y),
             v.Z + 2.f * (q.W * t.Z + t2.Z) };
}

static FQuatF MulQ(const FQuatF& a, const FQuatF& b)
{
    return {
        a.W * b.X + b.W * a.X + a.Y * b.Z - a.Z * b.Y,
        a.W * b.Y + b.W * a.Y + a.Z * b.X - a.X * b.Z,
        a.W * b.Z + b.W * a.Z + a.X * b.Y - a.Y * b.X,
        a.W * b.W - a.X * b.X - a.Y * b.Y - a.Z * b.Z
    };
}

Esp::Esp()
{
    visOff_ = VIS_LAG_REF;
    ents_.reserve(240);
    stateBuf_.reserve(240);
    gdiTrash_.reserve(64);
}

Esp::~Esp()
{
    FreeGdi();

    for (HGDIOBJ o : gdiTrash_) DeleteObject(o);
    gdiTrash_.clear();
}

// 全消し。選択中のハンドルは消さずに保留へ回す。
// 呼び出し側が安全地帯にいるとは限らないので、ここで判定する
void Esp::FreeGdi()
{
    auto kill = [&](HGDIOBJ o) {
        if (!o) return;
        if (g_SelDepth > 0) gdiTrash_.push_back(o);
        else                DeleteObject(o);
    };

    for (auto& kv : penCache_) kill(kv.second);
    for (auto& kv : penThick_) kill(kv.second);
    for (auto& kv : brCache_)  kill(kv.second);

    penCache_.clear();
    penThick_.clear();
    brCache_.clear();
}

// 保留分を掃き、上限超過のキャッシュを捨てる。
// 何も選択していない地点（フレーム末）からのみ呼ぶ
void Esp::FlushGdi()
{
    if (g_SelDepth > 0) return;

    for (HGDIOBJ o : gdiTrash_) DeleteObject(o);
    gdiTrash_.clear();

    if (!gdiDirty_) return;
    gdiDirty_ = false;

    FreeGdi();
}

// 作成はするが、上限を超えてもここでは消さない。消すのは FlushGdi
HPEN Esp::Pen(COLORREF c)
{
    auto it = penCache_.find(c);
    if (it != penCache_.end()) return it->second;

    HPEN p = CreatePen(PS_SOLID, 1, c);
    if (!p) return (HPEN)GetStockObject(BLACK_PEN);

    if (penCache_.size() >= PEN_MAX) gdiDirty_ = true;
    penCache_[c] = p;
    return p;
}

HPEN Esp::Pen2(COLORREF c)
{
    auto it = penThick_.find(c);
    if (it != penThick_.end()) return it->second;

    HPEN p = CreatePen(PS_SOLID, 2, c);
    if (!p) return (HPEN)GetStockObject(BLACK_PEN);

    if (penThick_.size() >= PEN2_MAX) gdiDirty_ = true;
    penThick_[c] = p;
    return p;
}

HBRUSH Esp::Br(COLORREF c)
{
    auto it = brCache_.find(c);
    if (it != brCache_.end()) return it->second;

    HBRUSH b = CreateSolidBrush(c);
    if (!b) return (HBRUSH)GetStockObject(BLACK_BRUSH);

    if (brCache_.size() >= BR_MAX) gdiDirty_ = true;
    brCache_[c] = b;
    return b;
}

void Esp::Init(Proc* p, Ue* u, Ctx* c)
{
    p_ = p;
    u_ = u;
    c_ = c;
}

void Esp::ResetAimTarget()
{
    aimTargetPawn_ = 0;
    aimCandidatePawn_ = 0;
    aimCandidateAt_ = 0;
    g_AimLastSwitchAt = 0;
    g_AimBelowGateSince = 0;
    g_AimBelowGateTracking = false;
    g_AimNearActive = false;
    g_AimSettleActive = false;
    g_AimJitterPawn = 0;
    g_AimJitterYaw = 0.f;
    g_AimJitterPitch = 0.f;
    g_AimDriftAmplitude = 0.f;
    g_AimDriftPeriodMs = 0.f;
    g_AimDriftPhase = 0.f;
    g_AimDriftStartedAt = 0;
    g_AimTargetAcquiredAt = 0;
    g_AimRequiredSettleMs = 0;
}

void Esp::ResetBad()
{
    camBadAt_ = 0;
    arrBadAt_ = 0;
    emptyAt_ = 0;
    pawnCache_.clear();
    // Ctx が作り直されるのでカメラと軸の基準も捨てる
    camOk_ = false;
    camTs_ = -1.f;
    axisLast_ = 255;
    axisCnt_ = 0;
    axisAuto_ = 255;
    axisAt_ = 0;
    fovAgree_ = false;
    fovSrc_ = 0;
    visCache_.clear();
    meshCache_.clear();
    skelHold_.clear();
    deadCache_.clear();
    visRound_ = 0;
    visCand_ = 0;
    crossPawn_ = 0;
    crossAt_ = 0;
    crossCount_ = 0;
    crossBest_ = 0.f;
    crossDist_ = 0.f;
    ResetAimTarget();

    // 古いハンドルは捨てる。ここも描画外なので選択深度は 0
    FreeGdi();
    for (HGDIOBJ o : gdiTrash_) DeleteObject(o);
    gdiTrash_.clear();
    gdiDirty_ = false;
}

// 位置は実測で固定済み。Insert で入れ直した時に呼ぶ
void Esp::ResetVis()
{
    visCache_.clear();
    meshCache_.clear();
    visOff_ = VIS_LAG_REF;
    visRound_ = 0;
    visCand_ = 0;
}

// 投影の基準軸。自動判定が安定していればそれを、無ければ F6 の設定を使う。
// EAspectRatioAxisConstraint: 0 = MaintainYFOV(垂直) / 1 = MaintainXFOV(水平) /
// 2 = MajorAxisFOV(横長画面では水平)
int Esp::FovAxis() const
{
    if (!g_FovAuto) return g_FovVert ? 0 : 1;

    if (axisAuto_ == 0) return 0;
    if (axisAuto_ == 1 || axisAuto_ == 2) return 1;

    return g_FovVert ? 0 : 1;
}

// DefaultFOV は頻繁に変わらない。1 秒キャッシュ
float Esp::DefFov(ULONG64 now)
{
    if (now - defFovAt_ > 1000) {
        defFovAt_ = now;
        float d = 0.f;
        if (p_->Read(c_->PCM + apcm::DefaultFOV, d) && d >= 20.f && d <= 150.f) defFov_ = d;
    }
    return defFov_ > 0.f ? defFov_ : 90.f;
}

bool Esp::Camera(FVector& loc, FRotator& rot, float& fov)
{
    if (c_->OffFovRel + 4 > pov::Win) return false;

    // 位置・角度・FOV は 1 回の ReadBuf で取る。
    // 別々に読むとスコープ開閉の瞬間に位置と FOV が別フレームになり投影が飛ぶ
    BYTE b[pov::Win]{};
    if (!p_->ReadBuf(c_->PCM + c_->OffPOV, b, sizeof(b))) return false;

    FVector  l{};
    FRotator r{};
    float    f = 0.f;
    float    fPub = 0.f;
    float    ts = 0.f;

    memcpy(&ts, b, 4);
    memcpy(&l, b + pov::Location, sizeof(l));
    memcpy(&r, b + pov::Rotation, sizeof(r));
    memcpy(&f, b + c_->OffFovRel, sizeof(f));

    if (!Finite(l)) return false;
    if (std::fabs(l.X) > 2.0e6f || std::fabs(l.Y) > 2.0e6f) return false;
    if (!std::isfinite(r.Pitch) || r.Pitch < -91.f || r.Pitch > 91.f) return false;
    if (!std::isfinite(r.Yaw) || std::fabs(r.Yaw) > 181.f) return false;

    const ULONG64 now = GetTickCount64();

    // タイムスタンプが大きく巻き戻ったら別シーン。クランプ基準を捨てる
    if (camOk_ && camTs_ >= 0.f && std::isfinite(ts) && ts + 0.5f < camTs_) camOk_ = false;
    if (std::isfinite(ts)) camTs_ = ts;

    // 軸制約は ULocalPlayer + OffAxis。ADS 中に切り替わることはほぼ無いので
    // 250ms キャッシュ。同じ値が 2 回続いた時だけ採用する
    if (c_->OffAxis && c_->LP && now - axisAt_ > 250) {
        axisAt_ = now;

        BYTE ax = 255;
        if (p_->Read(c_->LP + c_->OffAxis, ax) && ax <= 2) {
            if (ax == axisLast_) { if (axisCnt_ < 8) ++axisCnt_; }
            else { axisLast_ = ax; axisCnt_ = 1; }
            if (axisCnt_ >= 2) axisAuto_ = ax;
        }
    }

    // FOV は private の 0x80 を主、公開 CameraCache の 0x3E0 を照合に使う。
    // 両者が一致していれば化けではないので、その時はクランプを外して
    // スコープのズームを 1 フレームで追わせる
    const bool pubOk = p_->Read(c_->PCM + apcm::CameraCacheFov, fPub) &&
                       std::isfinite(fPub) && fPub >= 10.f && fPub <= 170.f;
    const bool privOk = std::isfinite(f) && f >= 10.f && f <= 170.f;

    fovAgree_ = privOk && pubOk && std::fabs(f - fPub) <= FOV_AGREE;

    if (!privOk) {
        if (pubOk) { f = fPub; fovSrc_ = 1; }
        else       { f = DefFov(now); fovSrc_ = 2; }
    }
    else fovSrc_ = 0;

    // 角速度を測って合成待ちぶんを先読みする。表示は必ず 1 枚後ろに
    // 置かれるので、進んだ位置で描かないと遅れとして見える。
    // 止まれば速度が落ちて予測量も 0 に戻る。静的な場面では効かない
    const ULONGLONG tq = QpcUs2();

    if (camVelHave_ && tq > camVelTq_) {
        const float dt = (float)(tq - camVelTq_) / 1000.f;

        // 間が空いたら速度を作り直す。古い速度を引きずらない
        if (dt > 0.5f && dt < 60.f) {
            float dy = r.Yaw - camVelYawSample_;
            if (dy >  180.f) dy -= 360.f;
            if (dy < -180.f) dy += 360.f;

            const float alpha = 1.f - expf(-dt / 8.f);
            camVY_ = camVY_ * (1.f - alpha) + (dy / dt) * alpha;
            camVP_ = camVP_ * (1.f - alpha) +
                     ((r.Pitch - camVelPitchSample_) / dt) * alpha;
        }
        else {
            const float decay = expf(-dt / 8.f);
            camVY_ *= decay;
            camVP_ *= decay;
        }
    }
    else {
        camVY_ = 0.f;
        camVP_ = 0.f;
    }

    camVelTq_ = tq;
    camVelYawSample_ = r.Yaw;
    camVelPitchSample_ = r.Pitch;
    camVelHave_ = true;

    auto pred = [](float v, float lim) {
        float d = v * PRED_MS;
        if (d >  lim) d =  lim;
        if (d < -lim) d = -lim;
        return d;
    };

    r.Yaw += pred(camVY_, PRED_MAX);
    if (r.Yaw >  180.f) r.Yaw -= 360.f;
    if (r.Yaw < -180.f) r.Yaw += 360.f;

    r.Pitch += pred(camVP_, PRED_MAX * 0.6f);
    if (r.Pitch >  89.f) r.Pitch =  89.f;
    if (r.Pitch < -89.f) r.Pitch = -89.f;

    // 化け読み対策のクランプ。予測が乗った後なので係数は控えめにする
    if (camOk_ && now - camAt_ <= 250) {
        const float kLead = 1.15f;

        auto step = [&](float& v, float prev, float lim) {
            float d = v - prev;
            const float ad = std::fabs(d);
            if (d >  lim) d =  lim;
            if (d < -lim) d = -lim;
            v = prev + d * (ad > lim * 0.5f ? 1.f : kLead);
        };

        step(l.X, camLoc_.X, CAM_STEP_LOC);
        step(l.Y, camLoc_.Y, CAM_STEP_LOC);
        step(l.Z, camLoc_.Z, CAM_STEP_LOC);

        step(r.Pitch, camRot_.Pitch, CAM_STEP_ROT);
        step(r.Roll,  camRot_.Roll,  CAM_STEP_ROT);

        // Yaw は ±180 で折り返す。折り返しを差分に直してから判定する
        float dy = r.Yaw - camRot_.Yaw;
        if (dy >  180.f) dy -= 360.f;
        if (dy < -180.f) dy += 360.f;
        const float ady = std::fabs(dy);
        if (dy >  CAM_STEP_ROT) dy =  CAM_STEP_ROT;
        if (dy < -CAM_STEP_ROT) dy = -CAM_STEP_ROT;
        r.Yaw = camRot_.Yaw + dy * (ady > CAM_STEP_ROT * 0.5f ? 1.f : kLead);
        if (r.Yaw >  180.f) r.Yaw -= 360.f;
        if (r.Yaw < -180.f) r.Yaw += 360.f;

        if (!fovAgree_) step(f, camFov_, CAM_STEP_FOV);
    }

    loc = l;
    rot = r;
    fov = f;

    camLoc_ = l;
    camRot_ = r;
    camFov_ = f;
    camAt_  = now;
    camOk_  = true;
    return true;
}

bool Esp::W2S(const FVector& w, Vec2& out) const
{
    const float dx = w.X - camLoc_.X;
    const float dy = w.Y - camLoc_.Y;
    const float dz = w.Z - camLoc_.Z;

    const float cz = dx * fwd_.X + dy * fwd_.Y + dz * fwd_.Z;
    if (cz < 1.f) return false;

    const float cx = dx * rgt_.X + dy * rgt_.Y + dz * rgt_.Z;
    const float cy = dx * up_.X  + dy * up_.Y  + dz * up_.Z;

    const float k = pxScale_ / cz;
    out.X = sw_ * 0.5f + cx * k;
    out.Y = sh_ * 0.5f - cy * k;
    return true;
}

// メッシュは可視判定の ON/OFF に関係なく要る。骨格のヒントと
// bHidden / bHiddenInGame を 1 秒キャッシュで返す。
// 可視判定が先に呼ぶので、骨格側はキャッシュに当たるだけで済む
ULONG64 Esp::MeshOf(ULONG64 pawn, bool& hidden)
{
    hidden = false;
    if (!pawn) return 0;

    const ULONG64 now = GetTickCount64();

    MeshCache* mc = nullptr;
    auto it = meshCache_.find(pawn);
    if (it != meshCache_.end()) mc = &it->second;

    if (!mc || now - mc->At > 1000) {
        MeshCache n{};
        n.At = now;

        // ACHAR_CUR_MESH が駄目なら骨格側が掴んだメッシュと走査値に落とす
        ULONG64 mesh = 0;
        if (!p_->Read(pawn + ACHAR_CUR_MESH, mesh) || !Plaus(mesh)) {
            mesh = 0;
            auto bit = boneCache_.find(pawn);
            if (bit != boneCache_.end() && Plaus(bit->second.Mesh)) mesh = bit->second.Mesh;
            else if (meshOff_ && p_->Read(pawn + meshOff_, mesh) && !Plaus(mesh)) mesh = 0;
        }
        n.Mesh = mesh;

        BYTE af = 0, mf = 0;
        p_->Read(pawn + aactor::Flags, af);
        if (mesh) p_->Read(mesh + usc::Flags, mf);

        n.Hidden = ((af & aactor::BitHidden) != 0) || ((mf & usc::BitHiddenInGame) != 0);

        meshCache_[pawn] = n;
        mc = &meshCache_[pawn];
    }

    hidden = mc->Hidden;
    return mc->Mesh;
}

// 可視判定。0x450 と 0x458 の差（遅れ）をそのまま見る。
// 可視なら 458 は 450 に追従して差が 0 付近、遮蔽されると開く。
// 0x454 は 450 のコピーで遮蔽でも進むため使わない。
// 角で引っかかった個体は数フレーム飛ぶだけなので、閾値は浅く取る。
// 差の読みは VIS_READ_MS 間隔に落とし、その間は前回の判定を使う
void Esp::EvalVis(Ent& e, bool onScreen)
{
    e.Occluded = false;
    if (!g_Vis) return;
    if (e.Dist > VIS_MAX_M) return;

    ++visRound_;

    const ULONG64 now = GetTickCount64();

    VisCache* vc = nullptr;
    auto it = visCache_.find(e.Pawn);
    if (it != visCache_.end()) vc = &it->second;

    if (!vc) {
        VisCache n{};
        n.At = now;
        visCache_[e.Pawn] = n;
        vc = &visCache_[e.Pawn];
    }

    vc->At = now;
    vc->On = onScreen;

    // 前回の読みから間が無いなら、前回の判定をそのまま返す。
    // 状態は 125Hz では動かないので、ここを詰めても見た目は変わらない
    if (vc->ReadAt && now - vc->ReadAt < VIS_READ_MS) {
        e.Occluded = vc->Occ;
        if (!onScreen || e.Dist > VIS_MAX_M) e.Occluded = false;
        return;
    }
    vc->ReadAt = now;

    bool hidden = false;
    const ULONG64 mesh = MeshOf(e.Pawn, hidden);
    if (mesh) ++visMeshOk_;

    vc->Mesh = mesh;
    vc->Hidden = hidden;

    if (hidden) { e.Occluded = true; ++visHidden_; return; }
    if (!mesh) return;

    // 450 と 458 は 12 バイト内。1 回で読む
    float pr[3]{};
    if (!p_->ReadBuf(mesh + VIS_LAST_RENDER, pr, sizeof(pr))) return;

    const float base = pr[0];
    const float ref  = pr[2];

    if (!std::isfinite(base) || !std::isfinite(ref)) return;

    ++visCand_;

    const float lag = base - ref;
    vc->Age = lag;

    // 逆転していたら化け。状態は据え置く
    if (lag < -0.5f) { e.Occluded = vc->Occ; return; }

    if (!vc->Have) { vc->Have = true; e.Occluded = vc->Occ; return; }

    if (lag <= VIS_LAG_SEC) {
        // 可視。連続で続いた時だけ解除する
        vc->HideAt = 0;
        if (!vc->ShowAt) vc->ShowAt = now;
        if (now - vc->ShowAt >= VIS_CLEAR_MS) vc->Occ = false;
    }
    else {
        // 遮蔽。短時間で確定
        vc->ShowAt = 0;
        if (!vc->HideAt) vc->HideAt = now;
        if (now - vc->HideAt >= VIS_HIDE_MS) vc->Occ = true;
    }

    e.Occluded = vc->Occ;

    // 画面外は描画が止まるだけなので確定させない
    if (!onScreen) e.Occluded = false;
    if (e.Dist > VIS_MAX_M) e.Occluded = false;
}

// 可視状態と遅れ。lag が 0.08 を超えたものが遮蔽扱い
void Esp::DumpVis()
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastVisDump_ < 1500) return;
    lastVisDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_vis.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"vis=%d ents=%d hidden=%d meshOk=%d round=%d cand=%d occluded=%d lagMax=%.2f hideMs=%llu clearMs=%llu maxD=%.0f\n",
             g_Vis ? 1 : 0, (int)ents_.size(), visHidden_, visMeshOk_, visRound_,
             visCand_, visCount_, VIS_LAG_SEC, VIS_HIDE_MS, VIS_CLEAR_MS, VIS_MAX_M);

    // 3 体ぶんだけ、遅れと生値。hide/clear が確定までの残り
    int n = 0;
    for (const Ent& e : ents_) {
        if (n >= 3) break;

        auto it = visCache_.find(e.Pawn);
        if (it == visCache_.end() || !it->second.Mesh) continue;

        float pr[3]{};
        p_->ReadBuf(it->second.Mesh + VIS_LAST_RENDER, pr, sizeof(pr));

        const ULONG64 hideMs = it->second.HideAt ? now - it->second.HideAt : 0;
        const ULONG64 showMs = it->second.ShowAt ? now - it->second.ShowAt : 0;

        fwprintf(f, L"pawn=%llX dist=%.0f on=%d occ=%d lag=%.3f hideMs=%llu showMs=%llu v450=%.3f v454=%.3f v458=%.3f\n",
                 e.Pawn, e.Dist, it->second.On ? 1 : 0, e.Occluded ? 1 : 0,
                 it->second.Age, hideMs, showMs, pr[0], pr[1], pr[2]);
        ++n;
    }

    fclose(f);
}

// メッシュの中身を生で出す。位置がずれた時の切り分け用。
// 差分が出た行と、時計らしい大きさの行だけを出す
void Esp::DumpVisRaw()
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastVisRaw_ < VIS_RAW_MS) return;
    lastVisRaw_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_vis_raw.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"skelOk=%d skelFail=%d meshOff=%X visOff=%X ents=%d\n",
             skelOk_, skelFail_, meshOff_, visOff_, (int)ents_.size());

    std::vector<BYTE> a(VIS_RAW_WIN, 0), b(VIS_RAW_WIN, 0);

    int n = 0;
    for (const Ent& e : ents_) {
        if (n >= 2) break;
        if (e.Pawn == c_->Pawn) continue;

        bool hid = false;
        const ULONG64 m = MeshOf(e.Pawn, hid);
        if (!m) continue;

        const ULONG64 mesh = m;

        fwprintf(f, L"=== pawn=%llX mesh=%llX dist=%.0f on=%d occ=%d ===\n",
                 e.Pawn, mesh, e.Dist, e.Occluded ? 1 : 0, e.Occluded ? 1 : 0);

        const bool ra = p_->ReadBuf(mesh, a.data(), a.size());
        Sleep(120);
        const bool rb = p_->ReadBuf(mesh, b.data(), b.size());

        fwprintf(f, L"readA=%d readB=%d\n", ra ? 1 : 0, rb ? 1 : 0);

        for (size_t o = 0; o + 4 <= VIS_RAW_WIN; o += 4) {
            float va = 0.f, vb = 0.f;
            memcpy(&va, a.data() + o, 4);
            memcpy(&vb, b.data() + o, 4);

            const float d = vb - va;
            const bool big = std::isfinite(va) && va > 1.f && va < 1.0e7f;

            // 差分の無い小さい値は捨てる。ノイズで埋まるため
            if (d == 0.f && !big) continue;

            const wchar_t* tag = (d > 0.008f && d < 0.5f) ? L"  <-tick"
                               : (d == 0.f && big)          ? L"  (static)"
                               : L"";

            fwprintf(f, L"%04X a=%12.4f b=%12.4f d=%10.4f%ls\n",
                     (ULONG32)o, va, vb, d, tag);
        }

        ++n;
    }

    fclose(f);
}

// 走査帯を 1 回の ReadBuf で取ってからメモリ内で探す。個体値なのでキャッシュする
bool Esp::Capsule(ULONG64 pawn, ULONG64 root, float& halfH, float& radius)
{
    const ULONG64 now = GetTickCount64();

    auto it = capCache_.find(pawn);
    if (it != capCache_.end() && now - it->second.At < 3000) {
        halfH = it->second.HalfH;
        radius = it->second.Radius;
        it->second.At = now;
        return true;
    }

    BYTE b[CAP_WIN]{};
    if (!p_->ReadBuf(root + CAP_LO, b, sizeof(b))) return false;

    for (ULONG32 o = 0; o + 8 <= sizeof(b); o += 4) {
        float a = 0.f, r = 0.f;
        memcpy(&a, b + o, 4);
        if (a < 60.f || a > 140.f) continue;
        memcpy(&r, b + o + 4, 4);
        if (r < 18.f || r > 60.f) continue;

        CapCache cc{};
        cc.HalfH = a;
        cc.Radius = r;
        cc.At = now;
        capCache_[pawn] = cc;

        halfH = a;
        radius = r;
        return true;
    }
    return false;
}

void Esp::ResolveName(Ent& e)
{
    if (!c_->OffName || !e.PS) return;

    auto it = names_.find(e.PS);
    if (it != names_.end()) { e.Name = it->second; return; }

    std::wstring nm;

    ULONG64 ptr = 0;
    int32_t len = 0;
    if (!p_->Read(e.PS + c_->OffName, ptr) || !ptr) { names_[e.PS] = nm; return; }
    if (!p_->Read(e.PS + c_->OffName + 8, len) || len < 2 || len > 33) { names_[e.PS] = nm; return; }

    wchar_t b[40]{};
    if (!p_->ReadBuf(ptr, b, (size_t)(len - 1) * sizeof(wchar_t))) { names_[e.PS] = nm; return; }

    bool ok = true;
    for (int32_t i = 0; i < len - 1; ++i) {
        const wchar_t ch = b[i];
        if (ch < 0x20 || ch == 0x7F) { ok = false; break; }
    }

    if (ok) nm.assign(b, (size_t)(len - 1));

    names_[e.PS] = nm;
    e.Name = std::move(nm);
}

bool Esp::ReadFStr(ULONG64 base, ULONG32 off, std::wstring& out)
{
    out.clear();
    if (!base) return false;

    ULONG64 ptr = 0;
    int32_t len = 0;
    if (!p_->Read(base + off, ptr) || !ptr) return false;
    if (!p_->Read(base + off + 8, len) || len < 1 || len > 64) return false;

    wchar_t b[72]{};
    if (!p_->ReadBuf(ptr, b, (size_t)(len - 1) * sizeof(wchar_t))) return false;

    for (int32_t i = 0; i < len - 1; ++i)
        if (b[i] < 0x20 || b[i] == 0x7F) return false;

    out.assign(b, (size_t)(len - 1));
    return true;
}

// カメラ前のレイとカプセル軸の最近点を解く。
// 距離が半径以内ならレイが体を貫いているので、レイ上の距離を返す。
// 当たらなければ -1。画面座標より FOV にも箱の当たりにも左右されない。
// scale で半径を絞れるので、表示用と発火用で広さを変えられる
float Esp::RayCapsuleEx(const Ent& e, float scale, float pad) const
{
    // カプセルはキャッシュ値。化けていても落ちないように範囲で潰す
    float h = e.HalfH;
    if (!std::isfinite(h) || h < CAP_H_MIN || h > CAP_H_MAX) h = 88.f;

    float rad = e.Radius;
    if (!std::isfinite(rad) || rad < CAP_R_MIN || rad > CAP_R_MAX) rad = 35.f;

    if (!Finite(camLoc_) || !Finite(fwd_) || !Finite(e.Pos)) return -1.f;

    // 軸 B は鉛直。(0, 0, 2h)
    const float bz = 2.f * h;
    const float c  = bz * bz;

    // w0 = カメラ - 軸の足元
    const float wx = camLoc_.X - e.Pos.X;
    const float wy = camLoc_.Y - e.Pos.Y;
    const float wz = camLoc_.Z - (e.Pos.Z - h);

    const float b  = fwd_.Z * bz;          // D・B
    const float d  = fwd_.X * wx + fwd_.Y * wy + fwd_.Z * wz;  // D・w0
    const float ee = bz * wz;              // B・w0

    // 軸上の位置 s。レイが軸と平行なら足元側へ寄せる
    const float den = c - b * b;
    float s = (den > 1e-4f) ? (ee - b * d) / den
                            : (c > 1e-6f ? ee / c : 0.f);

    if (!std::isfinite(s)) s = 0.f;
    if (s < 0.f) s = 0.f;
    if (s > 1.f) s = 1.f;

    const float t = b * s - d;

    // レイの後ろと、上限より遠いものは切る
    if (!std::isfinite(t)) return -1.f;
    if (t < 1.f || t > CROSS_MAX_CM) return -1.f;

    // レイ上の最近点と軸上の点
    const float px = camLoc_.X + fwd_.X * t;
    const float py = camLoc_.Y + fwd_.Y * t;
    const float pz = camLoc_.Z + fwd_.Z * t;

    const float sx = e.Pos.X;
    const float sy = e.Pos.Y;
    const float sz = (e.Pos.Z - h) + s * bz;

    const float dx = px - sx;
    const float dy = py - sy;
    const float dz = pz - sz;
    const float d2 = dx * dx + dy * dy + dz * dz;

    if (!std::isfinite(d2)) return -1.f;

    const float r = rad * scale + pad;
    if (d2 > r * r) return -1.f;

    return t;
}

float Esp::RayCapsule(const Ent& e) const
{
    return RayCapsuleEx(e, 1.f, CROSS_PAD);
}

// 発火用。表示と同じ判定に交戦ごとの倍率を掛け、手前の 1 体だけ返す。
// 味方・死亡・射程外・壁裏は落とす
ULONG64 Esp::TrigPawn(int& distM) const
{
    distM = 0;
    if (!g_Trig) return 0;

    ULONG64 best = 0;
    float bt = 1e30f;
    int bd = 0;

    for (const Ent& e : ents_) {
        if (e.Pawn == c_->Pawn) continue;
        if (e.Ally) continue;
        if (e.Dist > TRIG_MAX_M) continue;
        if (g_Vis && e.Occluded) continue;

        // 余裕は足さない。倍率だけで広さを振るので、縁の内外がそのまま出る
        const float t = RayCapsuleEx(e, g_TrigScale, 0.f);
        if (t < 0.f) continue;

        if (t < bt) { bt = t; best = e.Pawn; bd = (int)(e.Dist + 0.5f); }
    }

    distM = bd;
    return best;
}

bool Esp::AimError(float& yawError, float& pitchError, float& weight,
                   ULONG32& targetId, ULONG32& distM)
{
    yawError = 0.f;
    pitchError = 0.f;
    weight = 0.f;
    targetId = 0;
    distM = 0;
    auto clearAimTarget = [&]() { ResetAimTarget(); };
    if (!frameValid_ || !c_ || !c_->Pawn) { clearAimTarget(); return false; }

    const float angularSpeedDps = sqrtf(camVY_ * camVY_ + camVP_ * camVP_) * 1000.f;
    const float gateRange = AIM_GATE_ZERO_DPS - AIM_GATE_FULL_DPS;
    float settledWeight = std::clamp(
        (AIM_GATE_ZERO_DPS - angularSpeedDps) / gateRange, 0.f, 1.f);
    if (!std::isfinite(settledWeight)) settledWeight = 0.f;
    const ULONGLONG settleNow = GetTickCount64();
    const ULONG requiredSettleMs = g_AimTargetAcquiredAt
        ? g_AimRequiredSettleMs
        : static_cast<ULONG>(g_Cfg.AimSettleMs);
    if (!std::isfinite(angularSpeedDps) || angularSpeedDps >= AIM_GATE_ZERO_DPS) {
        g_AimBelowGateSince = 0;
        g_AimBelowGateTracking = false;
        settledWeight = 0.f;
    }
    else {
        if (!g_AimBelowGateTracking) {
            g_AimBelowGateSince = settleNow;
            g_AimBelowGateTracking = true;
        }
        if (settleNow - g_AimBelowGateSince < requiredSettleMs ||
            (g_AimTargetAcquiredAt &&
             settleNow - g_AimTargetAcquiredAt < requiredSettleMs)) {
            settledWeight = 0.f;
        }
    }

    const float d2r = 3.14159265f / 180.f;
    float bestScore = AIM_MAX_ERROR_DEG * AIM_MAX_ERROR_DEG * 2.f;
    const Ent* best = nullptr;
    float bestYaw = 0.f, bestPitch = 0.f, bestNorm = 0.f;
    float bestScoreFound = 0.f;
    const Ent* latched = nullptr;
    float latchedYaw = 0.f, latchedPitch = 0.f, latchedNorm = 0.f;
    float latchedScore = 0.f;

    for (Ent& e : ents_) {
        if (e.Pawn == c_->Pawn || e.Ally || e.Dist <= 0.1f ||
            e.Dist > g_Cfg.AimMaxDistM || e.Dist > CROSS_MAX_M) continue;

        // ダウン中は倒れていて狙点が定まらないので、アシストの対象にしない。
        // 蘇生待ちの個体に引っ張られると、立っている敵への寄りが鈍る
        if (e.Down) continue;

        const float dx = e.Pos.X - camLoc_.X;
        const float dy = e.Pos.Y - camLoc_.Y;
        const float dz = e.Pos.Z + e.HalfH * 0.75f - camLoc_.Z;
        const float horizontal = sqrtf(dx * dx + dy * dy);
        if (!std::isfinite(horizontal) || horizontal <= 0.01f) continue;

        const float targetYaw = atan2f(dy, dx) / d2r;
        const float targetPitch = atan2f(dz, horizontal) / d2r;
        float yaw = targetYaw - camRot_.Yaw;
        if (yaw > 180.f) yaw -= 360.f;
        if (yaw < -180.f) yaw += 360.f;
        const float pitch = targetPitch - camRot_.Pitch;
        if (!std::isfinite(yaw) || !std::isfinite(pitch) ||
            fabsf(yaw) > AIM_MAX_ERROR_DEG || fabsf(pitch) > AIM_MAX_ERROR_DEG) continue;

        FVector aimPoint = e.Pos;
        aimPoint.Z += e.HalfH * 0.75f;
        Vec2 aimScreen{};
        if (!W2S(aimPoint, aimScreen)) continue;

        if (g_Vis) {
            if (!g_Cfg.Esp) {
                EvalVis(e, aimScreen.X >= 0.f && aimScreen.X < sw_ &&
                           aimScreen.Y >= 0.f && aimScreen.Y < sh_);
            }
            if (e.Occluded) continue;
        }

        // 半幅・半高は手前距離から直接出す。カプセルの左右端を投影すると
        // 至近や画面端で near 面を割り、対象ごと落ちる
        const float cz = dx * fwd_.X + dy * fwd_.Y + dz * fwd_.Z;
        if (!std::isfinite(cz) || cz < 1.f) continue;

        const float halfW = pxScale_ * e.Radius / cz;
        const float halfV = pxScale_ * e.HalfH * 0.75f / cz;
        if (!std::isfinite(halfW) || halfW <= 0.f ||
            !std::isfinite(halfV) || halfV <= 0.f) continue;

        // 体の輪郭に沿った楕円で正規化する。1 が体の縁
        const float nx = (aimScreen.X - sw_ * 0.5f) / halfW;
        const float ny = (aimScreen.Y - sh_ * 0.5f) / halfV;
        const float norm = sqrtf(nx * nx + ny * ny);
        if (!std::isfinite(norm)) continue;

        const float score = yaw * yaw + pitch * pitch;
        if (e.Pawn == aimTargetPawn_) {
            latched = &e;
            latchedYaw = yaw;
            latchedPitch = pitch;
            latchedNorm = norm;
            latchedScore = score;
        }
        if (score < bestScore) {
            bestScore = score;
            best = &e;
            bestYaw = yaw;
            bestPitch = pitch;
            bestNorm = norm;
            bestScoreFound = score;
        }
    }

    const Ent* selected = nullptr;
    float selectedYaw = 0.f, selectedPitch = 0.f, selectedNorm = 0.f;
    if (latched) {
        aimCandidatePawn_ = 0;
        const ULONG64 now = GetTickCount64();
        const bool challengerWins = best && best != latched &&
                                    bestScoreFound < latchedScore * 0.75f;
        if (!g_AimNearActive && challengerWins &&
            now - g_AimLastSwitchAt >= AIM_TARGET_SWITCH_MS) {
            aimTargetPawn_ = best->Pawn;
            g_AimLastSwitchAt = now;
            StartAimTargetVariation(best->Pawn, now);
            selected = best;
            selectedYaw = bestYaw;
            selectedPitch = bestPitch;
            selectedNorm = bestNorm;
        }
        else {
            selected = latched;
            selectedYaw = latchedYaw;
            selectedPitch = latchedPitch;
            selectedNorm = latchedNorm;
        }
    }
    else {
        aimTargetPawn_ = 0;
        if (!best) { clearAimTarget(); return false; }

        const ULONG64 now = GetTickCount64();
        if (aimCandidatePawn_ != best->Pawn) {
            aimCandidatePawn_ = best->Pawn;
            aimCandidateAt_ = now;
            return false;
        }
        if (now - aimCandidateAt_ < AIM_TARGET_CONFIRM_MS) return false;

        aimTargetPawn_ = best->Pawn;
        g_AimLastSwitchAt = now;
        StartAimTargetVariation(best->Pawn, now);
        selected = best;
        selectedYaw = bestYaw;
        selectedPitch = bestPitch;
        selectedNorm = bestNorm;
    }

    if (g_AimJitterPawn != selected->Pawn) {
        StartAimTargetVariation(selected->Pawn, GetTickCount64());
    }
    const ULONGLONG now = GetTickCount64();
    const float drift = g_AimDriftAmplitude * sinf(
        AIM_TWO_PI * static_cast<float>(now - g_AimDriftStartedAt) /
        g_AimDriftPeriodMs + g_AimDriftPhase);
    selectedYaw += g_AimJitterYaw + drift;
    selectedPitch = (selectedPitch + g_AimJitterPitch + drift) * AIM_PITCH_SCALE;

    const float errDeg = sqrtf(selectedYaw * selectedYaw + selectedPitch * selectedPitch);
    if (!std::isfinite(errDeg)) {
        clearAimTarget();
        return false;
    }
    const float nearT = errDeg <= g_Cfg.AimNearFullDeg
        ? 1.f
        : (errDeg >= g_Cfg.AimNearZeroDeg
            ? 0.f
            : (g_Cfg.AimNearZeroDeg - errDeg) /
              (g_Cfg.AimNearZeroDeg - g_Cfg.AimNearFullDeg));
    if (nearT > 0.f) g_AimNearActive = true;
    if (errDeg < g_Cfg.AimSettleDeg)
        g_AimSettleActive = true;
    else if (errDeg > g_Cfg.AimSettleDeg * 1.6f)
        g_AimSettleActive = false;

    if (g_AimNearActive && errDeg > g_Cfg.AimNearZeroDeg * 1.4f) {
        aimTargetPawn_ = 0;
        aimCandidatePawn_ = 0;
        aimCandidateAt_ = 0;
        g_AimNearActive = false;
        g_AimJitterPawn = 0;
        g_AimJitterYaw = 0.f;
        g_AimJitterPitch = 0.f;
        g_AimDriftAmplitude = 0.f;
        g_AimDriftPeriodMs = 0.f;
        g_AimDriftPhase = 0.f;
        g_AimDriftStartedAt = 0;
        g_AimTargetAcquiredAt = 0;
        g_AimRequiredSettleMs = 0;
        g_AimBelowGateSince = 0;
        g_AimBelowGateTracking = false;
        g_AimSettleActive = false;
        return true;
    }

    const float dzNorm = AIM_DEADZONE_HALF_WIDTH_RATIO;
    const float outsideScale = std::clamp(
        (selectedNorm - dzNorm) / (1.f - dzNorm),
        0.25f,
        1.f);

    weight = settledWeight * nearT;
    const ULONG outputSettleMs = g_AimTargetAcquiredAt
        ? g_AimRequiredSettleMs
        : static_cast<ULONG>(g_Cfg.AimSettleMs);
    if (!g_AimTargetAcquiredAt ||
        now - g_AimTargetAcquiredAt < outputSettleMs) weight = 0.f;
    if (g_AimSettleActive) weight = 0.f;
    if (g_Cfg.AimSkipRate > 0.f &&
        RandomAimRange(0.f, 1.f) < g_Cfg.AimSkipRate) weight = 0.f;

    const float gain = g_Cfg.AimGain * RandomAimRange(
        1.f - AIM_GAIN_VARIATION, 1.f + AIM_GAIN_VARIATION);
    yawError = std::clamp(selectedYaw * outsideScale * gain,
                          -g_Cfg.AimClampDeg, g_Cfg.AimClampDeg);
    pitchError = std::clamp(selectedPitch * outsideScale * gain,
                            -g_Cfg.AimClampDeg, g_Cfg.AimClampDeg);
    targetId = (ULONG32)(selected->Pawn & 0xFFFFFFFFu);
    distM = (ULONG32)(selected->Dist + 0.5f);
    return true;
}

// クロスヘアに重なっている敵を選ぶ。手前の 1 体だけ残す
void Esp::CrossScan()
{
    crossCount_ = 0;
    crossBest_ = 0.f;
    crossDist_ = 0.f;

    if (!g_Cross) { crossPawn_ = 0; crossAt_ = 0; if (g_Diag) DumpCross(); return; }

    ULONG64 best = 0;
    float bt = 1e30f;
    float bd = 0.f;

    // ents_ は距離昇順。近い個体から見るので、同距離なら近い方が残る
    for (const Ent& e : ents_) {
        if (e.Pawn == c_->Pawn) continue;
        if (e.Ally) continue;
        if (e.Dist > CROSS_MAX_M) continue;
        // 壁裏は撃てないので数えない
        if (g_Vis && e.Occluded) continue;

        const float t = RayCapsule(e);
        if (t < 0.f) continue;

        ++crossCount_;
        if (t < bt) { bt = t; bd = e.Dist; best = e.Pawn; }
    }

    const ULONG64 now = GetTickCount64();

    if (best) {
        crossPawn_ = best;
        crossAt_ = now;
        crossDist_ = bd;
        crossBest_ = bt;
    }
    else if (crossPawn_ && now - crossAt_ > CROSS_HOLD_MS) {
        crossPawn_ = 0;
        crossDist_ = 0.f;
        crossBest_ = 0.f;
    }

    if (g_Diag) DumpCross();
}

// 判定の生値。n が 0 のままになる原因を切り分けるため、
// 候補ごとの半径と最近点距離を出す
void Esp::DumpCross()
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastCrossDump_ < DUMP_MS) return;
    lastCrossDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_cross.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    // scale は今の交戦の倍率。t は表示、tf は発火の実値
    fwprintf(f, L"on=%d n=%d pad=%.1f trig=%d trs=%.2f trm=%.0f scale=%.2f best=%.1f pawn=%llX ents=%d vis=%d\n",
             g_Cross ? 1 : 0, crossCount_, CROSS_PAD, g_Trig ? 1 : 0,
             TRIG_R_SCALE, TRIG_MAX_M, g_TrigScale,
             crossBest_, crossPawn_, (int)ents_.size(), g_Vis ? 1 : 0);

    fwprintf(f, L"cam=%.1f %.1f %.1f fwd=%.3f %.3f %.3f\n",
             camLoc_.X, camLoc_.Y, camLoc_.Z, fwd_.X, fwd_.Y, fwd_.Z);

    // t が -1 なら非当たり。半径と halfH が妥当かも同時に見る。
    // 表示用の t と発火用の tf を並べる
    int n = 0;
    for (const Ent& e : ents_) {
        if (n >= 4) break;
        if (e.Pawn == c_->Pawn) continue;

        const float t  = RayCapsule(e);
        const float tf = RayCapsuleEx(e, g_TrigScale, 0.f);

        fwprintf(f, L"pawn=%llX ally=%d occ=%d dist=%.1f halfH=%.1f r=%.1f pos=%.1f %.1f %.1f t=%.1f tf=%.1f\n",
                 e.Pawn, e.Ally ? 1 : 0, e.Occluded ? 1 : 0,
                 e.Dist, e.HalfH, e.Radius, e.Pos.X, e.Pos.Y, e.Pos.Z, t, tf);
        ++n;
    }

    fclose(f);
}

// 画面中央の印。当たっていれば紫の輪、外れていれば灰の点。
// 当たり時は距離を出さないので、輪と中心の点だけを描く
void Esp::DrawCross(HDC dc)
{
    if (!g_Cross || !dc) return;

    const int cx = (int)(sw_ * 0.5f);
    const int cy = (int)(sh_ * 0.5f);
    const bool on = (crossPawn_ != 0);

    const COLORREF cc = on ? CROSS_ON : CROSS_OFF;

    // ペンとブラシはスコープで必ず戻す。復元順は宣言と逆になる
    {
        Sel ps(dc, Pen(cc));
        Sel bs(dc, GetStockObject(NULL_BRUSH));

        const int rr = on ? 9 : 3;
        Ellipse(dc, cx - rr, cy - rr, cx + rr, cy + rr);
    }

    if (!on) return;

    // 中心の点。FillRect は選択状態を触らないので Sel は要らない
    RECT dot{ cx - 1, cy - 1, cx + 2, cy + 2 };
    FillRect(dc, &dot, Br(cc));
}

bool Esp::C2WOf(ULONG64 mesh, const FVector& pos, ULONG64& out)
{
    auto band = [&](ULONG32 lo, ULONG32 hi) -> bool {
        BYTE b[TRANS_STRIDE]{};

        for (ULONG32 o = lo; o < hi; o += 0x10) {
            if (!p_->ReadBuf(mesh + o, b, sizeof(b))) continue;

            FQuatF q{};
            FVector t{}, s{};
            memcpy(&q, b, sizeof(q));
            memcpy(&t, b + TRANS_LOC, sizeof(t));
            memcpy(&s, b + 0x20, sizeof(s));

            const float ql = q.X * q.X + q.Y * q.Y + q.Z * q.Z + q.W * q.W;
            if (ql < 0.9f || ql > 1.1f) continue;
            if (!Finite(t) || !Finite(s)) continue;
            if (std::fabs(s.X) < 0.01f || std::fabs(s.X) > 100.f) continue;
            if (std::fabs(s.Y) < 0.01f || std::fabs(s.Y) > 100.f) continue;
            if (std::fabs(s.Z) < 0.01f || std::fabs(s.Z) > 100.f) continue;
            if (!NearPt(t, pos, 200.f)) continue;

            out = mesh + o;
            return true;
        }
        return false;
    };

    if (band(0x140, 0x320)) return true;
    return band(0x40, 0x600);
}

bool Esp::ArrayAt(ULONG64 mesh, ULONG32 off, ULONG64& slot, int32_t& num)
{
    ULONG64 data = 0;
    int32_t n = 0, mx = 0;

    if (!p_->Read(mesh + off, data) || !Plaus(data)) return false;
    if (!p_->Read(mesh + off + 8, n) || n < 24 || n > 800) return false;
    if (!p_->Read(mesh + off + 0x0C, mx) || mx < n || mx > 2000) return false;

    BYTE buf[8 * TRANS_STRIDE]{};
    if (!p_->ReadBuf(data, buf, sizeof(buf))) return false;

    float maxT = 0.f;

    for (int i = 0; i < 8; ++i) {
        const BYTE* b = buf + (size_t)i * TRANS_STRIDE;

        FQuatF q{};
        FVector t{};
        memcpy(&q, b, sizeof(q));
        memcpy(&t, b + TRANS_LOC, sizeof(t));

        const float ql = q.X * q.X + q.Y * q.Y + q.Z * q.Z + q.W * q.W;
        if (ql < 0.5f || ql > 1.5f) return false;
        if (!Finite(t)) return false;
        if (std::fabs(t.X) > 500.f || std::fabs(t.Y) > 500.f || std::fabs(t.Z) > 500.f) return false;

        const float m = sqrtf(t.X * t.X + t.Y * t.Y + t.Z * t.Z);
        if (m > maxT) maxT = m;
    }

    if (maxT < 40.f) return false;

    slot = mesh + off;
    num = n;
    return true;
}

int Esp::FindBoneArray(ULONG64 mesh, ULONG64& slot, int32_t& num, int& mode)
{
    mode = 0;

    static const ULONG32 kCand[][2] = {
        { CST,     1 }, { BST,     2 },
        { CST_ALT, 1 }, { BST_ALT, 2 },
        { 0x0960,  1 }, { 0x0930,  2 }
    };

    for (const auto& c : kCand) {
        if (!ArrayAt(mesh, c[0], slot, num)) continue;
        skelOff_ = c[0];
        mode = c[1];
        return mode;
    }

    for (ULONG32 o = 0x0920; o < 0x0A80; o += 8) {
        bool skip = false;
        for (const auto& c : kCand) if (c[0] == o) { skip = true; break; }
        if (skip) continue;

        if (!ArrayAt(mesh, o, slot, num)) continue;
        skelOff_ = o;
        mode = 1;
        return mode;
    }

    return 0;
}

bool Esp::FindParents(ULONG64 mesh, int32_t num, std::vector<int16_t>& par)
{
    par.clear();

    for (ULONG32 sm : { SKIN_MESH, SKIN_MESH_ALT }) {
        ULONG64 sk = 0;
        if (!p_->Read(mesh + sm, sk) || !Plaus(sk)) continue;

        for (ULONG32 o = 0x40; o < 0x800; o += 8) {
            ULONG64 d = 0;
            int32_t n = 0, mx = 0;
            if (!p_->Read(sk + o, d) || !Plaus(d)) continue;
            if (!p_->Read(sk + o + 8, n) || n != num) continue;
            if (!p_->Read(sk + o + 0x0C, mx) || mx < n || mx > 4096) continue;

            static const ULONG32 kStride[] = { 0x0C, 0x10 };

            for (ULONG32 st : kStride) {
                std::vector<BYTE> b((size_t)n * st);
                if (!p_->ReadBuf(d, b.data(), b.size())) continue;

                std::vector<int16_t> p2((size_t)n, -1);
                bool ok = true;

                for (int32_t i = 0; i < n; ++i) {
                    int32_t pi = 0;
                    memcpy(&pi, b.data() + (size_t)i * st + 8, 4);

                    if (i == 0) {
                        if (pi != -1 && pi != 0) { ok = false; break; }
                        p2[0] = -1;
                        continue;
                    }

                    if (pi < 0 || pi >= i) { ok = false; break; }
                    p2[(size_t)i] = (int16_t)pi;
                }

                if (!ok) continue;
                par = std::move(p2);
                return true;
            }
        }
    }

    return false;
}

bool Esp::FixedPose(const std::vector<FVector>& local)
{
    if (local.size() < 23) return false;

    static const int kNeed[] = { 1, 2, 3, 4, 5, 6, 8, 9, 12, 13, 15, 16, 17, 19, 20, 21 };
    for (int i : kNeed) {
        const FVector& v = local[(size_t)i];
        if (!Finite(v)) return false;
        if (std::fabs(v.X) > 400.f || std::fabs(v.Y) > 400.f || std::fabs(v.Z) > 400.f) return false;
    }

    const float zp = local[1].Z;

    if (local[6].Z <= zp + 30.f) return false;
    if (local[17].Z > zp || local[21].Z > zp) return false;
    if (local[15].Z > zp + 5.f || local[19].Z > zp + 5.f) return false;
    if (local[16].Z > local[15].Z + 1.f || local[20].Z > local[19].Z + 1.f) return false;

    return true;
}

// hint にはメッシュキャッシュの値を渡す。
// 解決は安い順に 4 段。走査を伴う段だけ予算で制限する
bool Esp::BoneWorld(const Ent& e, ULONG64 hint, std::vector<FVector>& world,
                    std::vector<FVector>& local, int& mode)
{
    world.clear();
    local.clear();
    mode = 0;
    if (!e.Pawn) return false;

    const ULONG64 now = GetTickCount64();

    BoneCache* bc = nullptr;
    auto it = boneCache_.find(e.Pawn);
    if (it != boneCache_.end()) bc = &it->second;

    ULONG64 mesh = 0, c2w = 0, slot = 0;
    int32_t num = 0;
    int md = 0;
    ULONG32 mOff = 0;

    // 1. 既存 slot の再検証。2 読みだけで済む
    if (bc && bc->Slot && now - bc->At < SKEL_SLOT_MS) {
        int32_t n = 0, mx = 0;
        const bool nOk = p_->Read(bc->Slot + 8, n) && n == bc->Num;
        const bool mxOk = p_->Read(bc->Slot + 0x0C, mx);

        // Max が読めないだけなら Num 一致で通す。1 回の失敗で捨てない
        if (nOk && (!mxOk || mx >= n)) {
            mesh  = bc->Mesh;
            c2w   = bc->C2W;
            slot  = bc->Slot;
            num   = n;
            md    = bc->Mode;
            mOff  = bc->MeshOff;
            bc->At = now;
            bc->VBad = 0;
        }
        else if (++bc->VBad >= 2) {
            bc->Slot = 0;
            bc->ParOk = false;
            bc->VBad = 0;
        }
    }

    // 2. メッシュが同じなら保存した相対位置で作り直す。走査も C2WOf も無し
    if (!slot && bc && bc->Mesh && bc->ArrOff) {
        ULONG64 mm = 0;
        if (p_->Read(e.Pawn + ACHAR_CUR_MESH, mm) && mm == bc->Mesh) {
            ULONG64 d = 0;
            int32_t n = 0;
            if (p_->Read(mm + bc->ArrOff, d) && Plaus(d) &&
                p_->Read(mm + bc->ArrOff + 8, n) && n == bc->Num) {
                mesh = mm;
                c2w  = mm + bc->C2WOff;
                slot = mm + bc->ArrOff;
                num  = n;
                md   = bc->Mode;
                mOff = bc->MeshOff;
            }
        }
    }

    // 3. ここから走査を伴う。1 フレームに 2 体まで
    if (!slot && Plaus(hint) && resolveBudget_ > 0) {
        --resolveBudget_;

        ULONG64 cc = 0;
        if (C2WOf(hint, e.Pos, cc)) {
            ULONG64 sl = 0;
            int32_t nn = 0;
            int m2 = 0;
            if (FindBoneArray(hint, sl, nn, m2)) {
                mesh = hint; c2w = cc; slot = sl; num = nn; md = m2;
            }
        }
    }

    if (!slot && resolveBudget_ > 0) {
        --resolveBudget_;

        ULONG32 cand[8]{};
        int nc = 0;

        cand[nc++] = ACHAR_CUR_MESH;
        if (mOff && mOff != ACHAR_CUR_MESH) cand[nc++] = mOff;
        if (meshOff_ && meshOff_ != ACHAR_CUR_MESH && meshOff_ != mOff) cand[nc++] = meshOff_;

        bool hadMesh = false;

        for (int i = 0; i < nc && !slot; ++i) {
            ULONG64 mm = 0;
            if (!p_->Read(e.Pawn + cand[i], mm) || !Plaus(mm)) continue;

            ULONG64 cc = 0;
            if (!C2WOf(mm, e.Pos, cc)) continue;

            hadMesh = true;

            ULONG64 sl = 0;
            int32_t nn = 0;
            int m2 = 0;
            if (!FindBoneArray(mm, sl, nn, m2)) continue;

            mesh = mm; c2w = cc; slot = sl; num = nn; md = m2; mOff = cand[i];
        }

        // 4. 総当たり。とくに重いので個体ごとに 2 秒空ける
        if (!slot && (!bc || now - bc->SweepAt > SKEL_SWEEP_MS)) {
            if (bc) bc->SweepAt = now;

            for (ULONG32 o = 0x200; o < 0x900; o += 8) {
                if (o == ACHAR_CUR_MESH) continue;

                ULONG64 mm = 0;
                if (!p_->Read(e.Pawn + o, mm) || !Plaus(mm)) continue;

                ULONG64 cc = 0;
                if (!C2WOf(mm, e.Pos, cc)) continue;

                hadMesh = true;

                ULONG64 sl = 0;
                int32_t nn = 0;
                int m2 = 0;
                if (!FindBoneArray(mm, sl, nn, m2)) continue;

                mesh = mm; c2w = cc; slot = sl; num = nn; md = m2; mOff = o;
                meshOff_ = o;
                break;
            }
        }

        if (!slot) {
            if (hadMesh) ++arrSkelFail_;
            else ++meshFail_;
            return false;
        }
    }

    if (!slot) return false;

    if (!bc) {
        BoneCache nbc{};
        boneCache_[e.Pawn] = std::move(nbc);
        bc = &boneCache_[e.Pawn];
    }

    if (bc->Slot != slot || bc->Mesh != mesh) {
        bc->Mesh = mesh;
        bc->C2W  = c2w;
        bc->Slot = slot;
        bc->Num  = num;
        bc->Mode = md;
        bc->MeshOff = mOff;
        bc->C2WOff = (ULONG32)(c2w - mesh);
        bc->ArrOff = (ULONG32)(slot - mesh);
        bc->ParOk = false;
        bc->VBad = 0;
        bc->Bad = 0;
    }
    bc->At = now;

    mode = md;

    BYTE cb[TRANS_STRIDE]{};
    if (!p_->ReadBuf(c2w, cb, sizeof(cb))) {
        // データが読めないだけなら捨てない。保持が覆う間は再試行する
        if (++bc->Bad >= SKEL_BAD_MAX) { bc->Slot = 0; bc->ParOk = false; bc->Bad = 0; }
        return false;
    }

    FQuatF cq{};
    FVector ct{}, cs{};
    memcpy(&cq, cb, sizeof(cq));
    memcpy(&ct, cb + TRANS_LOC, sizeof(ct));
    memcpy(&cs, cb + 0x20, sizeof(cs));

    if (!Finite(ct) || !Finite(cs)) {
        if (++bc->Bad >= SKEL_BAD_MAX) { bc->Slot = 0; bc->ParOk = false; bc->Bad = 0; }
        return false;
    }
    if (std::fabs(cs.X) < 0.01f || std::fabs(cs.X) > 100.f) cs = { 1.f, 1.f, 1.f };
    if (std::fabs(cs.Z) < 0.01f || std::fabs(cs.Z) > 100.f) cs = { 1.f, 1.f, 1.f };

    ULONG64 data = 0;
    if (!p_->Read(slot, data) || !Plaus(data)) {
        if (++bc->Bad >= SKEL_BAD_MAX) { bc->Slot = 0; bc->ParOk = false; bc->Bad = 0; }
        return false;
    }

    int32_t cnt = num;
    if (cnt > 512) cnt = 512;

    boneRaw_.resize((size_t)cnt * TRANS_STRIDE);
    if (!p_->ReadBuf(data, boneRaw_.data(), boneRaw_.size())) {
        if (++bc->Bad >= SKEL_BAD_MAX) { bc->Slot = 0; bc->ParOk = false; bc->Bad = 0; }
        return false;
    }

    bc->Bad = 0;

    local.resize((size_t)cnt);
    world.resize((size_t)cnt);

    for (int32_t i = 0; i < cnt; ++i)
        memcpy(&local[(size_t)i], boneRaw_.data() + (size_t)i * TRANS_STRIDE + TRANS_LOC,
               sizeof(FVector));

    // 親配列はメッシュと要素数が同じ間は使い回す。毎フレーム走査しない
    const std::vector<int16_t>* par = nullptr;
    if (mode == 2) {
        if (bc->ParOk && (int32_t)bc->Par.size() == cnt) {
            par = &bc->Par;
        }
        else {
            bc->ParOk = false;
            if (FindParents(mesh, cnt, bc->Par)) bc->ParOk = true;
            if (bc->ParOk) par = &bc->Par;
        }
    }

    if (mode == 2 && par) {
        skQuat_.resize((size_t)cnt);
        skPos_.resize((size_t)cnt);

        for (int32_t i = 0; i < cnt; ++i) {
            FQuatF q{};
            memcpy(&q, boneRaw_.data() + (size_t)i * TRANS_STRIDE, sizeof(q));

            const FVector& t = local[(size_t)i];
            const int16_t pi = (*par)[(size_t)i];

            FQuatF pq = cq;
            FVector pt = ct;

            if (pi >= 0 && pi < i) {
                pq = skQuat_[(size_t)pi];
                pt = skPos_[(size_t)pi];
            }

            skQuat_[(size_t)i] = MulQ(pq, q);

            const FVector s{ t.X * cs.X, t.Y * cs.Y, t.Z * cs.Z };
            const FVector r = RotBy(pq, s);
            skPos_[(size_t)i] = { pt.X + r.X, pt.Y + r.Y, pt.Z + r.Z };
        }

        for (int32_t i = 0; i < cnt; ++i) world[(size_t)i] = skPos_[(size_t)i];
    }
    else {
        for (int32_t i = 0; i < cnt; ++i) {
            const FVector& t = local[(size_t)i];
            const FVector s{ t.X * cs.X, t.Y * cs.Y, t.Z * cs.Z };
            const FVector r = RotBy(cq, s);
            world[(size_t)i] = { ct.X + r.X, ct.Y + r.Y, ct.Z + r.Z };
        }
    }

    return true;
}

// 属性セット窓を書き出す。オフセット確定用。前回値と並べる
// 全件舐めると重いので、採用中のセットを先頭に最大 3 件だけ出す
void Esp::DumpHp(ULONG64 pawn, ULONG64 asc, const std::vector<ULONG64>& sets,
                 const HpCache& hc)
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastHpDump_ < DUMP_MS) return;
    lastHpDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_hp.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"pawn=%llX asc=%llX n=%d locked cur=%X max=%X grey=%X last=%X\n",
             pawn, asc, (int)sets.size(), hc.CurOff, hc.MaxOff, hc.GreyOff, hpCurOff_);

    // 0x6B8 が本当に ASC か、ASC + 0x168 が属性配列かを毎回確かめる
    fwprintf(f, L"--- pawn 6A0..6D8 ---\n");
    for (ULONG32 o = 0x6A0; o <= 0x6D8; o += 8) {
        ULONG64 v = 0, vt = 0;
        p_->Read(pawn + o, v);
        if (Plaus(v)) p_->Read(v, vt);
        fwprintf(f, L"p+%X = %llX vt=%llX\n", o, v, vt);
    }

    // 採用セットを先頭に、最大 3 件
    size_t pick[3]{};
    int nPick = 0;

    if (hc.Attr) {
        for (size_t i = 0; i < sets.size(); ++i)
            if (sets[i] == hc.Attr) { pick[nPick++] = i; break; }
    }
    for (size_t i = 0; i < sets.size() && nPick < 3; ++i) {
        if (hc.Attr && sets[i] == hc.Attr) continue;
        pick[nPick++] = i;
    }

    for (int pi = 0; pi < nPick; ++pi) {
        const size_t i = pick[pi];
        const ULONG64 a = sets[i];

        ULONG64 vt = 0, cls = 0;
        p_->Read(a, vt);
        p_->Read(a + 0x10, cls);

        fwprintf(f, L"--- set[%d/%d] %llX vt=%llX cls=%llX ---\n",
                 (int)i, (int)sets.size(), a, vt, cls);

        float w[32]{};
        if (!p_->ReadBuf(a + 0x20, w, sizeof(w))) { fwprintf(f, L"read fail\n"); continue; }

        auto it = hpSnap_.find(a);
        const HpSnap* sn = (it != hpSnap_.end() && it->second.Ok) ? &it->second : nullptr;

        for (int k = 0; k < 32; k += 4) {
            const ULONG32 off = 0x20 + (ULONG32)k * 4;

            fwprintf(f, L"%03X prev:", off);
            for (int j = 0; j < 4; ++j) {
                const int idx = (int)(off + (ULONG32)j * 4 - HP_WIN_BASE) / 4;
                if (sn && idx >= 0 && idx < HP_WIN_N) fwprintf(f, L" %9.3f", sn->V[idx]);
                else fwprintf(f, L" %9s", L"-");
            }
            fwprintf(f, L"\n");

            fwprintf(f, L"%03X cur :", off);
            for (int j = 0; j < 4; ++j) {
                const ULONG32 o2 = off + (ULONG32)j * 4;
                const wchar_t mk = (o2 == ATTR_CUR)  ? L'*'
                                 : (o2 == ATTR_MAX)  ? L'#'
                                 : (o2 == ATTR_GREY) ? L'~' : 0;
                fwprintf(f, L" %9.3f%lc", w[j], mk);
            }
            fwprintf(f, L"\n");
        }
    }

    fclose(f);
}

// ダメージで減った float を探して、その 0x10 手前を最大値として固定する
bool Esp::ResolveHp(ULONG64 pawn, HpCache& hc)
{
    ULONG64 asc = 0;
    if (!p_->Read(pawn + CH_ASC, asc) || !Plaus(asc)) return false;

    ULONG64 data = 0;
    int32_t num = 0, mx = 0;
    if (!p_->Read(asc + ASC_ATTRS, data) || !Plaus(data)) return false;
    if (!p_->Read(asc + ASC_ATTRS + 8, num) || num < 1 || num > 32) return false;
    if (!p_->Read(asc + ASC_ATTRS + 0x0C, mx) || mx < num || mx > 64) return false;

    hpSets_.resize((size_t)num);
    if (!p_->ReadBuf(data, hpSets_.data(), (size_t)num * sizeof(ULONG64))) return false;

    const ULONG64 now = GetTickCount64();
    const int pairN = (int)(ATTR_PAIR / 4);

    // 窓は 1 回だけ読み、判定とスナップショット更新で使い回す
    hpWins_.assign(hpSets_.size() * HP_WIN_N, 0.f);
    setOk_.assign(hpSets_.size(), 0);

    for (size_t i = 0; i < hpSets_.size(); ++i) {
        const ULONG64 a = hpSets_[i];
        if (!Plaus(a)) continue;

        float* w = &hpWins_[i * HP_WIN_N];
        if (!p_->ReadBuf(a + HP_WIN_BASE, w, HP_WIN_N * sizeof(float))) continue;
        setOk_[i] = 1;
    }

    ULONG64 hitSet = 0;
    int hitCur = -1;
    float hitDrop = 0.f;

    // 直近に確定した位置。全個体で共通のレイアウトなので再検証して使う
    ULONG64 lastSet = 0;
    int lastCur = -1;
    bool haveLast = false;

    // 無傷時の仮決め。最大値と現在値が一致している対
    ULONG64 seedSet = 0;
    int seedCur = -1;
    float seedMaxV = 0.f;

    for (size_t i = 0; i < hpSets_.size(); ++i) {
        if (!setOk_[i]) continue;

        const ULONG64 a = hpSets_[i];
        const float* w = &hpWins_[i * HP_WIN_N];

        auto it = hpSnap_.find(a);
        HpSnap* sn = (it != hpSnap_.end()) ? &it->second : nullptr;

        // 1. 減少検出。前回から 80ms 以上空いた時だけ比較する
        if (sn && sn->Ok && now - sn->At >= 80) {
            for (int k = pairN; k + 4 < HP_WIN_N; ++k) {
                const float pv = sn->V[k];
                const float cv = w[k];

                if (!FinF(pv) || !FinF(cv)) continue;

                const float d = pv - cv;
                if (d <= 0.01f) continue;
                if (cv < 0.f || cv > 5000.f) continue;

                const float mv = w[k - pairN];
                if (!FinF(mv) || mv <= 0.f || mv > 5000.f) continue;
                if (cv > mv * 1.5f) continue;

                if (d > hitDrop) {
                    hitDrop = d;
                    hitSet = a;
                    hitCur = k;
                }
            }
        }

        // 2. hpCurOff_ の再検証
        if (hpCurOff_ && !haveLast) {
            const int lk = (int)(hpCurOff_ - HP_WIN_BASE) / 4;
            if (lk >= pairN && lk < HP_WIN_N) {
                const float cv = w[lk];
                const float mv = w[lk - pairN];

                if (FinF(cv) && FinF(mv) && mv > 0.f && mv <= 5000.f &&
                    cv >= 0.f && cv <= mv * 1.5f) {
                    lastSet = a;
                    lastCur = lk;
                    haveLast = true;
                }
            }
        }

        // 3. 同値ペア。最大値優先、同値なら後ろ（CurrentValue 側）を優先
        for (int k = pairN; k + 4 < HP_WIN_N; ++k) {
            const float cv = w[k];
            const float mv = w[k - pairN];

            if (!FinF(cv) || !FinF(mv)) continue;
            if (cv < 10.f || cv > 5000.f || mv < 10.f || mv > 5000.f) continue;
            if (std::fabs(cv - mv) > mv * 0.02f) continue;
            if (cv > mv * 1.5f) continue;

            if (mv < seedMaxV) continue;
            if (mv == seedMaxV && k <= seedCur) continue;

            seedMaxV = mv;
            seedSet = a;
            seedCur = k;
        }
    }

    // スナップショット更新前に出す。prev 列が前回値になる
    DumpHp(pawn, asc, hpSets_, hc);

    for (size_t i = 0; i < hpSets_.size(); ++i) {
        if (!setOk_[i]) continue;

        const ULONG64 a = hpSets_[i];
        HpSnap& s = hpSnap_[a];
        s.Pawn = pawn;
        s.At = now;
        s.Ok = true;
        memcpy(s.V, &hpWins_[i * HP_WIN_N], sizeof(s.V));
    }

    auto adopt = [&](ULONG64 set, int cur) {
        hc.Asc     = asc;
        hc.Attr    = set;
        hc.CurOff  = HP_WIN_BASE + (ULONG32)cur * 4;
        hc.MaxOff  = hc.CurOff - ATTR_PAIR;
        hc.GreyOff = hc.CurOff + ATTR_GREY_D;
        hc.At      = now;
        hc.TryAt   = now;
        hc.Ok      = true;
        hc.Bad     = 0;
        hpCurOff_  = hc.CurOff;
    };

    if (hitCur >= 0) { adopt(hitSet, hitCur); return true; }
    if (haveLast)    { adopt(lastSet, lastCur); return true; }
    if (seedCur >= 0) { adopt(seedSet, seedCur); return true; }

    // 4. 最後の手段。実測位置を先、提示位置を次に、条件付きで試す
    static const ULONG32 kCand[][2] = { { 0x0044, 0x0054 }, { 0x003C, 0x004C } };

    for (const auto& c : kCand) {
        const int mi = (int)(c[0] - HP_WIN_BASE) / 4;
        const int ci = (int)(c[1] - HP_WIN_BASE) / 4;
        if (mi < pairN || ci >= HP_WIN_N) continue;

        for (size_t i = 0; i < hpSets_.size(); ++i) {
            const ULONG64 a = hpSets_[i];
            if (!Plaus(a)) continue;

            float m = 0.f, cv = 0.f;
            if (!p_->Read(a + c[0], m) || !p_->Read(a + c[1], cv)) continue;

            if (!FinF(m) || !FinF(cv)) continue;
            if (m <= 0.f || m > 5000.f) continue;
            if (cv < 0.f || cv > m * 1.5f) continue;

            adopt(a, ci);
            return true;
        }
    }

    return false;
}

bool Esp::ReadHp(Ent& e, float& cur, float& max, float& grey)
{
    cur = max = grey = 0.f;
    if (!e.Pawn) return false;

    const ULONG64 now = GetTickCount64();

    HpCache* hc = nullptr;
    auto it = hpCache_.find(e.Pawn);
    if (it != hpCache_.end()) hc = &it->second;

    // 一瞬の読み失敗でバーを消さない。直近に読めた値を保持して返す
    auto hold = [&]() -> bool {
        if (!hc || !hc->Hold || now - hc->Hold > HOLD_MS) return false;
        cur  = hc->LastCur;
        max  = hc->LastMax;
        grey = hc->LastGrey;
        return true;
    };

    if (hc && hc->Ok && now - hc->At < 3000) {
        // 前回の読みから BAR_MS 未満なら保持を返すだけ。毎フレーム引かない
        if (now - hc->TryAt < BAR_MS && hc->Hold && now - hc->Hold <= HOLD_MS) return hold();
        hc->TryAt = now;

        // 最大値・現在値・グレーは 0x34 バイト内に収まる。1 RPM で取る
        BYTE b[ATTR_WIN]{};
        if (p_->ReadBuf(hc->Attr + hc->MaxOff, b, sizeof(b))) {
            float m = 0.f, c = 0.f, g = 0.f;
            memcpy(&m, b, 4);
            memcpy(&c, b + (hc->CurOff - hc->MaxOff), 4);
            memcpy(&g, b + (hc->GreyOff - hc->MaxOff), 4);

            if (FinF(m) && FinF(c) && m > 0.f && m <= 5000.f &&
                c >= 0.f && c <= m * 1.5f) {
                max  = m;
                cur  = c;
                grey = (FinF(g) && g >= 0.f && g <= m * 2.f) ? g : 0.f;

                // 上昇していれば回復中。初回と保持明けは比較しない。
                // 期限はキャッシュ側に置く。Ent は毎フレーム作り直されるので、
                // e 側だけだと検出した 1 フレームしか点かない
                if (hc->Hold && now - hc->Hold <= HOLD_MS && hc->LastMax > 0.f &&
                    cur > hc->LastCur + 0.5f && cur <= hc->LastMax) {
                    hc->HealAt = now;
                    e.HealAt = now;
                }

                hc->LastCur = cur;
                hc->LastMax = max;
                hc->LastGrey = grey;
                hc->Hold = now;
                hc->At = now;
                hc->Bad = 0;
                ++hpOk_;
                return true;
            }
        }

        // 一瞬の読み失敗では捨てない。3 連続で捨てる
        if (++hc->Bad < 3) { ++hpFail_; return hold(); }
        hc->Ok = false;
    }

    if (hpBudget_ <= 0) { ++hpFail_; return hold(); }
    --hpBudget_;

    HpCache n{};
    if (!ResolveHp(e.Pawn, n)) { ++hpFail_; return hold(); }

    if (hc) {
        n.LastCur = hc->LastCur;
        n.LastMax = hc->LastMax;
        n.LastGrey = hc->LastGrey;
        n.Hold = hc->Hold;
        // 回復の期限も引き継ぐ。解決直後に明滅させない
        n.HealAt = hc->HealAt;
    }

    max = 0.f;
    if (!p_->Read(n.Attr + n.MaxOff, max) ||
        !p_->Read(n.Attr + n.CurOff, cur))
    {
        ++hpFail_;
        return hold();
    }

    if (!FinF(max) || !FinF(cur) || max <= 0.f) { ++hpFail_; return hold(); }

    p_->Read(n.Attr + n.GreyOff, grey);
    if (!FinF(grey) || grey < 0.f || grey > max * 2.f) grey = 0.f;

    // 解決直後も同じく上昇を見る。保持が残っていれば前回値と比べられる
    if (n.Hold && now - n.Hold <= HOLD_MS && n.LastMax > 0.f &&
        cur > n.LastCur + 0.5f && cur <= n.LastMax) {
        n.HealAt = now;
        e.HealAt = now;
    }

    n.LastCur = cur;
    n.LastMax = max;
    n.LastGrey = grey;
    n.Hold = now;
    n.TryAt = now;
    hpCache_[e.Pawn] = n;

    ++hpOk_;
    return true;
}

void Esp::DrawHp(HDC dc, int x, int y, int w, float cur, float max, float grey)
{
    if (max <= 0.f || w <= 0) return;

    const float r = std::min(cur / max, 1.f);
    const float g = std::min((cur + grey) / max, 1.f);
    const int bh = 3;

    RECT bg{ x, y, x + w, y + bh };
    FillRect(dc, &bg, Br(RGB(18, 18, 22)));

    if (g > r) {
        RECT rg{ x + (int)(w * r), y, x + (int)(w * g), y + bh };
        FillRect(dc, &rg, Br(RGB(150, 150, 158)));
    }

    if (r > 0.f) {
        const COLORREF hc = (r > 0.6f) ? RGB(70, 215, 90)
                          : (r > 0.3f) ? RGB(235, 200, 60)
                                       : RGB(235, 65, 65);

        RECT rc{ x, y, x + (int)(w * r), y + bh };
        FillRect(dc, &rc, Br(hc));
    }

    FrameRect(dc, &bg, Br(RGB(10, 10, 12)));
}

// シールド。Pawn 直読み。SDK 値を先、+0x04 ずれを次に検証する
bool Esp::ReadShd(Ent& e, float& cur, float& max)
{
    cur = max = 0.f;
    if (!e.Pawn) return false;

    const ULONG64 now = GetTickCount64();

    ShdCache* sc = nullptr;
    auto it = shdCache_.find(e.Pawn);
    if (it != shdCache_.end()) sc = &it->second;

    // HP と同じく、一瞬の失敗でバーを消さない
    auto hold = [&]() -> bool {
        if (!sc || !sc->Hold || now - sc->Hold > HOLD_MS) return false;
        cur = sc->LastCur;
        max = sc->LastMax;
        return true;
    };

    if (sc && sc->Ok && now - sc->At < 3000) {
        if (now - sc->TryAt < BAR_MS && sc->Hold && now - sc->Hold <= HOLD_MS) return hold();
        sc->TryAt = now;

        BYTE sb[16]{};
        if (p_->ReadBuf(e.Pawn + SHD_MAX, sb, sizeof(sb))) {
            float m = 0.f, c = 0.f;
            memcpy(&m, sb + (sc->MaxOff - SHD_MAX), sizeof(m));
            memcpy(&c, sb + (sc->CurOff - SHD_MAX), sizeof(c));
            if (FinF(m) && FinF(c) && m > 0.f && m <= 5000.f &&
                c >= 0.f && c <= m * 1.5f) {
                max = m;
                cur = c;

                // 増えていればリチャージ中。期限はキャッシュ側に置く
                if (sc->Hold && now - sc->Hold <= HOLD_MS && sc->LastMax > 0.f &&
                    cur > sc->LastCur + 0.5f && cur <= sc->LastMax) {
                    sc->ShdHealAt = now;
                    e.ShdHealAt = now;
                }

                // 満タンでも RECHARGE なら回復扱い。0x2138 は
                // 位置ずれ版だと CurrShieldValue と重なるので、
                // ずれていない配置の時だけ状態として読む
                if (sc->CurOff == SHD_CUR) {
                    const BYTE ss = sb[SHD_STATE - SHD_MAX];
                    if (ss == SHD_RECHARGE) {
                        sc->ShdHealAt = now;
                        e.ShdHealAt = now;
                    }
                }

                sc->LastCur = cur;
                sc->LastMax = max;
                sc->Hold = now;
                sc->At = now;
                sc->Bad = 0;
                ++shdOk_;
                return true;
            }
        }

        if (++sc->Bad < 3) { ++shdFail_; return hold(); }
        sc->Ok = false;
    }

    if (shdBudget_ <= 0) { ++shdFail_; return hold(); }
    --shdBudget_;

    BYTE sb[16]{};
    if (!p_->ReadBuf(e.Pawn + SHD_MAX, sb, sizeof(sb))) {
        ++shdFail_;
        return hold();
    }

    // 0x212C/0x2134 が SDK 値。0x2130/0x2138 が +0x04 ずれの候補
    static const ULONG32 kCand[][2] = {
        { SHD_MAX,     SHD_CUR     },
        { SHD_MAX + 4, SHD_CUR + 4 }
    };

    for (const auto& k : kCand) {
        float m = 0.f, c = 0.f;
        memcpy(&m, sb + (k[0] - SHD_MAX), sizeof(m));
        memcpy(&c, sb + (k[1] - SHD_MAX), sizeof(c));
        if (!FinF(m) || !FinF(c)) continue;
        if (m <= 0.f || m > 5000.f) continue;
        if (c < 0.f || c > m * 1.5f) continue;

        ShdCache n{};
        n.MaxOff = k[0];
        n.CurOff = k[1];
        n.At = now;
        n.TryAt = now;
        n.Ok = true;
        n.LastCur = c;
        n.LastMax = m;
        n.Hold = now;

        if (sc) {
            n.LastCur = sc->LastCur;
            n.LastMax = sc->LastMax;
            n.Hold = sc->Hold;
            // 回復の期限も引き継ぐ
            n.ShdHealAt = sc->ShdHealAt;
        }

        shdCache_[e.Pawn] = n;

        max = m;
        cur = c;
        ++shdOk_;
        return true;
    }

    ++shdFail_;
    return hold();
}

void Esp::DrawShd(HDC dc, int x, int y, int w, float cur, float max)
{
    if (max <= 0.f || w <= 0) return;

    const float r = std::min(cur / max, 1.f);
    if (r <= 0.f) return;

    const int bh = 3;

    RECT bg{ x, y, x + w, y + bh };
    FillRect(dc, &bg, Br(RGB(18, 18, 22)));

    RECT rf{ x, y, x + (int)(w * r), y + bh };
    FillRect(dc, &rf, Br(RGB(95, 185, 255)));

    FrameRect(dc, &bg, Br(RGB(10, 10, 12)));
}

// 回復の印。個体キャッシュの期限だけを見る。
// Ent 側の値は毎フレーム 0 に戻るので、表示の基準にはしない
bool Esp::HealHp(ULONG64 pawn, ULONG64 now) const
{
    auto it = hpCache_.find(pawn);
    if (it == hpCache_.end()) return false;
    if (!it->second.HealAt) return false;
    return now - it->second.HealAt < HEAL_MS;
}

bool Esp::HealShd(ULONG64 pawn, ULONG64 now) const
{
    auto it = shdCache_.find(pawn);
    if (it == shdCache_.end()) return false;
    if (!it->second.ShdHealAt) return false;
    return now - it->second.ShdHealAt < HEAL_MS;
}

// シールドの生データ。候補位置の検証用
void Esp::DumpShd()
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastShdDump_ < DUMP_MS) return;
    lastShdDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_shield.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"shdOk=%d shdFail=%d ents=%d\n", shdOk_, shdFail_, (int)ents_.size());

    int n = 0;
    for (const Ent& e : ents_) {
        if (n >= 3) break;

        auto it = shdCache_.find(e.Pawn);
        fwprintf(f, L"=== pawn=%llX dist=%.1f locked=%X/%X ===\n",
                 e.Pawn, e.Dist,
                 it != shdCache_.end() ? it->second.MaxOff : 0,
                 it != shdCache_.end() ? it->second.CurOff : 0);

        // 0x2100..0x21A0 を 1 回で取る
        BYTE b[SHD_DUMP_WIN]{};
        if (!p_->ReadBuf(e.Pawn + SHD_DUMP_LO, b, sizeof(b))) { fwprintf(f, L"read fail\n"); ++n; continue; }

        for (ULONG32 o = 0; o < SHD_DUMP_WIN; o += 4) {
            const ULONG32 abs = SHD_DUMP_LO + o;

            float v = 0.f;
            int32_t i4 = 0;
            memcpy(&v, b + o, 4);
            memcpy(&i4, b + o, 4);

            const wchar_t mk = (abs == SHD_MAX)     ? L'#'
                             : (abs == SHD_CUR)     ? L'*'
                             : (abs == SHD_MAX + 4) ? L'M'
                             : (abs == SHD_CUR + 4) ? L'C' : 0;

            fwprintf(f, L"%04X f=%12.3f i=%11d%lc\n", abs, v, i4, mk);
        }

        ++n;
    }

    fclose(f);
}

// 骨格の失敗診断。ポインタ列は 1 回の ReadBuf でまとめて取る。
// 1 本ずつ読むと 224 回になり、さらに全候補で配列検証を回すと千を超える
void Esp::ProbeSkel(const Ent& e)
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastSkelProbe_ < 10000) return;
    lastSkelProbe_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_skel.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    const ULONG64 base = p_->Base();
    auto inMod = [&](ULONG64 v) { return v >= base && v < base + 0x6000000; };

    fwprintf(f, L"pawn=%llX pos=%.1f %.1f %.1f meshOff=%X skelOff=%X skelOk=%d skelFail=%d\n",
             e.Pawn, e.Pos.X, e.Pos.Y, e.Pos.Z, meshOff_, skelOff_, skelOk_, skelFail_);

    ULONG64 m0 = 0;
    const bool r0 = p_->Read(e.Pawn + ACHAR_CUR_MESH, m0) && Plaus(m0);
    fwprintf(f, L"mesh@4778=%llX plaus=%d\n", m0, r0 ? 1 : 0);

    static const ULONG32 COL_LO = 0x0200;
    static const ULONG32 COL_N  = (0x0900 - 0x0200) / 8;

    ULONG64 col[COL_N]{};
    const bool colOk = p_->ReadBuf(e.Pawn + COL_LO, col, sizeof(col));

    fwprintf(f, L"--- ptrs 200..900 (bulk=%d) ---\n", colOk ? 1 : 0);

    std::vector<std::pair<ULONG32, ULONG64>> objs;
    int detail = 0;

    for (ULONG32 i = 0; i < COL_N; ++i) {
        const ULONG32 o = COL_LO + i * 8;

        ULONG64 v = col[i];
        if (!colOk) {
            v = 0;
            if (!p_->Read(e.Pawn + o, v)) continue;
        }
        if (!Plaus(v)) continue;

        ULONG64 vt = 0;
        p_->Read(v, vt);

        ULONG64 sk = 0;
        p_->Read(v + SKIN_MESH, sk);

        const bool hot = inMod(vt);

        // 配列検証は 1 候補あたり 4 回の読みを伴う。モジュール内の vtable を
        // 持つものと、最初の 16 件に限る。それ以外は -1（未検査）と出す
        int a1 = -1, a2 = -1, a3 = -1, a4 = -1;
        if (hot || detail < 16) {
            ++detail;
            ULONG64 sl = 0;
            int32_t nn = 0;
            a1 = ArrayAt(v, CST, sl, nn) ? 1 : 0;
            a2 = ArrayAt(v, BST, sl, nn) ? 1 : 0;
            a3 = ArrayAt(v, CST_ALT, sl, nn) ? 1 : 0;
            a4 = ArrayAt(v, BST_ALT, sl, nn) ? 1 : 0;
        }

        fwprintf(f, L"off=%X val=%llX vt=%llX inMod=%d cst=%d bst=%d cstA=%d bstA=%d sk=%llX\n",
                 o, v, vt, hot ? 1 : 0, a1, a2, a3, a4, sk);

        if (hot && objs.size() < 8) objs.push_back({ o, v });
    }

    for (const auto& pr : objs) {
        fwprintf(f, L"--- obj @%X ---\n", pr.first);

        int hits = 0;
        for (ULONG32 q = 0; q < 0x600; q += 8) {
            float  ff[4]{};
            double dd[4]{};
            if (!p_->Read(pr.second + q, ff)) continue;
            p_->Read(pr.second + q, dd);

            const float  fl = ff[0]*ff[0] + ff[1]*ff[1] + ff[2]*ff[2] + ff[3]*ff[3];
            const double dl = dd[0]*dd[0] + dd[1]*dd[1] + dd[2]*dd[2] + dd[3]*dd[3];
            const bool fq = fl > 0.5f && fl < 1.5f;
            const bool dq = dl > 0.5 && dl < 1.5;
            if (!fq && !dq) continue;

            float  tf[3]{};
            double td[3]{};
            p_->Read(pr.second + q + 0x10, tf);
            p_->Read(pr.second + q + 0x20, td);

            fwprintf(f, L"q @%X fq=%d dq=%d fT=%.1f %.1f %.1f dT=%.1f %.1f %.1f\n",
                     q, fq ? 1 : 0, dq ? 1 : 0,
                     tf[0], tf[1], tf[2], td[0], td[1], td[2]);

            if (++hits >= 40) break;
        }
    }

    fclose(f);
}

void Esp::DumpBones(const Ent& e, const std::vector<FVector>& world,
                    const std::vector<FVector>& local, const std::vector<int>& mark)
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastBoneDump_ < DUMP_MS) return;
    lastBoneDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_bones.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"pawn=%llX dist=%.1f bones=%d skelOff=%X\n",
             e.Pawn, e.Dist, (int)world.size(), skelOff_);

    auto cit = boneCache_.find(e.Pawn);
    if (cit != boneCache_.end() && cit->second.Slot) {
        ULONG64 d = 0;
        if (p_->Read(cit->second.Slot, d) && Plaus(d)) {
            float raw[3 * 12]{};
            if (p_->ReadBuf(d, raw, sizeof(raw))) {
                for (int i = 0; i < 3; ++i) {
                    fwprintf(f, L"raw%d:", i);
                    for (int k = 0; k < 12; ++k) fwprintf(f, L" %8.3f", raw[i * 12 + k]);
                    fwprintf(f, L"\n");
                }
            }
        }
    }

    for (size_t i = 0; i < world.size(); ++i) {
        const bool m = std::find(mark.begin(), mark.end(), (int)i) != mark.end();
        fwprintf(f, L"%s%3d loc=%.2f %.2f %.2f world=%.1f %.1f %.1f\n",
                 m ? L"*" : L" ", (int)i,
                 local[i].X, local[i].Y, local[i].Z,
                 world[i].X, world[i].Y, world[i].Z);
    }

    fclose(f);
}

// 線分列をワールド座標のまま描く。成功時と保持描画で共通。
// off は保持を個体の移動に追わせるための平行移動量
void Esp::DrawSegList(HDC dc, const std::vector<FVector>& world,
                      const std::vector<Seg>& segs, int head,
                      COLORREF col, float maxSeg, const FVector& off)
{
    const int n = (int)world.size();
    if (n < 2 || segs.empty()) return;

    const float maxSeg2 = maxSeg * maxSeg;

    auto pt = [&](int i, Vec2& out) {
        FVector w = world[(size_t)i];
        w.X += off.X;
        w.Y += off.Y;
        w.Z += off.Z;
        return W2S(w, out);
    };

    // ペンは関数を抜けるまで選択したまま。Sel が必ず戻す
    Sel ps(dc, Pen(col));

    for (const Seg& s : segs) {
        if (s.A < 0 || s.B < 0 || s.A >= n || s.B >= n) continue;

        const FVector& A = world[(size_t)s.A];
        const FVector& B = world[(size_t)s.B];
        if (!Finite(A) || !Finite(B)) continue;

        const float ddx = A.X - B.X, ddy = A.Y - B.Y, ddz = A.Z - B.Z;
        if (ddx * ddx + ddy * ddy + ddz * ddz > maxSeg2) continue;

        Vec2 a, b;
        if (!pt(s.A, a) || !pt(s.B, b)) continue;

        MoveToEx(dc, (int)a.X, (int)a.Y, nullptr);
        LineTo(dc, (int)b.X, (int)b.Y);
    }

    if (head >= 0 && head < n && Finite(world[(size_t)head])) {
        Vec2 hp;
        if (pt(head, hp)) {
            Sel bs(dc, GetStockObject(NULL_BRUSH));
            const int r = 5;
            Ellipse(dc, (int)hp.X - r, (int)hp.Y - r, (int)hp.X + r, (int)hp.Y + r);
        }
    }
}

// 保持中の骨格を、個体の移動量だけずらして描く
bool Esp::DrawHeld(HDC dc, const Ent& e, COLORREF col)
{
    auto it = skelHold_.find(e.Pawn);
    if (it == skelHold_.end()) return false;

    SkelHold& h = it->second;
    if (!h.At || h.Segs.empty()) return false;

    const ULONG64 now = GetTickCount64();
    if (now - h.At > SKEL_HOLD_MS) return false;

    const FVector off{ e.Pos.X - h.Pos.X, e.Pos.Y - h.Pos.Y, e.Pos.Z - h.Pos.Z };

    DrawSegList(dc, h.World, h.Segs, h.Head, col, h.MaxSeg, off);
    ++skelHeld_;
    return true;
}

bool Esp::DrawSkel(HDC dc, const Ent& e, COLORREF col)
{
    int mode = 0;
    const ULONG64 now = GetTickCount64();

    // 更新間隔に達していなければ、保持をずらして描くだけで終わる。
    // ここが大半のフレームになるので、骨の ReadBuf は 25Hz に落ちる
    auto it = skelHold_.find(e.Pawn);
    const bool held = (it != skelHold_.end() && it->second.At &&
                       !it->second.Segs.empty() &&
                       now - it->second.At <= SKEL_HOLD_MS);

    if (held && now < it->second.NextAt) { DrawHeld(dc, e, col); return true; }

    // 1 フレームの取得は SKEL_TICK 体まで。何人いても山を作らない。
    // 呼び出しは距離昇順なので、近い個体が予算を先に取る
    if (skelTick_ <= 0) {
        if (held) { DrawHeld(dc, e, col); return true; }
        return false;
    }
    --skelTick_;

    // メッシュは可視判定と同じキャッシュ。g_Vis が OFF でも解決される
    bool hidden = false;
    const ULONG64 hint = MeshOf(e.Pawn, hidden);

    // 失敗時は保持中の骨格へ落とす。診断は保持も切れた時だけ
    auto fail = [&]() -> bool {
        ++skelFail_;
        if (DrawHeld(dc, e, col)) return true;
        ProbeSkel(e);
        return false;
    };

    if (!BoneWorld(e, hint, skWorld_, skLocal_, mode)) return fail();

    const int n = (int)skWorld_.size();
    if (n < 20) return fail();

    FVector rt{ rgt_.X, rgt_.Y, 0.f };
    const float rl = sqrtf(rt.X * rt.X + rt.Y * rt.Y);
    if (rl < 1e-3f) return fail();
    rt.X /= rl;
    rt.Y /= rl;

    skUp_.assign((size_t)n, 0.f);
    skLeft_.assign((size_t)n, 0.f);
    skHoriz_.assign((size_t)n, 1e9f);
    skOk_.clear();

    float uMin = 1e9f, uMax = -1e9f;

    for (int i = 0; i < n; ++i) {
        const FVector& w = skWorld_[(size_t)i];
        if (!Finite(w)) continue;

        const float dx = w.X - e.Pos.X;
        const float dy = w.Y - e.Pos.Y;
        const float dz = w.Z - e.Pos.Z;
        const float h = sqrtf(dx * dx + dy * dy);

        if (h > 400.f || std::fabs(dz) > 300.f) continue;

        skUp_[(size_t)i] = dz;
        skLeft_[(size_t)i] = dx * rt.X + dy * rt.Y;
        skHoriz_[(size_t)i] = h;
        skOk_.push_back(i);

        if (dz < uMin) uMin = dz;
        if (dz > uMax) uMax = dz;
    }

    if (skOk_.size() < 14) return fail();

    const float H = uMax - uMin;
    if (H < 45.f || H > 360.f) return fail();

    skSegs_.clear();
    skMark_.clear();

    int head = -1;

    auto U  = [&](int i) { return (i >= 0 && i < n) ? skUp_[(size_t)i] : 1e9f; };
    auto AL = [&](int i) { return (i >= 0 && i < n) ? std::fabs(skLeft_[(size_t)i]) : 0.f; };
    auto HD = [&](int i) { return (i >= 0 && i < n) ? skHoriz_[(size_t)i] : 1e9f; };

    bool fixed = false;

    if (n >= 60) {
        fixed =
            U(1)  > H * 0.35f && U(1)  < H * 0.80f && HD(1)  < H * 0.25f &&
            U(7)  > H * 0.80f && HD(7)  < H * 0.35f &&
            U(52) > H * 0.10f && U(52) < U(1) &&
            U(56) > H * 0.10f && U(56) < U(1) &&
            U(54) < H * 0.12f && AL(54) > H * 0.02f &&
            U(58) < H * 0.12f && AL(58) > H * 0.02f &&
            U(12) > H * 0.45f && AL(12) > H * 0.12f &&
            U(32) > H * 0.45f && AL(32) > H * 0.12f;
    }

    if (fixed) {
        const FVector P = skWorld_[1];
        const float ground = e.Pos.Z + uMin;

        auto eqLeg = [&](int a, int b, float pull) {
            const float la = (skWorld_[a].X - P.X) * rt.X + (skWorld_[a].Y - P.Y) * rt.Y;
            const float lb = (skWorld_[b].X - P.X) * rt.X + (skWorld_[b].Y - P.Y) * rt.Y;

            const float m = (std::fabs(la) + std::fabs(lb)) * 0.5f * pull;
            const float sa = (la >= 0.f) ? 1.f : -1.f;
            const float sb = (lb >= 0.f) ? 1.f : -1.f;

            auto mv = [&](int i, float cur, float sg) {
                const float d = sg * m - cur * pull;
                skWorld_[(size_t)i].X += rt.X * d;
                skWorld_[(size_t)i].Y += rt.Y * d;
            };

            mv(a, la, sa);
            mv(b, lb, sb);
        };

        auto setZ = [&](int a, int b, float down) {
            skWorld_[(size_t)a].Z = P.Z - H * down;
            skWorld_[(size_t)b].Z = P.Z - H * down;
        };

        eqLeg(52, 56, 0.78f); setZ(52, 56, 0.25f);
        eqLeg(53, 57, 0.42f); setZ(53, 57, 0.46f);
        eqLeg(54, 58, 0.46f); setZ(54, 58, 0.52f);

        const float low = std::min(skWorld_[54].Z, skWorld_[58].Z);
        if (low < ground) {
            const float d = ground - low;
            for (int i : { 52, 53, 54, 56, 57, 58 }) skWorld_[(size_t)i].Z += d;
        }

        static const int kChain[][2] = {
            {1,3},{3,4},{4,5},{5,6},{6,7},
            {5,8},{8,9},{9,10},{10,12},
            {5,28},{28,29},{29,30},{30,32},
            {1,51},{51,52},{52,53},{53,54},
            {1,55},{55,56},{56,57},{57,58}
        };

        for (const auto& c : kChain) skSegs_.push_back({ c[0], c[1] });

        head = 7;
        skMark_.assign({ 7, 1, 5 });
    }
    else {
        const float axisTol = H * 0.25f;
        const float minU = uMin + H * 0.02f;

        float headU = -1e9f;
        for (int i : skOk_) {
            if (skHoriz_[(size_t)i] > axisTol * 1.2f) continue;
            if (skUp_[(size_t)i] > headU) { headU = skUp_[(size_t)i]; head = i; }
        }
        if (head < 0) return fail();

        const float pelU = uMin + H * 0.55f;
        int pelvis = -1;
        float pd = 1e9f;

        for (int i : skOk_) {
            if (i == head) continue;
            if (skHoriz_[(size_t)i] > axisTol) continue;
            if (skUp_[(size_t)i] > headU - H * 0.20f) continue;
            if (skUp_[(size_t)i] < minU) continue;

            const float d = std::fabs(skUp_[(size_t)i] - pelU);
            if (d < pd) { pd = d; pelvis = i; }
        }
        if (pelvis < 0) return fail();

        const float pelZ = skUp_[(size_t)pelvis];

        const float ax = skWorld_[(size_t)head].X - skWorld_[(size_t)pelvis].X;
        const float ay = skWorld_[(size_t)head].Y - skWorld_[(size_t)pelvis].Y;
        const float az = skWorld_[(size_t)head].Z - skWorld_[(size_t)pelvis].Z;
        const float alen2 = ax * ax + ay * ay + az * az;

        std::vector<std::pair<float, int>> spine;

        if (alen2 > 1.f) {
            const float tol = H * 0.14f;

            for (int i : skOk_) {
                if (i == head || i == pelvis) continue;

                const float vx = skWorld_[(size_t)i].X - skWorld_[(size_t)pelvis].X;
                const float vy = skWorld_[(size_t)i].Y - skWorld_[(size_t)pelvis].Y;
                const float vz = skWorld_[(size_t)i].Z - skWorld_[(size_t)pelvis].Z;

                const float t = (vx * ax + vy * ay + vz * az) / alen2;
                if (t < 0.08f || t > 0.92f) continue;

                const float px = vx - ax * t;
                const float py = vy - ay * t;
                const float pz = vz - az * t;
                if (sqrtf(px * px + py * py + pz * pz) > tol) continue;

                spine.push_back({ t, i });
            }
        }

        std::sort(spine.begin(), spine.end());

        int top = pelvis;
        for (const auto& s : spine) { skSegs_.push_back({ top, s.second }); top = s.second; }
        skSegs_.push_back({ top, head });

        for (int s = 0; s < 2; ++s) {
            const float sg = (s == 0) ? -1.f : 1.f;

            int hand = -1, elbow = -1;
            float hb = 0.f, eb = 0.f;

            for (int i : skOk_) {
                if (skUp_[(size_t)i] < pelZ + H * 0.12f) continue;

                const float l = skLeft_[(size_t)i] * sg;
                if (l <= 0.f) continue;

                if (l > hb) { eb = hb; elbow = hand; hb = l; hand = i; }
                else if (l > eb) { eb = l; elbow = i; }
            }

            if (hand < 0) continue;

            if (elbow >= 0 && elbow != hand) {
                skSegs_.push_back({ top, elbow });
                skSegs_.push_back({ elbow, hand });
            }
            else skSegs_.push_back({ top, hand });
        }

        for (int s = 0; s < 2; ++s) {
            const float sg = (s == 0) ? -1.f : 1.f;

            int foot = -1, knee = -1;
            float fb = 1e9f, kb = 1e9f;

            for (int i : skOk_) {
                if (skUp_[(size_t)i] > pelZ - 2.f) continue;
                if (skLeft_[(size_t)i] * sg < H * 0.02f) continue;

                if (skUp_[(size_t)i] < fb) { kb = fb; knee = foot; fb = skUp_[(size_t)i]; foot = i; }
                else if (skUp_[(size_t)i] < kb) { kb = skUp_[(size_t)i]; knee = i; }
            }

            if (foot < 0) continue;

            if (knee >= 0 && knee != foot) {
                skSegs_.push_back({ pelvis, knee });
                skSegs_.push_back({ knee, foot });
            }
            else skSegs_.push_back({ pelvis, foot });
        }

        if (skSegs_.empty()) return fail();

        skMark_.assign({ head, pelvis, top });
    }

    // ここまで来たら形は確定。描いて保持に写す
    const float maxSeg = H * 0.95f;
    const FVector zero{};
    DrawSegList(dc, skWorld_, skSegs_, head, col, maxSeg, zero);

    SkelHold& hd = skelHold_[e.Pawn];
    hd.World  = skWorld_;
    hd.Segs   = skSegs_;
    hd.Head   = head;
    hd.MaxSeg = maxSeg;
    hd.At     = now;
    hd.Pos    = e.Pos;
    hd.NextAt = now + SKEL_MS;

    ++skelOk_;

    DumpBones(e, skWorld_, skLocal_, skMark_);
    return true;
}

// 死亡・ダウン・救助・回復の判定。
//
// LifeState は Normal / Dead / Dissolved の 3 値なので、1 と 2 は即死で確定。
// ダウン（bIsDeathVerge）は生存なので、HP 0 でも死亡にしない。ここを
// 上書きしないと、倒れている敵を HP 0 の信号が殺してしまう。
//
// 治療は 3 条件を同時に満たす時だけ拾う。状態が列挙の範囲内、回復量が
// 妥当域、そして HP が満タンでないこと。1 つだけだと別フィールドを踏んだ
// 個体で真のまま固まる
//
// 状態は 125Hz では動かないので、読んだ結果を DEAD_READ_MS 使い回す。
// 位置の凍結判定だけは dc.Last を毎フレーム更新して粗くならないようにする
void Esp::MarkDead(Ent& e)
{
    e.Chs  = 255;
    e.Life = 255;
    e.Bs   = 255;
    e.Res  = 0;
    e.Box  = 0;
    e.Dead = false;
    e.Down = false;
    e.Rescue = RESC_NONE;
    e.Treat = false;
    e.TreatRate = 0.f;
    e.Tst = 0;

    // 色だけ欲しい時もあるので、死亡フィルタが切でも状態は読む
    if (!g_Dead && !g_State) return;

    const ULONG64 now = GetTickCount64();
    DeadCache& dc = deadCache_[e.Pawn];

    // 前回の読みから間が無いなら写しを返す。位置の凍結だけは更新する
    if (dc.ReadAt && now - dc.ReadAt < DEAD_READ_MS) {
        if (dc.Have) {
            const float dx = e.Pos.X - dc.Last.X;
            const float dy = e.Pos.Y - dc.Last.Y;
            const float dz = e.Pos.Z - dc.Last.Z;
            if (dx * dx + dy * dy + dz * dz > DEAD_MOVE_CM * DEAD_MOVE_CM) dc.MoveAt = now;
        }
        else { dc.Have = true; dc.MoveAt = now; }
        dc.Last = e.Pos;

        e.Down = dc.Down;
        e.Rescue = dc.Rescue;
        e.Treat = dc.Treat;
        e.TreatRate = dc.TreatRate;
        e.Tst = dc.Tst;
        e.Chs = dc.Chs;
        e.Life = dc.Life;
        e.Bs = dc.Bs;
        e.Res = dc.Res;
        e.Box = dc.Box;
        e.Dead = dc.Dead && g_Dead;
        return;
    }
    dc.ReadAt = now;

    BYTE st[CH_STATE_WIN]{};
    const bool stOk = p_->ReadBuf(e.Pawn + CH_STATE, st, sizeof(st));

    BYTE psb[PS_DEAD_WIN]{};
    const bool psOk = p_->ReadBuf(e.PS + PS_BATTLE, psb, sizeof(psb));

    uint8_t life = 255, rescue = 0;

    if (stOk) {
        life = st[CH_LIFE];
        if (life > 2) life = 255;

        const uint8_t down = st[CH_DOWN];
        if (down <= 1) e.Down = (down != 0);

        rescue = st[CH_RESCUE];
        if (rescue <= 3) e.Rescue = rescue;

        // 治療中。3 条件が同時に揃った時だけ拾う。
        // HP が満タンなら治療の意味が無いので、そこで化けも落ちる
        const uint8_t tst = st[CH_TREAT_ST];
        e.Tst = tst;

        float trate = 0.f;
        memcpy(&trate, st + CH_TREAT_RATE, 4);

        bool full = false;
        auto hcIt = hpCache_.find(e.Pawn);
        if (hcIt != hpCache_.end() && hcIt->second.Ok && hcIt->second.LastMax > 0.f)
            full = (hcIt->second.LastCur >= hcIt->second.LastMax - 0.5f);

        if (!full && tst >= TST_MIN && tst <= TST_MAX &&
            FinF(trate) && trate > TRATE_MIN && trate <= TRATE_MAX) {
            e.Treat = true;
            e.TreatRate = trate;
        }
    }

    e.Life = life;

    uint8_t chs = 255, bs = 255, res = 0;
    ULONG64 box = 0;

    if (psOk) {
        memcpy(&bs,  psb, 1);
        memcpy(&box, psb + (PS_DEATH_BOX - PS_BATTLE), 8);
        memcpy(&res, psb + (PS_RESURRECT - PS_BATTLE), 1);
        memcpy(&chs, psb + (PS_HEALTH_ST - PS_BATTLE), 1);
    }

    e.Chs = chs;
    e.Bs  = bs;
    e.Res = res;
    e.Box = box;

    // 位置の凍結。生存中は必ずどこか動くので、止まり続けは死体の傍証になる
    if (dc.Have) {
        const float dx = e.Pos.X - dc.Last.X;
        const float dy = e.Pos.Y - dc.Last.Y;
        const float dz = e.Pos.Z - dc.Last.Z;
        if (dx * dx + dy * dy + dz * dz > DEAD_MOVE_CM * DEAD_MOVE_CM) dc.MoveAt = now;
    }
    else { dc.Have = true; dc.MoveAt = now; }
    dc.Last = e.Pos;

    // 死亡が確定している個体は、以後の信号を積まない
    if (life == LIFE_DEAD || life == LIFE_DISSOLVED) {
        dc.Hit = 100;
        dc.First = now;
        dc.Dead = true;
        e.Dead = true;
    }
    // ダウン。HP 0 でも倒れているだけなので殺さない。
    // 出血死は LifeState が Dead に変わるので、そこで上に落ちる
    else if (e.Down) {
        dc.Hit = 0;
        dc.First = 0;
        dc.Dead = false;
    }
    else {
        // 非表示。BR の死体はここで落ちる。メッシュは 1 秒キャッシュ
        bool hidden = false;
        MeshOf(e.Pawn, hidden);

        // HP 0。属性がまだ生きている個体だけ見る。バーも 0 で固定する
        bool hpZero = false;
        auto hit = hpCache_.find(e.Pawn);
        if (hit != hpCache_.end() && hit->second.Ok) {
            hpZero = hit->second.LastMax > 0.f && hit->second.LastCur <= 0.5f;
            if (hpZero) hit->second.Hold = now;
        }
        else if (hit == hpCache_.end()) {
            float hpCur = 0.f, hpMax = 0.f, hpGrey = 0.f;
            ReadHp(e, hpCur, hpMax, hpGrey);
            auto hit2 = hpCache_.find(e.Pawn);
            if (hit2 != hpCache_.end() && hit2->second.Ok) {
                hpZero = hit2->second.LastMax > 0.f &&
                         hit2->second.LastCur <= 0.5f;
                if (hpZero) hit2->second.Hold = now;
            }
        }

        int score = 0;

        if (chs == 2)   score += 2;
        if (Plaus(box)) score += 2;
        if (hidden)     score += 2;
        if (hpZero)     score += 2;
        if (bs == 16 || bs == 32) score += 1;
        if (res == 1)   score += 1;
        if (now - dc.MoveAt > DEAD_FREEZE_MS) score += 1;

        if (score < 2) {
            dc.Hit = 0;
            dc.First = 0;
            dc.Dead = false;
        }
        else {
            if (!dc.Hit) dc.First = now;
            if (dc.Hit < 100) ++dc.Hit;

            if (dc.Dead || now - dc.First >= DEAD_CONFIRM_MS) dc.Dead = true;

            e.Dead = dc.Dead;
        }
    }

    // 次回の間引きで返す写しを残す
    dc.Down = e.Down;
    dc.Rescue = e.Rescue;
    dc.Treat = e.Treat;
    dc.TreatRate = e.TreatRate;
    dc.Tst = e.Tst;
    dc.Chs = e.Chs;
    dc.Life = e.Life;
    dc.Bs = e.Bs;
    dc.Res = e.Res;
    dc.Box = e.Box;
}

void Esp::DumpDead()
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastDeadDump_ < DUMP_MS) return;
    lastDeadDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_dead.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    fwprintf(f, L"filter=%d shown=%d dead=%d down=%d heal=%d hpOk=%d hpFail=%d hpCur=%X shdOk=%d shdFail=%d\n",
             g_Dead ? 1 : 0, (int)ents_.size(), deadCount_, downCount_, healCount_,
             hpOk_, hpFail_, hpCurOff_, shdOk_, shdFail_);

    // out は 1 体 1 バイト。全部やると人数分の読みになるので先頭 12 体まで
    int shown = 0;
    for (const Ent& e : ents_) {
        if (shown >= 12) break;
        ++shown;

        uint8_t outType = 255;
        BYTE b[4]{};
        if (p_->ReadBuf(e.PS + PS_OUT_TYPE - 1, b, sizeof(b))) outType = b[1];

        fwprintf(f, L"ps=%llX self=%d ally=%d dead=%d down=%d resc=%u treat=%d tst=%u rate=%.1f chs=%u life=%u bs=%u res=%u out=%u box=%llX\n",
                 e.PS, e.Pawn == c_->Pawn ? 1 : 0, e.Ally ? 1 : 0, e.Dead ? 1 : 0,
                 e.Down ? 1 : 0, e.Rescue, e.Treat ? 1 : 0, e.Tst, e.TreatRate,
                 e.Chs, e.Life, e.Bs, e.Res, outType, e.Box);
    }

    if ((int)ents_.size() > shown) fwprintf(f, L"(%d more)\n", (int)ents_.size() - shown);

    fclose(f);
}

bool Esp::ReadAllyFlags(int& allies)
{
    allies = 0;
    int read = 0;

    for (const Ent& e : ents_) {
        if (e.Pawn == c_->Pawn) continue;

        uint8_t b = 0;
        if (!p_->Read(e.PS + PS_SAME_TEAM, b)) continue;
        if (b > 1) continue;

        ++read;

        int& s = allyScore_[e.PS];
        s += b ? 3 : -1;
        if (s > 9) s = 9;
        if (s < -9) s = -9;

        if (s >= 3) { allyMap_[e.PS] = true; ++allies; }
    }

    return read >= 2;
}

bool Esp::MatchSocialTeam(ULONG64 localPS, int& allies)
{
    allies = 0;

    std::wstring mine;
    if (!ReadFStr(localPS, PS_SOCIAL_TEAM, mine) || mine.size() < 2) return false;

    for (const Ent& e : ents_) {
        if (e.Pawn == c_->Pawn) continue;

        std::wstring t;
        if (!ReadFStr(e.PS, PS_SOCIAL_TEAM, t)) continue;

        if (!t.empty() && t == mine) { allyMap_[e.PS] = true; ++allies; }
    }

    return allies >= 1;
}

bool Esp::BuildTeams(ULONG64 localPS, uint8_t& myTeam, int& allies)
{
    teamMap_.clear();
    myTeam = 255;
    allies = 0;

    if (!localPS) return false;

    ULONG64 tArr = 0;
    int32_t tNum = 0;
    if (!p_->Read(c_->GameState + GS_TEAMS, tArr) || !tArr) return false;
    if (!p_->Read(c_->GameState + GS_TEAMS_NUM, tNum) || tNum < 1) return false;
    if (tNum > 40) tNum = 40;

    std::vector<ULONG64> teams((size_t)tNum);
    if (!p_->ReadBuf(tArr, teams.data(), (size_t)tNum * sizeof(ULONG64))) return false;

    for (ULONG64 t : teams) {
        if (!t) continue;

        uint8_t tid = 255;
        if (!p_->Read(t + TI_TEAM_ID, tid) || tid == 255 || tid > 20) continue;

        ULONG64 mArr = 0;
        int32_t mNum = 0;
        if (!p_->Read(t + TI_TEAM_MEMBERS, mArr) || !mArr) continue;
        if (!p_->Read(t + TI_MEMBERS_NUM, mNum) || mNum < 1) continue;
        if (mNum > 16) mNum = 16;

        std::vector<ULONG64> mem((size_t)mNum);
        if (!p_->ReadBuf(mArr, mem.data(), (size_t)mNum * sizeof(ULONG64))) continue;

        for (ULONG64 ps : mem) {
            if (!ps) continue;
            teamMap_[ps] = tid;
            if (ps == localPS) myTeam = tid;
        }
    }

    if (myTeam == 255) return false;

    for (const Ent& e : ents_) {
        auto it = teamMap_.find(e.PS);
        if (it != teamMap_.end() && it->second == myTeam) { allyMap_[e.PS] = true; ++allies; }
    }

    return allies >= 1;
}

ULONG64 Esp::LocalPS()
{
    for (const Ent& e : ents_) if (e.Pawn == c_->Pawn) return e.PS;
    return 0;
}

void Esp::ApplyAlly()
{
    allyCount_ = 0;
    for (Ent& e : ents_) {
        e.Ally = (allyMap_.find(e.PS) != allyMap_.end());
        if (e.Ally) ++allyCount_;
    }
}

bool Esp::Probe(ULONG32 off, ProbeRes& r)
{
    const ULONG64 lps = LocalPS();
    if (!lps) return false;

    uint8_t lv = 255;
    if (!p_->Read(lps + off, lv)) return false;
    if (lv == 255 || lv > 20) return false;

    uint8_t seen[32]{};
    uint8_t posSeen[16]{};
    int distinct = 0, ally = 0, clash = 0;

    for (const Ent& e : ents_) {
        uint8_t v = 255;
        if (!p_->Read(e.PS + off, v)) return false;
        if (v == 255) continue;
        if (v > 20) return false;

        if (!seen[v]) { seen[v] = 1; if (++distinct > 16) return false; }
        if (v != lv) continue;

        ++ally;

        uint8_t pt = 0;
        if (p_->Read(e.PS + POS_IN_TEAM, pt) && pt <= 8) {
            if (posSeen[pt]) ++clash;
            posSeen[pt] = 1;
        }
    }

    if (distinct < 2) return false;
    if (ally < 2 || ally > 5) return false;

    r.Local    = lv;
    r.Ally     = ally;
    r.Distinct = distinct;
    r.Clash    = clash;
    r.Score    = 20 + ally * 2 - clash * 5;
    r.Ok       = true;
    return true;
}

// 走査窓を人数分の ReadBuf で先に取り、以降はメモリ内で判定する。
// 1 オフセットごとに全員分 RPM すると 2000 × 人数かかる
bool Esp::ReadTeamWin(ULONG64 localPS)
{
    teamCols_.clear();
    localCol_ = nullptr;
    teamBuf_.assign(ents_.size() * TEAM_SCAN_LEN, 0);

    for (size_t i = 0; i < ents_.size(); ++i) {
        BYTE* d = teamBuf_.data() + i * TEAM_SCAN_LEN;
        if (!p_->ReadBuf(ents_[i].PS + TEAM_SCAN_LO, d, TEAM_SCAN_LEN)) continue;

        teamCols_.push_back(d);
        if (ents_[i].PS == localPS) localCol_ = d;
    }

    return teamCols_.size() >= 2 && localCol_ != nullptr;
}

bool Esp::ProbeMem(ULONG32 off, ProbeRes& r)
{
    if (!localCol_) return false;

    const uint8_t lv = localCol_[off];
    if (lv == 255 || lv > 20) return false;

    uint8_t seen[32]{};
    uint8_t posSeen[16]{};
    int distinct = 0, ally = 0, clash = 0;

    for (const BYTE* c : teamCols_) {
        const uint8_t v = c[off];
        if (v == 255) continue;
        if (v > 20) return false;

        if (!seen[v]) { seen[v] = 1; if (++distinct > 16) return false; }
        if (v != lv) continue;

        ++ally;

        const uint8_t pt = c[POS_IN_TEAM - TEAM_SCAN_LO];
        if (pt <= 8) {
            if (posSeen[pt]) ++clash;
            posSeen[pt] = 1;
        }
    }

    if (distinct < 2) return false;
    if (ally < 2 || ally > 5) return false;

    r.Local    = lv;
    r.Ally     = ally;
    r.Distinct = distinct;
    r.Clash    = clash;
    r.Score    = 20 + ally * 2 - clash * 5;
    r.Ok       = true;
    return true;
}

bool Esp::ScanRange(ULONG32& outOff, ProbeRes& outRes)
{
    int best = -1000;
    ULONG32 bo = 0;
    ProbeRes br;

    for (ULONG32 o = 0; o < TEAM_SCAN_LEN; ++o) {
        ProbeRes r;
        if (!ProbeMem(o, r)) continue;

        const ULONG32 off = TEAM_SCAN_LO + o;
        if (off >= HI_LO && off <= HI_HI)        r.Score += 30;
        else if (off >= MID_LO && off <= MID_HI) r.Score += 8;

        if (r.Score > best) { best = r.Score; bo = off; br = r; }
    }

    if (!bo) return false;
    outOff = bo;
    outRes = br;
    return true;
}

static void WriteW(FILE* f, const wchar_t* fmt, ...)
{
    wchar_t b[512]{};
    va_list ap;
    va_start(ap, fmt);
    vswprintf_s(b, fmt, ap);
    va_end(ap);
    fwprintf(f, L"%s\n", b);
}

void Esp::DumpCands(ULONG32 bestOff, const ProbeRes& best)
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastDump_ < 2000) return;
    lastDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_team.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    const ULONG64 lps = LocalPS();
    WriteW(f, L"localPS=%llX ents=%d best=%X score=%d", lps, (int)ents_.size(),
           bestOff, best.Score);

    struct Row { ULONG32 Off; ProbeRes R; };
    std::vector<Row> rows;

    for (ULONG32 o = 0; o < TEAM_SCAN_LEN; ++o) {
        ProbeRes r;
        if (!ProbeMem(o, r)) continue;

        const ULONG32 off = TEAM_SCAN_LO + o;
        if (off >= HI_LO && off <= HI_HI)        r.Score += 30;
        else if (off >= MID_LO && off <= MID_HI) r.Score += 8;

        rows.push_back({ off, r });
    }

    std::sort(rows.begin(), rows.end(),
              [](const Row& a, const Row& b) { return a.R.Score > b.R.Score; });

    const size_t n = std::min<size_t>(rows.size(), 12);

    for (size_t i = 0; i < n; ++i) {
        const Row& w = rows[i];

        wchar_t vals[512]{};
        int pos = 0;
        pos += swprintf_s(vals + pos, 512 - (size_t)pos, L"L=%u", w.R.Local);

        for (const BYTE* c : teamCols_) {
            if (pos < 480)
                pos += swprintf_s(vals + pos, 512 - (size_t)pos, L" %u",
                                  c[w.Off - TEAM_SCAN_LO]);
        }

        WriteW(f, L"%X score=%d ally=%d dist=%d clash=%d  %s",
               w.Off, w.R.Score, w.R.Ally, w.R.Distinct, w.R.Clash, vals);
    }

    fclose(f);
}

void Esp::DumpTeams(ULONG64 localPS)
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastTeamDump_ < 2000) return;
    lastTeamDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_teams.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    ULONG64 tArr = 0;
    int32_t tNum = -1;
    p_->Read(c_->GameState + GS_TEAMS, tArr);
    p_->Read(c_->GameState + GS_TEAMS_NUM, tNum);

    WriteW(f, L"GS=%llX tArr=%llX tNum=%d localPS=%llX ents=%d",
           c_->GameState, tArr, tNum, localPS, (int)ents_.size());

    if (tArr && tNum > 0 && tNum <= 40) {
        std::vector<ULONG64> teams((size_t)tNum);
        if (p_->ReadBuf(tArr, teams.data(), (size_t)tNum * sizeof(ULONG64))) {
            for (int32_t i = 0; i < tNum; ++i) {
                const ULONG64 t = teams[(size_t)i];
                uint8_t tid = 255;
                ULONG64 mArr = 0;
                int32_t mNum = -1;

                if (t) {
                    p_->Read(t + TI_TEAM_ID, tid);
                    p_->Read(t + TI_TEAM_MEMBERS, mArr);
                    p_->Read(t + TI_MEMBERS_NUM, mNum);
                }

                wchar_t hits[512]{};
                int pos = 0;

                if (mArr && mNum > 0 && mNum <= 16) {
                    std::vector<ULONG64> mem((size_t)mNum);
                    if (p_->ReadBuf(mArr, mem.data(), (size_t)mNum * sizeof(ULONG64))) {
                        for (const Ent& e : ents_) {
                            bool in = false;
                            for (ULONG64 m : mem) if (m == e.PS) { in = true; break; }
                            if (pos < 460)
                                pos += swprintf_s(hits + pos, 512 - (size_t)pos,
                                                  L" %llX:%d", e.PS & 0xFFFFFF, in ? 1 : 0);
                        }
                    }
                }

                WriteW(f, L"team[%d] ptr=%llX tid=%u mArr=%llX mNum=%d  %s",
                       i, t, tid, mArr, mNum, hits);
            }
        }
    }

    WriteW(f, L"--- ents ---");
    for (const Ent& e : ents_) {
        std::wstring soc;
        ReadFStr(e.PS, PS_SOCIAL_TEAM, soc);
        uint8_t b = 0;
        p_->Read(e.PS + PS_SAME_TEAM, b);
        WriteW(f, L"ps=%llX self=%d b838=%u soc=%s",
               e.PS, e.Pawn == c_->Pawn ? 1 : 0, b, soc.c_str());
    }

    fclose(f);
}

void Esp::UpdateTeam(ULONG64 localPS)
{
    haveTeam_ = false;
    allyCount_ = 0;

    if (!g_TeamCol) {
        teamMode_ = 0;
        teamOff_ = 0;
        if (!allyMap_.empty()) allyMap_.clear();
        for (Ent& e : ents_) e.Ally = false;
        return;
    }

    // ents_ は毎フレーム作り直される。保持している判定を先に反映しておく
    ApplyAlly();

    if (!localPS || ents_.size() < 2) return;

    // チーム構成は毎フレーム変わらない。250ms 間隔に落とす
    const ULONG64 now = GetTickCount64();
    if (now - lastTeamUpd_ < 250) return;
    lastTeamUpd_ = now;

    allyMap_.clear();

    int allies = 0;

    uint8_t myTeam = 255;
    if (BuildTeams(localPS, myTeam, allies)) {
        teamMode_ = 1;
        localTeam_ = myTeam;
        haveTeam_ = true;
        ApplyAlly();
        DumpTeams(localPS);
        return;
    }

    if (MatchSocialTeam(localPS, allies)) {
        teamMode_ = 3;
        haveTeam_ = true;
        ApplyAlly();
        DumpTeams(localPS);
        return;
    }

    if (ReadAllyFlags(allies) && allies >= 1) {
        teamMode_ = 2;
        haveTeam_ = true;
        ApplyAlly();
        DumpTeams(localPS);
        return;
    }

    ApplyAlly();
    DumpTeams(localPS);

    teamMode_ = 0;

    if (teamOff_) {
        ProbeRes r;
        if (Probe(teamOff_, r)) {
            localTeam_ = r.Local;
            haveTeam_ = true;

            for (const Ent& e : ents_) {
                uint8_t v = 255;
                if (p_->Read(e.PS + teamOff_, v) && v == r.Local) allyMap_[e.PS] = true;
            }
            ApplyAlly();

            lastScan_ = now;
            return;
        }

        teamOff_ = 0;
        candOff_ = 0;
    }

    if (now - lastScan_ < 800) return;
    lastScan_ = now;

    if (!ReadTeamWin(localPS)) { candOff_ = 0; candAt_ = 0; return; }

    ULONG32 off = 0;
    ProbeRes br;

    if (!ScanRange(off, br)) {
        candOff_ = 0;
        candAt_ = 0;
        return;
    }

    DumpCands(off, br);

    if (off != candOff_) { candOff_ = off; candAt_ = now; return; }
    if (now - candAt_ >= 2000) teamOff_ = off;
}

// POV 窓の生値と、投影に実際に使った値を出す。スコープ時の実測用。
// private と公開 CameraCache の FOV、軸制約も並べる
void Esp::DumpAds()
{
    if (diagDir_.empty()) return;

    const ULONG64 now = GetTickCount64();
    if (now - lastAdsDump_ < DUMP_MS) return;
    lastAdsDump_ = now;

    wchar_t p[MAX_PATH]{};
    swprintf_s(p, L"%s\\vnesp_ads.txt", diagDir_.c_str());

    FILE* f = nullptr;
    if (_wfopen_s(&f, p, L"w") != 0 || !f) return;

    float fPriv = 0.f, fPub = 0.f, fDef = 0.f;
    p_->Read(c_->PCM + c_->OffPOV + c_->OffFovRel, fPriv);
    p_->Read(c_->PCM + apcm::CameraCacheFov, fPub);
    p_->Read(c_->PCM + apcm::DefaultFOV, fDef);

    BYTE ax = 255;
    if (c_->LP && c_->OffAxis) p_->Read(c_->LP + c_->OffAxis, ax);

    fwprintf(f, L"pcm=%llX pov=%llX fovRel=%llX lp=%llX axisOff=%llX axisByte=%u auto=%u vert=%u\n",
             c_->PCM, c_->OffPOV, c_->OffFovRel, c_->LP, c_->OffAxis, ax,
             (unsigned)axisAuto_, g_FovVert ? 1u : 0u);

    // priv と pub が並んでいれば、どちらが ADS で動くかが 1 目で分かる。
    // 両方動いて同値なら PCM の POV は本物。priv だけ動かなければ別カメラを疑う
    fwprintf(f, L"fovPriv=%.3f fovPub=%.3f defaultFov=%.3f agree=%d src=%d used=%.3f scale=%.2f\n",
             fPriv, fPub, fDef, fovAgree_ ? 1 : 0, fovSrc_, camFov_, pxScale_);

    // ADS で前へ跳ぶ量を測るため、カメラ位置は生値で出す
    FVector raw{};
    FRotator rawRot{};
    p_->Read(c_->PCM + c_->OffPOV + pov::Location, raw);
    p_->Read(c_->PCM + c_->OffPOV + pov::Rotation, rawRot);

    fwprintf(f, L"rawLoc=%.2f %.2f %.2f rawRot=%.2f %.2f %.2f\n",
             raw.X, raw.Y, raw.Z, rawRot.Pitch, rawRot.Yaw, rawRot.Roll);
    fwprintf(f, L"usedLoc=%.2f %.2f %.2f\n", camLoc_.X, camLoc_.Y, camLoc_.Z);

    BYTE b[pov::Win]{};
    if (p_->ReadBuf(c_->PCM + c_->OffPOV, b, sizeof(b))) {
        for (ULONG32 o = 0; o < pov::Win; o += 4) {
            float v = 0.f;
            memcpy(&v, b + o, 4);

            const wchar_t mk = (o == pov::AspectRatio)    ? L'A'
                             : (o == pov::Pad38)          ? L'P'
                             : (o == c_->OffFovRel)       ? L'*'
                             : (o == pov::DesiredFOV)     ? L'D'
                             : (o == pov::FirstPersonFOV) ? L'F'
                             : (o == pov::Rotation)       ? L'R' : 0;

            fwprintf(f, L"%03X %12.4f%lc\n", o, v, mk);
        }
    }
    else fwprintf(f, L"pov read fail\n");

    fclose(f);
}

void Esp::Tick(int w, int h)
{
    ++ticks_;
    frameValid_ = false;
    resolveBudget_ = 2;
    hpBudget_ = 2;
    shdBudget_ = 2;
    skelTick_ = SKEL_TICK;

    if (!p_ || !p_->Valid()) return;
    if (!p_->Readable()) return;
    if (!c_->OffRootComp || !c_->OffRelLoc) return;

    if (w > 0 && h > 0) { sw_ = (float)w; sh_ = (float)h; }
    if (sw_ < 1.f || sh_ < 1.f) return;

    const ULONG64 now = GetTickCount64();

    if (!Camera(camLoc_, camRot_, camFov_)) {
        ++camFail_;

        if (!camBadAt_) camBadAt_ = now;
        else if (now - camBadAt_ > 400) {
            camBadAt_ = 0;
            camOk_ = false;
            c_->PC = 0;
            c_->PCM = 0;
            c_->OffPcm = 0;
            c_->OffPOV = 0;
            c_->OffAxis = 0;
            c_->Pawn = 0;
            reload_ = true;
        }
        return;
    }
    camBadAt_ = 0;

    const float d2r = 3.14159265f / 180.f;
    const float p = camRot_.Pitch * d2r;
    const float y = camRot_.Yaw * d2r;
    const float r = camRot_.Roll * d2r;

    const float sp = sinf(p), cp = cosf(p);
    const float sy = sinf(y), cy = cosf(y);
    const float sr = sinf(r), cr = cosf(r);

    fwd_ = { cp * cy, cp * sy, sp };
    rgt_ = { sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp };
    up_  = { -(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp };

    // FOV は基準軸の側の画角。軸を取り違えると画面端ほど大きくずれる
    const float half = tanf(camFov_ * d2r * 0.5f);
    pxScale_ = ((FovAxis() == 0) ? sh_ * 0.5f : sw_ * 0.5f) / half;

    if (g_Diag) DumpAds();

    ULONG64 arr = 0;
    int32_t num = 0;

    bool okArr = p_->Read(c_->GameState + c_->OffPlayerArray, arr) &&
                 p_->Read(c_->GameState + c_->OffPlayerArray + 8, num) &&
                 num >= 0 && num <= 200;

    if (okArr && num > 0 && !Plaus(arr)) okArr = false;

    if (okArr && num > 0) {
        stateBuf_.resize((size_t)num);
        if (!p_->ReadBuf(arr, stateBuf_.data(), (size_t)num * sizeof(ULONG64))) okArr = false;
    }

    if (!okArr) {
        ++arrFail_;

        if (!arrBadAt_) arrBadAt_ = now;
        else if (now - arrBadAt_ > 400) {
            arrBadAt_ = 0;
            c_->GameState = 0;
            c_->OffPlayerArray = 0;
            reload_ = true;
            if (!ents_.empty()) { ents_.clear(); deadCount_ = 0; }
        }
        return;
    }
    arrBadAt_ = 0;

    ents_.clear();
    deadCount_ = 0;
    downCount_ = 0;
    healCount_ = 0;

    if (num == 0) {
        emptyAt_ = 0;
        UpdateTeam(0);
        if (g_Diag) { DumpDead(); DumpShd(); }
        frameValid_ = true;
        return;
    }

    const float maxD  = g_Cfg.MaxDist * 100.f;
    const float maxD2 = maxD * maxD;

    // これ以遠は状態を読まない。箱だけで足りるので、読みを丸ごと省く。
    // 近距離の個体は今までどおり毎フレーム読むので追従は落ちない
    const float detailD = g_Cfg.DetailDistM;

    ULONG64 localPS = 0;

    for (ULONG64 ps : stateBuf_) {
        if (!ps) continue;

        ULONG64 pawn = 0;
        ULONG64 root = 0;
        FVector pos{};

        auto pcIt = pawnCache_.find(ps);
        if (pcIt != pawnCache_.end() && now - pcIt->second.At < PAWN_CACHE_MS) {
            const float cx = pcIt->second.Pos.X - camLoc_.X;
            const float cy = pcIt->second.Pos.Y - camLoc_.Y;
            const float cz = pcIt->second.Pos.Z - camLoc_.Z;
            const float farLimit = maxD + PAWN_CACHE_MARGIN_M * 100.f;
            if (cx * cx + cy * cy + cz * cz > farLimit * farLimit) continue;

            pawn = pcIt->second.Pawn;
            root = pcIt->second.Root;
        }
        else {
            if (!p_->Read(ps + ups::PawnPrivate, pawn) || !pawn) continue;
            if (!p_->Read(pawn + c_->OffRootComp, root) || !root) continue;
        }

        const bool self = (pawn == c_->Pawn);
        if (self) localPS = ps;

        // 味方は描かない。カプセルも名前も要らないので読みを落とす。
        // チーム判定とトリガーの味方除外には要るので ents_ には残す
        const bool ally = !self && (allyMap_.find(ps) != allyMap_.end());

        if (!p_->Read(root + c_->OffRelLoc, pos) || !Finite(pos)) {
            pawnCache_.erase(ps);
            continue;
        }

        PawnCache& w = pawnCache_[ps];
        w.Pawn = pawn;
        w.Root = root;
        w.Pos = pos;
        w.At = now;

        const float dx = pos.X - camLoc_.X;
        const float dy = pos.Y - camLoc_.Y;
        const float dz = pos.Z - camLoc_.Z;
        const float d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > maxD2) continue;

        Ent e{};
        e.Pawn = pawn;
        e.PS   = ps;
        e.Pos  = pos;
        e.Dist = sqrtf(d2) / 100.f;
        e.Ally = ally;

        const bool detail = self || (e.Dist <= detailD);

        if (e.Dist <= CROSS_MAX_M && (!ally || g_Cfg.AllyEsp)) MarkDead(e);
        else if (e.Ally) e.Ally = true;

        if (e.Dead) {
            if (self) e.Dead = false;
            else { ++deadCount_; continue; }
        }

        if (e.Down) ++downCount_;
        if (e.Treat) ++healCount_;

        // カプセルは箱の幅と当たり判定にしか使わない。味方は読まない
        if (!ally && detail) {
            if (!Capsule(pawn, root, e.HalfH, e.Radius)) { e.HalfH = 88.f; e.Radius = 35.f; }
        }

        if (g_Cfg.Name && !self && !ally && detail) ResolveName(e);

        ents_.push_back(std::move(e));
        if ((int)ents_.size() >= g_Cfg.MaxTarget + 1) break;
    }

    // 距離昇順に並べる。以降の予算（骨格・HP・名前解決）は近い個体から配る。
    // 描画も近い方が後に回るので、重なった時は手前が上に出る
    std::sort(ents_.begin(), ents_.end(),
              [](const Ent& a, const Ent& b) { return a.Dist < b.Dist; });

    if (ents_.empty()) {
        if (!emptyAt_) emptyAt_ = now;
        else if (now - emptyAt_ > 1500) {
            emptyAt_ = 0;
            c_->GameState = 0;
            c_->OffPlayerArray = 0;
            reload_ = true;
        }
    }
    else emptyAt_ = 0;

    if (now - lastPrune_ > 3000) {
        lastPrune_ = now;

        auto deadPawn = [&](ULONG64 pw) {
            for (const Ent& e : ents_) if (e.Pawn == pw) return false;
            return true;
        };
        auto deadPS = [&](ULONG64 ps) {
            for (const Ent& e : ents_) if (e.PS == ps) return false;
            return true;
        };

        for (auto it = boneCache_.begin(); it != boneCache_.end();) {
            if (deadPawn(it->first)) it = boneCache_.erase(it);
            else ++it;
        }
        for (auto it = pawnCache_.begin(); it != pawnCache_.end();) {
            if (deadPS(it->first)) it = pawnCache_.erase(it);
            else ++it;
        }
        for (auto it = hpCache_.begin(); it != hpCache_.end();) {
            if (deadPawn(it->first)) it = hpCache_.erase(it);
            else ++it;
        }
        for (auto it = hpSnap_.begin(); it != hpSnap_.end();) {
            if (deadPawn(it->second.Pawn)) it = hpSnap_.erase(it);
            else ++it;
        }
        for (auto it = shdCache_.begin(); it != shdCache_.end();) {
            if (deadPawn(it->first)) it = shdCache_.erase(it);
            else ++it;
        }
        for (auto it = capCache_.begin(); it != capCache_.end();) {
            if (deadPawn(it->first)) it = capCache_.erase(it);
            else ++it;
        }
        for (auto it = deadCache_.begin(); it != deadCache_.end();) {
            if (deadPawn(it->first)) it = deadCache_.erase(it);
            else ++it;
        }
        for (auto it = meshCache_.begin(); it != meshCache_.end();) {
            if (deadPawn(it->first)) it = meshCache_.erase(it);
            else ++it;
        }
        for (auto it = visCache_.begin(); it != visCache_.end();) {
            if (deadPawn(it->first)) it = visCache_.erase(it);
            else ++it;
        }
        for (auto it = skelHold_.begin(); it != skelHold_.end();) {
            if (deadPawn(it->first)) it = skelHold_.erase(it);
            else ++it;
        }
        for (auto it = names_.begin(); it != names_.end();) {
            if (deadPS(it->first)) it = names_.erase(it);
            else ++it;
        }
        for (auto it = allyMap_.begin(); it != allyMap_.end();) {
            if (deadPS(it->first)) it = allyMap_.erase(it);
            else ++it;
        }
        for (auto it = allyScore_.begin(); it != allyScore_.end();) {
            if (deadPS(it->first)) it = allyScore_.erase(it);
            else ++it;
        }
    }

    UpdateTeam(localPS);
    if (g_Diag) { DumpDead(); DumpShd(); }
    frameValid_ = true;
}

// 縁取りは 4 方向。8 方向と見た目が変わらず描画コールが半分で済む
static void Label(HDC dc, int x, int y, const wchar_t* s, int len, COLORREF fg)
{
    if (len <= 0) return;

    SetTextColor(dc, RGB(8, 8, 10));
    TextOutW(dc, x - 1, y, s, len);
    TextOutW(dc, x + 1, y, s, len);
    TextOutW(dc, x, y - 1, s, len);
    TextOutW(dc, x, y + 1, s, len);

    SetTextColor(dc, fg);
    TextOutW(dc, x, y, s, len);
}

static COLORREF HpCol(float r)
{
    if (r > 0.6f) return RGB(70, 215, 90);
    if (r > 0.3f) return RGB(235, 200, 60);
    return RGB(235, 65, 65);
}

static COLORREF Mix(COLORREF a, COLORREF b, float t)
{
    auto ch = [&](int s) {
        const float v = (float)((a >> s) & 0xFF) * (1.f - t) + (float)((b >> s) & 0xFF) * t;
        return (int)(v + 0.5f);
    };
    return RGB(ch(0), ch(8), ch(16));
}

void Esp::Draw(HDC dc)
{
    const ULONG64 nowD = GetTickCount64();

    visCount_ = 0;
    visHidden_ = 0;
    visRound_ = 0;
    visCand_ = 0;

    if (!dc) { FlushGdi(); return; }

    if (g_Vis && g_Cfg.Menu) DumpVisRaw();

    // 1 周目は投影と可視判定だけ。当たり判定が Occluded を要るので先に全部出す。
    // 味方は描かないので、投影も可視判定も丸ごと飛ばす
    for (Ent& e : ents_) {
        e.On = false;
        if (e.Pawn == c_->Pawn) continue;
        if (e.Ally && !g_Cfg.AllyEsp) continue;

        FVector head = e.Pos;
        FVector foot = e.Pos;
        head.Z += e.HalfH;
        foot.Z -= e.HalfH;

        e.On = W2S(head, e.HS) && W2S(foot, e.FS);

        EvalVis(e, e.On);
        if (e.Occluded) ++visCount_;
    }

    CrossScan();

    // ここから抜けるまでに選んだオブジェクトは Sel が必ず戻す。
    // 削除はスコープを閉じた後、選択深度 0 の地点でまとめて行う
    {
        Sel bs(dc, GetStockObject(NULL_BRUSH));

        // ents_ は距離昇順。骨格の予算は近い順に尽きる
        int skelDraw = 0;

        const float skelD = std::min(g_Cfg.SkelMaxDistM, SKEL_MAX_M);

        for (Ent& e : ents_) {
            if (!e.On) continue;
            if (e.Ally && !g_Cfg.AllyEsp) continue;

            // 遠距離では 1px を割るので下限を 1.5px に置く
            const float h = e.FS.Y - e.HS.Y;
            if (h < 1.5f || h > 2200.f) continue;

            const bool hot = (e.Pawn == crossPawn_);

            FVector l = e.Pos, r = e.Pos;
            l.X -= rgt_.X * e.Radius; l.Y -= rgt_.Y * e.Radius; l.Z -= rgt_.Z * e.Radius;
            r.X += rgt_.X * e.Radius; r.Y += rgt_.Y * e.Radius; r.Z += rgt_.Z * e.Radius;

            Vec2 lp, rp;
            float x, bw;
            if (W2S(l, lp) && W2S(r, rp) && std::fabs(rp.X - lp.X) > 2.f) {
                x = std::min(lp.X, rp.X);
                bw = std::fabs(rp.X - lp.X);
            }
            else {
                bw = h * 0.42f;
                x = e.HS.X - bw * 0.5f;
            }

            // 幅が 1px を割ると箱が消える。最低幅を確保する
            if (bw < 3.f) { bw = 3.f; x = e.HS.X - 1.5f; }

            // 座標が化けたまま GDI に渡すと当たり外れが大きいので弾く
            if (!std::isfinite(x) || !std::isfinite(bw) ||
                !std::isfinite(e.HS.Y) || !std::isfinite(e.FS.Y)) continue;

            // バーは足元の下に積む。文字と重ならない。
            // 距離は HpMaxDistM 1 本で決め、バーと回復マークの両方が従う
            const bool bars = (g_Hp && h > 10.f && !e.Ally &&
                               e.Dist <= g_Cfg.HpMaxDistM);

            float c = 0.f, m = 0.f, g = 0.f;
            float sc = 0.f, sm = 0.f;

            const bool haveHp  = bars ? ReadHp(e, c, m, g) : false;
            const bool haveShd = bars ? ReadShd(e, sc, sm) : false;

            // 色は HP 割合。状態があればそちらを優先する
            COLORREF col = e.Ally ? ALLY_COL : ENEMY_COL;
            if (haveHp && m > 0.f) col = HpCol(c / m);

            if (g_State) {
                if (e.Down)                       col = DOWN_COL;
                else if (e.Rescue == RESC_RESCUE) col = RESC_COL;
                else if (e.Rescue == RESC_BEING)  col = BEING_COL;
            }

            if (e.Ally) col = Mix(col, ALLY_COL, 0.55f);

            // 回復中。HP 側（治療・HP 上昇）とシールド側を別々に見る。
            // 箱は HP を優先し、両方なら重ねて混ぜる。
            // 期限は個体キャッシュ側に置いてある。Ent 側の値は毎フレーム
            // 0 に戻るので、そのまま見ると 1 フレームしか点かず高速で明滅する。
            // 表示条件はバーと完全に同じ（bars）にする。キャッシュは 600ms
            // 残るので、バーだけ切って + を出すと遠距離で + だけが残ってしまう
            if (bars && g_State && e.Treat) {
                auto hit = hpCache_.find(e.Pawn);
                if (hit != hpCache_.end()) hit->second.HealAt = nowD;
            }

            const bool healHp  = bars && g_State && HealHp(e.Pawn, nowD);
            const bool healShd = bars && g_State && HealShd(e.Pawn, nowD);

            if (healHp)  col = Mix(col, HEAL_COL, 0.45f);
            if (healShd) col = Mix(col, SHD_HEAL_COL, 0.35f);

            // 壁裏は灰色へ寄せる。消さないのは位置が分かる方が良いため
            if (g_Vis && e.Occluded) col = Mix(col, OCC_COL, 0.72f);

            // 骨格は 1 体あたりの読みが重い。近い 7 体までに限る
            if (g_Skel && skelDraw < SKEL_MAX_DRAW && e.Dist <= skelD) {
                ++skelDraw;
                DrawSkel(dc, e, col);
            }

            if (g_Cfg.Box) {
                Sel ps(dc, hot ? Pen2(col) : Pen(col));
                Rectangle(dc, (int)x, (int)e.HS.Y, (int)(x + bw), (int)e.FS.Y);
            }

            if (bars) {
                const int barW = (int)std::max(bw, 8.f);
                int by = (int)e.FS.Y + 4;

                if (haveHp) { DrawHp(dc, (int)x, by, barW, c, m, g); by += 5; }
                if (haveShd) DrawShd(dc, (int)x, by, barW, sc, sm);
            }

            int ty = (int)e.HS.Y - 22;

            // 状態の札。回復は箱の右上に + を出す
            const wchar_t* tag = e.Down ? L"DOWN"
                               : (e.Rescue == RESC_BEING)  ? L"SAVE"
                               : (e.Rescue == RESC_RESCUE) ? L"RESC"
                               : (e.Rescue == RESC_DYING)  ? L"BLEED" : nullptr;

            if (tag) {
                Label(dc, (int)x, ty, tag, (int)wcslen(tag), col);
                ty -= 14;
            }

            // + は HP が緑、シールドが青。両方なら横に並べる
            int hx = (int)(x + bw) + 3;
            if (healHp)  { Label(dc, hx, (int)e.HS.Y, L"+", 1, HEAL_COL);     hx += 9; }
            if (healShd)   Label(dc, hx, (int)e.HS.Y, L"+", 1, SHD_HEAL_COL);

            if (g_Cfg.Name && !e.Name.empty()) {
                Label(dc, (int)x, ty, e.Name.c_str(), (int)e.Name.size(), RGB(255, 255, 255));
                ty -= 14;
            }

            if (g_Cfg.Dist && !e.Dead) {
                wchar_t b[16]{};
                wsprintfW(b, L"%dm", (int)(e.Dist + 0.5f));
                Label(dc, (int)x, ty, b, (int)wcslen(b), RGB(255, 210, 120));
            }
        }

        DrawCross(dc);
    }

    // 何も選択していない。上限を超えた色キャッシュをここで捨てる
    FlushGdi();
}