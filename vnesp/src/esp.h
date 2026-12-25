// esp.h
#pragma once
#include "proc.h"
#include "ue.h"
#include <string>

extern bool g_FovVert;
extern bool g_FovAuto;
extern bool g_Vis;
extern bool g_TeamCol;
extern bool g_Dead;
extern bool g_Skel;
extern bool g_Hp;
extern bool g_Cross;
extern bool g_Trig;
extern bool g_AimAssist;
// ダウン・救助・回復で色を変えるか
extern bool g_State;
// 発火判定の半径倍率。交戦ごとに 0.85〜1.30 で振る（main.cpp が持つ）
extern float g_TrigScale;

struct FQuatF { float X, Y, Z, W; };

class Esp {
public:
    Esp();
    ~Esp();

    void Init(Proc* p, Ue* u, Ctx* c);
    void SetDiag(const std::wstring& d) { diagDir_ = d; }
    void Tick(int w, int h);
    void Draw(HDC dc);
    int  Count() const { return (int)ents_.size(); }

    FVector CamLoc() const { return camLoc_; }
    float   CamFov() const { return camFov_; }
    // 投影の基準軸。0 = 垂直、1 = 水平
    int     FovAxis() const;
    int     Ticks() const { return ticks_; }
    int     CamFails() const { return camFail_; }
    int     ArrFails() const { return arrFail_; }
    int     SkelOk() const { return skelOk_; }
    int     SkelFail() const { return skelFail_; }
    int     MeshFails() const { return meshFail_; }
    int     ArrSkelFails() const { return arrSkelFail_; }
    int     HpOk() const { return hpOk_; }
    int     HpFail() const { return hpFail_; }
    ULONG32 HpCurOff() const { return hpCurOff_; }
    int     ShdOk() const { return shdOk_; }
    int     ShdFail() const { return shdFail_; }
    ULONG32 MeshOff() const { return meshOff_; }
    bool    TeamFound() const { return teamOff_ != 0 || teamMode_ != 0; }
    ULONG32 TeamOff() const { return teamOff_; }
    ULONG32 CandOff() const { return candOff_; }
    int     TeamMode() const { return teamMode_; }
    uint8_t MyTeam() const { return localTeam_; }
    int     AllyCount() const { return allyCount_; }
    int     DeadCount() const { return deadCount_; }
    int     DownCount() const { return downCount_; }
    int     HealCount() const { return healCount_; }
    // 診断用。0 = private / 1 = 公開 CameraCache / 2 = DefaultFOV
    int     FovSrc() const { return fovSrc_; }
    bool    FovAgree() const { return fovAgree_; }
    ULONG32 VisOff() const { return visOff_; }
    int     VisCount() const { return visCount_; }
    int     VisHidden() const { return visHidden_; }
    // 判定を回した回数 / 差を読めた数
    int     VisRound() const { return visRound_; }
    int     VisCand() const { return visCand_; }
    // 保持中の骨格を描いた回数
    int     SkelHeld() const { return skelHeld_; }
    // 生きている GDI ハンドル数。キャッシュの暴走を見る
    int     GdiCount() const {
        return (int)(penCache_.size() + penThick_.size() + brCache_.size());
    }

    // クロスヘアに敵が重なっているか
    bool    CrossOn() const { return crossPawn_ != 0; }
    ULONG64 CrossPawn() const { return crossPawn_; }
    int     CrossCount() const { return crossCount_; }
    float   CrossDist() const { return crossDist_; }
    // 最近点までの距離。当たりの妥当性を見る
    float   CrossBest() const { return crossBest_; }

    // 発火用の判定。表示と同じ半径に g_TrigScale を掛けて、最も手前の敵だけ返す。
    // 当たらなければ 0。distM には丸めた距離 (m) が入る
    ULONG64 TrigPawn(int& distM) const;
    bool AimError(float& yawError, float& pitchError, float& weight,
                   ULONG32& targetId, ULONG32& distM);
    void ResetAimTarget();

    void ResetVis();
    bool TakeReload() { const bool r = reload_; reload_ = false; return r; }
    void ResetBad();

private:
    struct Ent {
        ULONG64 Pawn = 0;
        ULONG64 PS   = 0;
        FVector Pos{};
        float   Dist = 0.f;
        float   HalfH = 88.f;
        float   Radius = 35.f;
        bool    Ally = false;
        bool    Dead = false;
        bool    Occluded = false;
        // ダウン（bIsDeathVerge）。生存だが倒れている
        bool    Down = false;
        // CurrentRescueState。0 = 無し / 1 = 出血 / 2 = 蘇生中 / 3 = 蘇生され中
        uint8_t Rescue = 0;
        // 治療コンポーネントが動いている
        bool    Treat = false;
        float   TreatRate = 0.f;
        // 生の CurrentTreatState。判定に落ちた個体の切り分け用
        uint8_t Tst = 0;
        // HP / シールドが増えた時刻。診断用の写しで、表示はキャッシュ側を見る
        ULONG64 HealAt = 0;
        ULONG64 ShdHealAt = 0;
        // 投影結果。当たり判定より前に全員分そろえる
        Vec2    HS{};
        Vec2    FS{};
        bool    On = false;
        uint8_t Chs  = 255;
        uint8_t Life = 255;
        uint8_t Bs   = 255;
        uint8_t Res  = 0;
        ULONG64 Box  = 0;
        std::wstring Name;
    };

    struct ProbeRes {
        int     Score = 0;
        int     Ally = 0;
        int     Distinct = 0;
        int     Clash = 0;
        uint8_t Local = 255;
        bool    Ok = false;
    };

    struct BoneCache {
        ULONG64 Mesh = 0;
        ULONG64 C2W  = 0;
        ULONG64 Slot = 0;
        ULONG32 MeshOff = 0;
        // メッシュからの相対位置。同じメッシュなら走査せずに作り直せる
        ULONG32 C2WOff = 0;
        ULONG32 ArrOff = 0;
        int32_t Num  = 0;
        int     Mode = 0;
        int     Bad  = 0;
        // slot の検証が外れた回数。2 連続で捨てる
        int     VBad = 0;
        ULONG64 At   = 0;
        // 総当たりの掃引を最後にやった時刻
        ULONG64 SweepAt = 0;
        // 親配列はメッシュと要素数に紐づく。作り直しは配列長が変わった時だけ
        std::vector<int16_t> Par;
        bool    ParOk = false;
    };

    // 属性セットの窓スナップショット。減少検出に使う
    struct HpSnap {
        ULONG64 Pawn = 0;
        ULONG64 At   = 0;
        float   V[24]{};
        bool    Ok   = false;
    };

    // 解決済みの属性セットと、実測したオフセット
    struct HpCache {
        ULONG64 Asc    = 0;
        ULONG64 Attr   = 0;
        ULONG32 MaxOff = 0x0044;
        ULONG32 CurOff = 0x0054;
        ULONG32 GreyOff = 0x0074;
        ULONG64 At     = 0;
        // 次に読みに行く時刻。毎フレーム引かないための間引き
        ULONG64 TryAt  = 0;
        int     Bad    = 0;
        bool    Ok     = false;
        // 一瞬の読み失敗でバーを消さないための保持値
        float   LastCur = 0.f;
        float   LastMax = 0.f;
        float   LastGrey = 0.f;
        ULONG64 Hold    = 0;
        // 回復の印を出し続ける期限。Ent は毎フレーム作り直されるので
        // 個体側に持つ。ここが無いと上昇を検出した 1 フレームしか点かない
        ULONG64 HealAt  = 0;
    };

    // シールドは Pawn 直読み。採用位置だけ覚える
    struct ShdCache {
        ULONG32 MaxOff = 0x212C;
        ULONG32 CurOff = 0x2134;
        ULONG64 At     = 0;
        ULONG64 TryAt  = 0;
        int     Bad    = 0;
        bool    Ok     = false;
        // 一瞬の読み失敗でバーを消さないための保持値
        float   LastCur = 0.f;
        float   LastMax = 0.f;
        ULONG64 Hold    = 0;
        // HP と同じく、回復の印の期限は個体側に持つ
        ULONG64 ShdHealAt = 0;
    };

    // カプセルは個体で固定。毎フレーム走査しない
    struct CapCache {
        float   HalfH = 88.f;
        float   Radius = 35.f;
        ULONG64 At    = 0;
    };

    // 死亡判定の確認状態。信号が続いた時間だけを見る。
    // 位置の凍結も傍証に使うので、前回位置を持つ。
    // 状態は 125Hz では変わらないので、読んだ結果を 100ms 使い回す
    struct DeadCache {
        FVector Last{};
        ULONG64 MoveAt = 0;
        ULONG64 First  = 0;
        int     Hit    = 0;
        bool    Have   = false;
        bool    Dead   = false;
        // 最後に読みに行った時刻と、その時の写し
        ULONG64 ReadAt = 0;
        bool    Down   = false;
        uint8_t Rescue = 0;
        bool    Treat  = false;
        float   TreatRate = 0.f;
        uint8_t Tst    = 0;
        uint8_t Chs    = 255;
        uint8_t Life   = 255;
        uint8_t Bs     = 255;
        uint8_t Res    = 0;
        ULONG64 Box    = 0;
    };

    // メッシュは可視判定の有無に関係なく要る。1 秒キャッシュ。
    // 可視判定と骨格の両方がここを見るので、解決は 1 回で済む
    struct MeshCache {
        ULONG64 Mesh = 0;
        ULONG64 At   = 0;
        bool    Hidden = false;
    };

    // 可視判定。0x450 と 0x458 の差（遅れ）をそのまま持つ。
    // 角から少し覗いただけでも 458 は跳ねるので、解除は時間で待つ。
    // 差の読みは 50ms 間隔に落とし、その間は前回の判定を使う
    struct VisCache {
        ULONG64 Mesh = 0;
        ULONG64 At   = 0;
        ULONG64 ReadAt = 0;
        ULONG64 HideAt = 0;
        ULONG64 ShowAt = 0;
        ULONG64 OccAt  = 0;
        float   Age  = 0.f;
        bool    Occ  = false;
        bool    On   = false;
        bool    Have = false;
        bool    Hidden = false;
    };

    // 骨格の線分。SkelHold より先に要る
    struct Seg { int A, B; };

    // 最後に描けた骨格。取得を間引く間はこれを平行移動して描く
    struct SkelHold {
        std::vector<FVector> World;
        std::vector<Seg>     Segs;
        int     Head   = -1;
        float   MaxSeg = 0.f;
        ULONG64 At     = 0;
        // 取得した時点の個体位置。描画時に現在位置との差だけずらす
        FVector Pos{};
        // 次に取りに行く時刻
        ULONG64 NextAt = 0;
    };

    bool Camera(FVector& loc, FRotator& rot, float& fov);
    float DefFov(ULONG64 now);
    void DumpAds();
    ULONG64 MeshOf(ULONG64 pawn, bool& hidden);
    void EvalVis(Ent& e, bool onScreen);
    void DumpVis();
    void DumpVisRaw();
    bool W2S(const FVector& w, Vec2& out) const;
    void ResolveName(Ent& e);
    bool Capsule(ULONG64 pawn, ULONG64 root, float& halfH, float& radius);
    bool ReadFStr(ULONG64 base, ULONG32 off, std::wstring& out);

    // クロスヘア判定。レイとカプセルの最近点。当たらなければ -1。
    // scale は半径の倍率、pad は加算の余裕 (cm)
    float RayCapsuleEx(const Ent& e, float scale, float pad) const;
    float RayCapsule(const Ent& e) const;
    void  CrossScan();
    void  DumpCross();
    void  DrawCross(HDC dc);

    bool C2WOf(ULONG64 mesh, const FVector& pos, ULONG64& out);
    bool ArrayAt(ULONG64 mesh, ULONG32 off, ULONG64& slot, int32_t& num);
    int  FindBoneArray(ULONG64 mesh, ULONG64& slot, int32_t& num, int& mode);
    bool FindParents(ULONG64 mesh, int32_t num, std::vector<int16_t>& par);
    bool FixedPose(const std::vector<FVector>& local);
    bool BoneWorld(const Ent& e, ULONG64 hint, std::vector<FVector>& world,
                   std::vector<FVector>& local, int& mode);
    void ProbeSkel(const Ent& e);
    void DumpBones(const Ent& e, const std::vector<FVector>& world,
                   const std::vector<FVector>& local, const std::vector<int>& mark);
    bool DrawSkel(HDC dc, const Ent& e, COLORREF col);
    void DrawSegList(HDC dc, const std::vector<FVector>& world,
                     const std::vector<Seg>& segs, int head,
                     COLORREF col, float maxSeg, const FVector& off);
    bool DrawHeld(HDC dc, const Ent& e, COLORREF col);

    bool ResolveHp(ULONG64 pawn, HpCache& hc);
    bool ReadHp(Ent& e, float& cur, float& max, float& grey);
    void DrawHp(HDC dc, int x, int y, int w, float cur, float max, float grey);
    void DumpHp(ULONG64 pawn, ULONG64 asc, const std::vector<ULONG64>& sets,
                const HpCache& hc);

    bool ReadShd(Ent& e, float& cur, float& max);
    void DrawShd(HDC dc, int x, int y, int w, float cur, float max);
    void DumpShd();

    // 回復の印。個体キャッシュに残った期限を見る。
    // Ent 側の値は毎フレーム消えるので、表示はこちらを基準にする
    bool HealHp(ULONG64 pawn, ULONG64 now) const;
    bool HealShd(ULONG64 pawn, ULONG64 now) const;

    void MarkDead(Ent& e);
    void DumpDead();

    bool ReadAllyFlags(int& allies);
    bool BuildTeams(ULONG64 localPS, uint8_t& myTeam, int& allies);
    bool MatchSocialTeam(ULONG64 localPS, int& allies);
    void ApplyAlly();

    ULONG64 LocalPS();
    bool Probe(ULONG32 off, ProbeRes& r);
    bool ReadTeamWin(ULONG64 localPS);
    bool ProbeMem(ULONG32 off, ProbeRes& r);
    bool ScanRange(ULONG32& outOff, ProbeRes& outRes);
    void DumpCands(ULONG32 bestOff, const ProbeRes& best);
    void DumpTeams(ULONG64 localPS);
    void UpdateTeam(ULONG64 localPS);

    // GDI は色キーで使い回す。作っては消すと 1 フレームで数百個になる。
    // 上限超過では消さずに印だけ付け、FlushGdi が安全地帯でまとめて捨てる
    HPEN   Pen(COLORREF c);
    HPEN   Pen2(COLORREF c);
    HBRUSH Br(COLORREF c);
    void   FreeGdi();
    void   FlushGdi();

    Proc* p_ = nullptr;
    Ue*   u_ = nullptr;
    Ctx*  c_ = nullptr;

    FVector  camLoc_{};
    FRotator camRot_{};
    float    camFov_ = 0.f;

    // カメラの前回値。読み遅れの吸収とクランプの基準
    ULONG64  camAt_ = 0;
    bool     camOk_ = false;
    float    camTs_ = -1.f;
    ULONGLONG camVelTq_ = 0;
    float    camVelYawSample_ = 0.f;
    float    camVelPitchSample_ = 0.f;
    float    camVY_ = 0.f;
    float    camVP_ = 0.f;
    bool     camVelHave_ = false;
    bool     frameValid_ = false;
    float    defFov_ = 0.f;
    ULONG64  defFovAt_ = 0;

    // 軸は LP + OffAxis から。読むのは 250ms 間隔
    BYTE     axisLast_ = 255;
    int      axisCnt_ = 0;
    BYTE     axisAuto_ = 255;
    ULONG64  axisAt_ = 0;

    int      fovSrc_ = 0;
    bool     fovAgree_ = false;

    // 可視判定
    ULONG32  visOff_ = 0;
    int      visCount_ = 0;
    int      visHidden_ = 0;
    int      visMeshOk_ = 0;
    int      visRound_ = 0;
    int      visCand_ = 0;
    ULONG64  lastVisDump_ = 0;
    ULONG64  lastVisRaw_ = 0;

    // クロスヘア
    ULONG64  crossPawn_ = 0;
    ULONG64  crossAt_ = 0;
    float    crossBest_ = 0.f;
    float    crossDist_ = 0.f;
    int      crossCount_ = 0;
    ULONG64  lastCrossDump_ = 0;
    ULONG64  aimTargetPawn_ = 0;
    ULONG64  aimCandidatePawn_ = 0;
    ULONG64  aimCandidateAt_ = 0;

    FVector  fwd_{};
    FVector  rgt_{};
    FVector  up_{};
    float    pxScale_ = 0.f;
    float    sw_ = 0.f, sh_ = 0.f;

    int      ticks_ = 0;
    int      camFail_ = 0;
    int      arrFail_ = 0;
    int      allyCount_ = 0;
    int      deadCount_ = 0;
    int      downCount_ = 0;
    int      healCount_ = 0;
    int      skelOk_ = 0;
    int      skelFail_ = 0;
    int      skelHeld_ = 0;
    int      meshFail_ = 0;
    int      arrSkelFail_ = 0;
    int      hpOk_ = 0;
    int      hpFail_ = 0;
    int      shdOk_ = 0;
    int      shdFail_ = 0;

    ULONG32  meshOff_ = 0;
    ULONG32  skelOff_ = 0;
    ULONG32  hpCurOff_ = 0;
    int      resolveBudget_ = 0;
    int      hpBudget_ = 0;
    int      shdBudget_ = 0;
    // 1 フレームに骨を取得してよい体数
    int      skelTick_ = 0;

    bool     reload_ = false;
    ULONG64  camBadAt_ = 0;
    ULONG64  arrBadAt_ = 0;
    ULONG64  emptyAt_ = 0;
    ULONG64  lastPrune_ = 0;
    ULONG64  lastTeamUpd_ = 0;

    std::unordered_map<ULONG64, int> allyScore_;
    struct PawnCache { ULONG64 Pawn; ULONG64 Root; FVector Pos; ULONG64 At; };
    std::unordered_map<ULONG64, PawnCache> pawnCache_;
    std::unordered_map<ULONG64, BoneCache> boneCache_;
    std::unordered_map<ULONG64, HpCache> hpCache_;
    std::unordered_map<ULONG64, HpSnap> hpSnap_;
    std::unordered_map<ULONG64, ShdCache> shdCache_;
    std::unordered_map<ULONG64, CapCache> capCache_;
    std::unordered_map<ULONG64, DeadCache> deadCache_;
    std::unordered_map<ULONG64, MeshCache> meshCache_;
    std::unordered_map<ULONG64, VisCache> visCache_;
    std::unordered_map<ULONG64, SkelHold> skelHold_;

    std::unordered_map<ULONG64, uint8_t> teamMap_;
    std::unordered_map<ULONG64, bool> allyMap_;
    int      teamMode_ = 0;
    uint8_t  localTeam_ = 255;
    bool     haveTeam_ = false;

    ULONG32  teamOff_ = 0;
    ULONG32  candOff_ = 0;
    ULONG64  candAt_ = 0;
    ULONG64  lastScan_ = 0;
    ULONG64  lastDump_ = 0;
    ULONG64  lastTeamDump_ = 0;
    ULONG64  lastDeadDump_ = 0;
    ULONG64  lastBoneDump_ = 0;
    ULONG64  lastSkelProbe_ = 0;
    ULONG64  lastHpDump_ = 0;
    ULONG64  lastShdDump_ = 0;
    ULONG64  lastAdsDump_ = 0;

    std::wstring diagDir_;

    std::vector<Ent> ents_;
    std::unordered_map<ULONG64, std::wstring> names_;

    // 毎フレームの確保を避けるための作業バッファ
    std::vector<ULONG64> stateBuf_;
    std::vector<FVector> skWorld_, skLocal_, skPos_;
    std::vector<FQuatF>  skQuat_;
    std::vector<float>   skUp_, skLeft_, skHoriz_;
    std::vector<int>     skOk_, skMark_;
    std::vector<Seg>     skSegs_;
    std::vector<BYTE>    boneRaw_;
    std::vector<BYTE>    teamBuf_;
    std::vector<const BYTE*> teamCols_;
    const BYTE*          localCol_ = nullptr;
    std::vector<ULONG64> hpSets_;
    std::vector<float>   hpWins_;
    std::vector<char>    setOk_;

    std::unordered_map<COLORREF, HPEN>   penCache_;
    std::unordered_map<COLORREF, HPEN>   penThick_;
    std::unordered_map<COLORREF, HBRUSH> brCache_;

    // 選択中で消せなかったハンドルの保留。フレーム末に掃く
    std::vector<HGDIOBJ> gdiTrash_;
    // 上限を超えた色キャッシュがある。次の FlushGdi で全消しする
    bool gdiDirty_ = false;
};