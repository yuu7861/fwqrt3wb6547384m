#pragma once
#include "proc.h"

struct Cand {
    ULONG64 Slot  = 0;
    ULONG64 Val   = 0;
    int     Score = 0;
};

class Ue {
public:
    bool Init(Proc* p, std::string& err);
    bool Resolve(Ctx& c, std::string& err);
    ULONG64 World();

    bool    Scanned() const { return scanned_; }
    ULONG64 RvaAddr() const { return rvaAddr_; }
    bool    RvaOk()   const { return rvaOk_; }
    int     BestScore() const { return top_.empty() ? 0 : top_[0].Score; }
    const std::vector<Cand>& Top() const { return top_; }
    const std::vector<std::string>& Trace() const { return trace_; }

private:
    bool ScanGWorld(std::string& err);
    bool ChainLocal(Ctx& c);
    bool FindGameState(Ctx& c);
    // minGood: 即採用に必要なヒット数。0 なら構造だけで採用
    bool FindPlayerArray(ULONG64 gs, ULONG64& off, int minGood);
    bool ArraySane(ULONG64 gs, ULONG64 off);
    bool CamSane(const Ctx& c);
    bool FindLocalPC(Ctx& c);
    bool FindLP(Ctx& c);
    bool FindAxis(Ctx& c);
    bool FindPcmFor(Ctx& c, ULONG64 pc);
    bool FindPcm(Ctx& c);
    bool VerifyRoot(const Ctx& c, ULONG64 o, ULONG64 r, const FVector& cam);
    bool FindRoot(Ctx& c);
    bool ResolvePov(Ctx& c);
    void T(const char* fmt, ...);

    Proc* p_ = nullptr;
    ULONG64 gWorld_ = 0;
    ULONG64 rvaAddr_ = 0;
    bool scanned_ = false;
    bool rvaOk_ = false;
    std::vector<Cand> top_;
    std::vector<std::string> trace_;

    // POV 走査用の作業バッファ。毎回確保しない
    std::vector<BYTE> povBuf_;
};