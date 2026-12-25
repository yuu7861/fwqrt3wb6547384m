#include "ue.h"
#include "offsets.h"
#include <cstring>
#include <cstdarg>

struct Sec { ULONG64 addr; ULONG64 size; };

static inline bool PlausPtr(ULONG64 v)
{
    return v >= 0x10000 && !(v >> 47) && !(v & 7);
}

void Ue::T(const char* fmt, ...)
{
    if (trace_.size() >= 300) return;
    char b[256]{};
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(b, sizeof(b) - 1, fmt, ap);
    va_end(ap);
    trace_.push_back(b);
}

// 実位置 0x80 を先頭に置く。0x18 は「候補」であって実位置ではない。
// 先頭一致で 0x18 を掴むと、スコープで変化しない別フィールドを FOV として
// 読み続けて投影スケールが固まる
static const ULONG64 kFovRels[] = { 0x80, 0x1C, 0x20, 0x18, 0x28, 0x40 };

// 0x80 は FOV、0x84 は DesiredFOV。この 2 つが両方 20..150 に入ることを
// 構造チェックにする。0x38 は Pad なので軸としては見ない
static bool PlausiblePov(Proc* p, ULONG64 base, ULONG64 fovRel)
{
    FVector  loc{};
    FRotator rot{};
    float f = 0.f, d = 0.f;

    if (!p->Read(base + pov::Location, loc) || !Finite(loc)) return false;
    if (std::fabs(loc.X) > 2.0e6f || std::fabs(loc.Y) > 2.0e6f) return false;

    if (!p->Read(base + pov::Rotation, rot)) return false;
    if (!std::isfinite(rot.Pitch) || rot.Pitch < -91.f || rot.Pitch > 91.f) return false;
    if (std::fabs(rot.Yaw) > 181.f || std::fabs(rot.Roll) > 181.f) return false;

    if (!p->Read(base + fovRel, f) || f < 20.f || f > 150.f) return false;
    if (!p->Read(base + fovRel + 4, d) || d < 20.f || d > 150.f) return false;
    return true;
}

// PlausiblePov と同じ条件を、既に読んであるバッファ上で評価する。
// buf は base から len バイト、o は base からの相対位置
static bool PlausiblePovMem(const BYTE* buf, size_t len, size_t o, ULONG64 rel)
{
    if (o + pov::Rotation + sizeof(FRotator) > len) return false;
    if (o + rel + 8 > len) return false;

    FVector  loc{};
    FRotator rot{};
    memcpy(&loc, buf + o, sizeof(loc));
    memcpy(&rot, buf + o + pov::Rotation, sizeof(rot));

    if (!Finite(loc)) return false;
    if (std::fabs(loc.X) > 2.0e6f || std::fabs(loc.Y) > 2.0e6f) return false;

    if (!std::isfinite(rot.Pitch) || rot.Pitch < -91.f || rot.Pitch > 91.f) return false;
    if (std::fabs(rot.Yaw) > 181.f || std::fabs(rot.Roll) > 181.f) return false;

    float f = 0.f, d = 0.f;
    memcpy(&f, buf + o + rel, 4);
    memcpy(&d, buf + o + rel + 4, 4);

    if (f < 20.f || f > 150.f) return false;
    if (d < 20.f || d > 150.f) return false;
    return true;
}

// 値 w を UWorld 候補として採点する
static int ScoreWorld(Proc* p, ULONG64 w)
{
    if (!PlausPtr(w)) return 0;

    int s = 0;

    ULONG64 gi = 0;
    if (!p->Read(w + uworld::OwningGameInstance, gi) || !PlausPtr(gi)) return s;
    ++s;

    ULONG64 arr = 0;
    int32_t n = 0;
    if (!p->Read(gi + ugi::LocalPlayers, arr) || !PlausPtr(arr)) return s;
    if (!p->Read(gi + ugi::LocalPlayers + 8, n) || n < 1 || n > 16) return s;
    ++s;

    ULONG64 lp = 0;
    if (!p->Read(arr, lp) || !PlausPtr(lp)) return s;
    ++s;

    ULONG64 pc = 0;
    if (!p->Read(lp + ulp::PlayerController, pc) || !PlausPtr(pc)) return s;
    ++s;

    ULONG64 pcm = 0;
    if (!p->Read(pc + apc::PlayerCameraManager, pcm) || !PlausPtr(pcm)) return s;
    ++s;

    ULONG64 gs = 0;
    if (!p->Read(w + uworld::GameState, gs) || !PlausPtr(gs)) return s;
    ++s;

    ULONG64 a2 = 0;
    int32_t n2 = 0;
    if (!p->Read(gs + ugs::PlayerArray, a2) || !PlausPtr(a2)) return s;
    if (!p->Read(gs + ugs::PlayerArray + 8, n2) || n2 < 0 || n2 > 200) return s;

    // TArray の Max は +0x0C。Num を下回るなら別物
    if (n2 > 0) {
        int32_t m2 = 0;
        if (p->Read(gs + ugs::PlayerArray + 0x0C, m2) && (m2 < n2 || m2 > 4096)) return s;
    }
    ++s;

    // 先頭だけでなく複数見る。訓練場や降下中は 1 体しかいないことがある
    const int32_t k = n2 > 8 ? 8 : n2;
    int hit = 0;
    for (int32_t i = 0; i < k && hit < 3; ++i) {
        ULONG64 ps = 0;
        if (!p->Read(a2 + (ULONG64)i * 8, ps) || !PlausPtr(ps)) continue;
        ULONG64 pw = 0;
        if (!p->Read(ps + ups::PawnPrivate, pw) || !PlausPtr(pw)) continue;
        ULONG64 rt = 0;
        if (!p->Read(pw + aactor::RootComponent, rt) || !PlausPtr(rt)) continue;
        FVector loc{};
        if (!p->Read(rt + usc::RelativeLocation, loc) || !Finite(loc)) continue;
        ++hit;
    }

    s += hit;
    return s;
}

static bool GetDataSections(Proc* p, std::vector<Sec>& out)
{
    const ULONG64 base = p->Base();

    IMAGE_DOS_HEADER dos{};
    if (!p->Read(base, dos) || dos.e_magic != IMAGE_DOS_SIGNATURE) return false;
    if (dos.e_lfanew <= 0 || dos.e_lfanew > 0x1000) return false;

    IMAGE_NT_HEADERS64 nt{};
    if (!p->Read(base + dos.e_lfanew, nt) || nt.Signature != IMAGE_NT_SIGNATURE) return false;

    const WORD n = nt.FileHeader.NumberOfSections;
    if (n == 0 || n > 96) return false;

    const ULONG64 tbl = base + dos.e_lfanew + sizeof(DWORD) +
                        sizeof(IMAGE_FILE_HEADER) + nt.FileHeader.SizeOfOptionalHeader;

    IMAGE_SECTION_HEADER sh{};
    for (WORD i = 0; i < n; ++i) {
        if (!p->Read(tbl + (ULONG64)i * sizeof(sh), sh)) return false;

        const DWORD ch = sh.Characteristics;
        if (!(ch & IMAGE_SCN_MEM_WRITE)) continue;
        if (ch & IMAGE_SCN_MEM_EXECUTE) continue;
        if (!sh.VirtualAddress || !sh.Misc.VirtualSize) continue;

        Sec s{ base + sh.VirtualAddress, sh.Misc.VirtualSize };
        if (s.size > 0x8000000) s.size = 0x8000000;
        out.push_back(s);
    }
    return !out.empty();
}

static void Keep(std::vector<Cand>& v, const Cand& c)
{
    v.push_back(c);
    std::sort(v.begin(), v.end(), [](const Cand& a, const Cand& b) { return a.Score > b.Score; });
    if (v.size() > 8) v.resize(8);
}

bool Ue::ScanGWorld(std::string& err)
{
    top_.clear();

    std::vector<Sec> secs;
    if (!GetDataSections(p_, secs)) { err = "no writable data section"; return false; }

    const size_t CHUNK = 1u << 20;
    std::vector<BYTE> buf(CHUNK);

    for (const Sec& s : secs) {
        for (ULONG64 off = 0; off < s.size; off += CHUNK) {
            const size_t n = (size_t)std::min<ULONG64>(CHUNK, s.size - off);
            if (!p_->ReadBuf(s.addr + off, buf.data(), n)) continue;

            for (size_t i = 0; i + 8 <= n; i += 8) {
                ULONG64 v = 0;
                memcpy(&v, buf.data() + i, 8);
                if (!PlausPtr(v)) continue;
                if (v >= s.addr && v < s.addr + s.size) continue;

                const int sc = ScoreWorld(p_, v);
                if (sc < 6) continue;

                Cand c{ s.addr + off + (ULONG64)i, v, sc };
                Keep(top_, c);
            }
        }
    }

    if (top_.empty()) { err = "no candidate above 6"; return false; }

    Sleep(40);
    for (const Cand& c : top_) {
        ULONG64 v = 0;
        if (!p_->Read(c.Slot, v) || !PlausPtr(v)) continue;

        const int sc = ScoreWorld(p_, v);
        if (sc < 6) continue;

        gWorld_ = c.Slot;
        T("world slot %llX val %llX score %d", c.Slot, v, sc);
        return true;
    }

    err = "all candidates unstable";
    return false;
}

bool Ue::ChainLocal(Ctx& c)
{
    ULONG64 gi = 0;
    if (!p_->Read(c.World + uworld::OwningGameInstance, gi) || !PlausPtr(gi)) {
        T("GI @%llX bad", uworld::OwningGameInstance);
        return false;
    }

    ULONG64 arr = 0;
    int32_t n = 0;
    if (!p_->Read(gi + ugi::LocalPlayers, arr) || !PlausPtr(arr)) { T("LocalPlayers null"); return false; }
    if (!p_->Read(gi + ugi::LocalPlayers + 8, n) || n < 1 || n > 16) { T("LocalPlayers n=%d", n); return false; }

    ULONG64 lp = 0;
    if (!p_->Read(arr, lp) || !PlausPtr(lp)) { T("LocalPlayer null"); return false; }

    ULONG64 pc = 0;
    if (!p_->Read(lp + ulp::PlayerController, pc) || !PlausPtr(pc)) { T("PC @%llX bad", ulp::PlayerController); return false; }

    ULONG64 pcm = 0;
    if (!p_->Read(pc + apc::PlayerCameraManager, pcm) || !PlausPtr(pcm)) { T("PCM @%llX bad", apc::PlayerCameraManager); return false; }

    c.LP = lp;
    c.PC = pc;
    c.PCM = pcm;
    c.OffPcm = apc::PlayerCameraManager;

    ULONG64 pawn = 0;
    p_->Read(pc + apc::AcknowledgedPawn, pawn);
    if (PlausPtr(pawn)) c.Pawn = pawn;

    T("chain ok LP=%llX PC=%llX PCM=%llX Pawn=%llX", lp, pc, pcm, c.Pawn);
    return true;
}

// 既知の GameState/オフセットがまだ生きているか。空配列も「生きている」とみなす
bool Ue::ArraySane(ULONG64 gs, ULONG64 off)
{
    if (!PlausPtr(gs) || !off) return false;

    ULONG64 arr = 0;
    int32_t n = 0, mx = 0;
    if (!p_->Read(gs + off, arr)) return false;
    if (!p_->Read(gs + off + 8, n)) return false;
    if (n < 0 || n > 200) return false;
    if (!p_->Read(gs + off + 0x0C, mx)) return false;
    if (mx < n || mx > 4096) return false;
    if (n == 0) return true;
    return PlausPtr(arr);
}

// 保持中の PCM/OffPOV がまだカメラとして通るか
bool Ue::CamSane(const Ctx& c)
{
    if (!PlausPtr(c.PCM) || !c.OffPOV) return false;
    for (ULONG64 rel : kFovRels)
        if (PlausiblePov(p_, c.PCM + c.OffPOV, rel)) return true;
    return false;
}

// 配列オフセットを探す。訓練場など 1 人しかいない状況でも拾えるようにする
bool Ue::FindPlayerArray(ULONG64 gs, ULONG64& off, int minGood)
{
    ULONG64 weak = 0;
    int weakGood = -1;

    for (ULONG64 a = 0; a < 0x800; a += 8) {
        ULONG64 arr = 0;
        int32_t n = 0, mx = 0;
        if (!p_->Read(gs + a, arr) || !PlausPtr(arr)) continue;
        if (!p_->Read(gs + a + 8, n) || n < 1 || n > 200) continue;
        if (!p_->Read(gs + a + 0x0C, mx) || mx < n || mx > 4096) continue;

        const int32_t k = (n >= 8) ? 8 : n;
        int good = 0;

        for (int32_t i = 0; i < k; ++i) {
            ULONG64 ps = 0;
            if (!p_->Read(arr + (ULONG64)i * 8, ps) || !PlausPtr(ps)) continue;
            ULONG64 pw = 0;
            if (!p_->Read(ps + ups::PawnPrivate, pw) || !PlausPtr(pw)) continue;
            ULONG64 rt = 0;
            if (!p_->Read(pw + aactor::RootComponent, rt) || !PlausPtr(rt)) continue;
            ++good;
        }

        // 十分に取れていれば即採用
        if (good >= 2 && good >= minGood) { off = a; return true; }

        if (good > weakGood) { weakGood = good; weak = a; }
    }

    // 即採用に届かなくても、下限以上なら最良のものを返す
    if (weak && weakGood >= minGood) {
        off = weak;
        T("arr weak off=%llX good=%d", weak, weakGood);
        return true;
    }
    return false;
}

bool Ue::FindGameState(Ctx& c)
{
    ULONG64 gs = 0;
    const bool haveGs = p_->Read(c.World + uworld::GameState, gs) && PlausPtr(gs);

    if (haveGs) {
        int32_t n = -1, mx = -1;
        p_->Read(gs + ugs::PlayerArray + 8, n);
        p_->Read(gs + ugs::PlayerArray + 0x0C, mx);
        T("GS known %llX n=%d max=%d", gs, n, mx);

        // 構造が正しければ、中身が空でも・死体だらけでもそのまま使う
        if (ArraySane(gs, ugs::PlayerArray)) {
            T("GS known sane");
            c.GameState = gs;
            c.OffPlayerArray = ugs::PlayerArray;
            return true;
        }

        ULONG64 off = 0;
        if (FindPlayerArray(gs, off, 0)) {
            T("GS known arrOff=%llX", off);
            c.GameState = gs;
            c.OffPlayerArray = off;
            return true;
        }
        T("GS known arr fail");
    }
    else T("GS @%llX bad", uworld::GameState);

    // 世界を走査。まず実データが取れるもの、無ければ構造だけ合うもの
    for (int pass = 1; pass >= 0; --pass) {
        for (ULONG64 o = 0; o < 0x800; o += 8) {
            ULONG64 g = 0;
            if (!p_->Read(c.World + o, g) || !PlausPtr(g)) continue;

            ULONG64 off1 = 0;
            if (!FindPlayerArray(g, off1, pass)) continue;

            Sleep(70);
            ULONG64 off2 = 0;
            if (!FindPlayerArray(g, off2, pass)) continue;

            T("GS scanned p%d @%llX = %llX arrOff=%llX", pass, o, g, off2);
            c.GameState = g;
            c.OffPlayerArray = off2;
            return true;
        }
    }

    T("GS scan empty");
    return false;
}

bool Ue::FindPcmFor(Ctx& c, ULONG64 pc)
{
    ULONG64 pcm = 0;
    if (p_->Read(pc + apc::PlayerCameraManager, pcm) && PlausPtr(pcm)) {
        for (ULONG64 rel : kFovRels) {
            if (PlausiblePov(p_, pcm, rel)) {
                c.PCM = pcm;
                c.OffPcm = apc::PlayerCameraManager;
                T("PCM known %llX", pcm);
                return true;
            }
        }
    }

    for (ULONG64 o = 0; o < 0x900; o += 8) {
        ULONG64 cand = 0;
        if (!p_->Read(pc + o, cand) || !PlausPtr(cand)) continue;

        for (ULONG64 rel : kFovRels) {
            if (PlausiblePov(p_, cand, rel)) {
                c.PCM = cand;
                c.OffPcm = o;
                T("PCM scanned @%llX = %llX", o, cand);
                return true;
            }
        }
    }
    return false;
}

bool Ue::FindPcm(Ctx& c)
{
    if (FindPcmFor(c, c.PC)) return true;
    T("PCM scan empty");
    return false;
}

// PC は AcknowledgedPawn に自分を入れて持つ。無ければ逆向き参照で探す。
// どちらもポインタ列を 1 回で読み、候補側の窓も 1 回で読んでメモリ内で照合する
bool Ue::FindLocalPC(Ctx& c)
{
    ULONG64 arr = 0;
    int32_t n = 0;
    if (!p_->Read(c.GameState + c.OffPlayerArray, arr) || !PlausPtr(arr)) { T("PA null"); return false; }
    if (!p_->Read(c.GameState + c.OffPlayerArray + 8, n) || n < 1) { T("PA empty"); return false; }
    if (n > 200) n = 200;

    std::vector<ULONG64> pss((size_t)n);
    if (!p_->ReadBuf(arr, pss.data(), (size_t)n * sizeof(ULONG64))) { T("PA unreadable"); return false; }

    // Pawn のポインタ列。1 本ずつ読むと 288 回になる
    static const ULONG64 COL_N = 0x900 / 8;

    std::vector<ULONG64> col(COL_N);
    std::vector<BYTE> win(0x500);

    int tried = 0;

    for (ULONG64 ps : pss) {
        if (!PlausPtr(ps)) continue;

        ULONG64 pawn = 0;
        if (!p_->Read(ps + ups::PawnPrivate, pawn) || !PlausPtr(pawn)) continue;

        if (!p_->ReadBuf(pawn, col.data(), COL_N * sizeof(ULONG64))) {
            if (++tried > 3) break;
            continue;
        }

        for (ULONG64 i = 0; i < COL_N; ++i) {
            const ULONG64 cand = col[i];
            if (!PlausPtr(cand)) continue;

            ULONG64 ap = 0;
            if (!p_->Read(cand + apc::AcknowledgedPawn, ap) || ap != pawn) continue;

            if (!FindPcmFor(c, cand)) continue;

            c.PC = cand;
            c.Pawn = pawn;
            T("local PC by pawn = %llX", cand);
            return true;
        }

        if (++tried > 3) break;

        for (ULONG64 i = 0; i < COL_N; ++i) {
            const ULONG64 cand = col[i];
            if (!PlausPtr(cand)) continue;

            if (!p_->ReadBuf(cand, win.data(), win.size())) continue;

            bool hit = false;
            for (size_t k = 0; k + 8 <= win.size(); k += 8) {
                ULONG64 v = 0;
                memcpy(&v, win.data() + k, 8);
                if (v == pawn) { hit = true; break; }
            }
            if (!hit) continue;
            if (!FindPcmFor(c, cand)) continue;

            c.PC = cand;
            c.Pawn = pawn;
            T("local PC deep = %llX", cand);
            return true;
        }
    }

    T("local PC not found");
    return false;
}

// チェーンが切れた時用。GI の LocalPlayers から PC 一致の LP を引き直す。
// 軸制約は LP 側にしか無いので、LP を失うと軸が分からなくなる
bool Ue::FindLP(Ctx& c)
{
    ULONG64 gi = 0;
    if (!p_->Read(c.World + uworld::OwningGameInstance, gi) || !PlausPtr(gi)) return false;

    ULONG64 arr = 0;
    int32_t n = 0;
    if (!p_->Read(gi + ugi::LocalPlayers, arr) || !PlausPtr(arr)) return false;
    if (!p_->Read(gi + ugi::LocalPlayers + 8, n) || n < 1) return false;
    if (n > 16) n = 16;

    for (int32_t i = 0; i < n; ++i) {
        ULONG64 lp = 0;
        if (!p_->Read(arr + (ULONG64)i * 8, lp) || !PlausPtr(lp)) continue;

        ULONG64 pc = 0;
        if (!p_->Read(lp + ulp::PlayerController, pc)) continue;
        if (c.PC && pc != c.PC) continue;

        c.LP = lp;
        if (!c.PC && PlausPtr(pc)) c.PC = pc;
        T("LP found %llX", lp);
        return true;
    }
    return false;
}

// EAspectRatioAxisConstraint は ULocalPlayer の 1 バイト enum。
// 0x94 を先に確かめ、駄目なら 0x60..0x120 を走査する。
// 走査は誤爆し得るので、3 回続けて 0..2 の時だけ採用する
bool Ue::FindAxis(Ctx& c)
{
    if (!PlausPtr(c.LP)) return false;

    auto stable = [&](ULONG64 o) {
        BYTE v = 255;
        for (int i = 0; i < 3; ++i) {
            if (!p_->Read(c.LP + o, v) || v > 2) return false;
            Sleep(4);
        }
        return true;
    };

    if (c.OffAxis) {
        BYTE v = 255;
        if (p_->Read(c.LP + c.OffAxis, v) && v <= 2) return true;
        c.OffAxis = 0;
    }

    if (stable(ulp::AxisConstraint)) {
        c.OffAxis = ulp::AxisConstraint;
        T("axis known %llX", c.OffAxis);
        return true;
    }

    for (ULONG64 o = 0x60; o < 0x120; ++o) {
        if (o == ulp::AxisConstraint) continue;
        if (!stable(o)) continue;

        c.OffAxis = o;
        T("axis scanned %llX", o);
        return true;
    }

    T("axis not found");
    return false;
}

bool Ue::ResolvePov(Ctx& c)
{
    const ULONG64 known = apcm::CameraCachePrivate + pov::Entry_POV;

    // 保持中のオフセットを先に試す
    if (c.OffPOV && c.OffPOV != known) {
        for (ULONG64 rel : kFovRels) {
            if (PlausiblePov(p_, c.PCM + c.OffPOV, rel)) {
                c.OffFovRel = rel;
                T("pov cached %llX fov=%llX", c.OffPOV, rel);
                return true;
            }
        }
    }

    for (ULONG64 rel : kFovRels) {
        if (PlausiblePov(p_, c.PCM + known, rel)) {
            c.OffPOV = known;
            c.OffFovRel = rel;
            T("pov known %llX fov=%llX", known, rel);
            return true;
        }
    }

    // 0x4000 を 4 刻みで 1 本ずつ読むと最悪 13 万 RPM になる。
    // 帯で一括読みしてメモリ内で判定する。FOV と DesiredFOV は最大 0x88 先まで
    // 見るのでその分の重なりを取る。帯が読めない区間だけ元の個別読みに落とす
    const ULONG64 span  = 0x4000;
    const ULONG64 chunk = 0x1000;
    const size_t  over  = pov::Win;

    for (ULONG64 base = 0; base < span; base += chunk) {
        const ULONG64 n = std::min<ULONG64>(chunk, span - base);
        const size_t len = (size_t)(n + over);

        if (povBuf_.size() < len) povBuf_.resize(len);

        const bool bulk = p_->ReadBuf(c.PCM + base, povBuf_.data(), len);

        for (ULONG64 i = 0; i < n; i += 4) {
            for (ULONG64 rel : kFovRels) {
                const bool hit = bulk
                    ? PlausiblePovMem(povBuf_.data(), len, (size_t)i, rel)
                    : PlausiblePov(p_, c.PCM + base + i, rel);

                if (!hit) continue;

                c.OffPOV = base + i;
                c.OffFovRel = rel;
                T("pov scanned %llX fov=%llX", c.OffPOV, rel);
                return true;
            }
        }
    }
    return false;
}

static bool NearCam(const FVector& v, const FVector& cam, float tol)
{
    if (!Finite(v)) return false;
    if (std::fabs(v.X) > 1e6f || std::fabs(v.Y) > 1e6f || std::fabs(v.Z) > 1e6f) return false;

    const double dx = (double)v.X - cam.X;
    const double dy = (double)v.Y - cam.Y;
    const double dz = (double)v.Z - cam.Z;
    const double t = (double)tol;
    return (dx * dx + dy * dy + dz * dz) <= t * t;
}

bool Ue::VerifyRoot(const Ctx& c, ULONG64 o, ULONG64 r, const FVector& cam)
{
    ULONG64 arr = 0;
    int32_t n = 0;
    if (!p_->Read(c.GameState + c.OffPlayerArray, arr) || !PlausPtr(arr)) return false;
    if (!p_->Read(c.GameState + c.OffPlayerArray + 8, n) || n < 1) return false;
    if (n > 200) n = 200;

    int ok = 0;
    for (int32_t i = 0; i < n && ok < 2; ++i) {
        ULONG64 ps = 0;
        if (!p_->Read(arr + (ULONG64)i * 8, ps) || !PlausPtr(ps)) continue;
        ULONG64 pw = 0;
        if (!p_->Read(ps + ups::PawnPrivate, pw) || !PlausPtr(pw)) continue;
        if (pw == c.Pawn) continue;

        ULONG64 rt = 0;
        if (!p_->Read(pw + o, rt) || !PlausPtr(rt)) continue;

        FVector v{};
        if (!p_->Read(rt + r, v)) continue;
        if (!Finite(v)) continue;
        if (std::fabs(v.X) > 1e6f || std::fabs(v.Y) > 1e6f) continue;

        const double dx = (double)v.X - cam.X;
        const double dy = (double)v.Y - cam.Y;
        if (dx * dx + dy * dy > 4.0e10) continue;

        ++ok;
    }
    return ok >= 1;
}

bool Ue::FindRoot(Ctx& c)
{
    FVector cam{};
    if (!p_->Read(c.PCM + c.OffPOV + pov::Location, cam) || !Finite(cam)) { T("cam read fail"); return false; }

    // 保持中の Pawn がまだ手元にいるか。いなければ AcknowledgedPawn から取り直す
    if (c.Pawn) {
        ULONG64 rt = 0;
        FVector v{};
        if (p_->Read(c.Pawn + aactor::RootComponent, rt) && PlausPtr(rt) &&
            p_->Read(rt + usc::RelativeLocation, v) && NearCam(v, cam, 400.f)) {
            c.OffRootComp = aactor::RootComponent;
            c.OffRelLoc = usc::RelativeLocation;
            T("root known %llX/%llX", c.OffRootComp, c.OffRelLoc);
            return true;
        }

        ULONG64 p0 = 0;
        if (p_->Read(c.PC + apc::AcknowledgedPawn, p0) && PlausPtr(p0) && p0 != c.Pawn) {
            ULONG64 rt2 = 0;
            FVector v2{};
            if (p_->Read(p0 + aactor::RootComponent, rt2) && PlausPtr(rt2) &&
                p_->Read(rt2 + usc::RelativeLocation, v2) && NearCam(v2, cam, 400.f)) {
                T("pawn repick %llX", p0);
                c.Pawn = p0;
                c.OffRootComp = aactor::RootComponent;
                c.OffRelLoc = usc::RelativeLocation;
                return true;
            }
        }
        T("root known failed");
    }

    const ULONG64 pawn = c.Pawn ? c.Pawn : 0;
    if (!pawn) { T("no pawn for root"); return false; }

    // ポインタ列を 1 回で取る。1 本ずつ読むと 288 回になり、
    // さらに候補ごとに 0x600 を 4 刻みで読むと 11 万回を超える
    static const ULONG64 COL_N = 0x900 / 8;
    static const size_t  WIN_LO = 0x40;
    static const size_t  WIN_N  = 0x600;

    std::vector<ULONG64> col(COL_N);
    if (!p_->ReadBuf(pawn, col.data(), COL_N * sizeof(ULONG64))) { T("root col unreadable"); return false; }

    std::vector<BYTE> win(WIN_N);

    for (ULONG64 i = 0; i < COL_N; ++i) {
        const ULONG64 o = i * 8;
        const ULONG64 rt = col[i];
        if (!PlausPtr(rt)) continue;

        if (!p_->ReadBuf(rt + WIN_LO, win.data(), win.size())) continue;

        for (size_t r = WIN_LO; r < WIN_LO + WIN_N; r += 4) {
            FVector v{};
            memcpy(&v, win.data() + (r - WIN_LO), sizeof(v));
            if (!NearCam(v, cam, 400.f)) continue;
            if (!VerifyRoot(c, o, r, cam)) continue;

            c.OffRootComp = o;
            c.OffRelLoc = r;
            T("root scanned %llX/%llX", o, r);
            return true;
        }
    }

    T("root scan empty");
    return false;
}

bool Ue::Init(Proc* p, std::string& err)
{
    p_ = p;
    rvaAddr_ = p->Base() + rva::GWorld;

    ULONG64 w = 0;
    if (p->Read(rvaAddr_, w) && ScoreWorld(p, w) >= 7) {
        gWorld_ = rvaAddr_;
        rvaOk_ = true;
        scanned_ = false;
        T("rva ok %llX", w);
        return true;
    }

    if (ScanGWorld(err)) { scanned_ = true; return true; }

    err = "GWorld not found (RVA dead, scan failed)";
    return false;
}

ULONG64 Ue::World()
{
    ULONG64 w = 0;
    p_->Read(gWorld_, w);
    return w;
}

bool Ue::Resolve(Ctx& c, std::string& err)
{
    c.World = World();
    if (!c.World || ScoreWorld(p_, c.World) < 6) {
        gWorld_ = 0;
        std::string e2;
        if (!ScanGWorld(e2)) { err = "UWorld invalid (" + e2 + ")"; return false; }
        scanned_ = true;
        c.World = World();
        if (!c.World || ScoreWorld(p_, c.World) < 6) { err = "UWorld null after rescan"; return false; }
    }

    // GameState と PlayerArray は保持する。毎回引き直すと終盤に別物へ落ちる
    if (!ArraySane(c.GameState, c.OffPlayerArray)) {
        c.GameState = 0;
        c.OffPlayerArray = 0;

        bool gs = false;
        for (int i = 0; i < 2 && !gs; ++i) {
            gs = FindGameState(c);
            if (!gs) Sleep(80);
        }
        if (!gs) { err = "GameState/PlayerArray not found"; return false; }
    }

    bool chained = false;
    for (int i = 0; i < 4 && !chained; ++i) {
        chained = ChainLocal(c);
        if (!chained) Sleep(70);
    }

    // カメラ経路が死んでいたら捨てる。生きたままなら保持
    if (!chained && (!c.PC || !c.PCM || !CamSane(c))) {
        c.PC = 0;
        c.PCM = 0;
        c.OffPcm = 0;
        c.LP = 0;
        if (!FindLocalPC(c)) { err = "no local player"; return false; }
    }

    if (!c.PCM) {
        if (!FindPcm(c)) { err = "CameraManager not found"; return false; }
    }

    if (!c.Pawn) {
        ULONG64 p0 = 0;
        if (p_->Read(c.PC + apc::AcknowledgedPawn, p0) && PlausPtr(p0)) c.Pawn = p0;
    }

    // 軸制約は LP 側。LP を失っていたら引き直す
    if (!c.LP) FindLP(c);
    if (c.LP) FindAxis(c);

    if (!ResolvePov(c)) { err = "camera POV not found"; return false; }

    if (!FindRoot(c)) { err = "RootComponent/RelativeLocation not found"; return false; }

    c.OffName = ups::PlayerNamePrivate;
    return true;
}