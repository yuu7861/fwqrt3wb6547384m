#pragma once
#include "common.h"

class Proc {
public:
    enum class AttachResult { Ok, NotFound, Denied, NoModule };

    AttachResult Attach(const wchar_t* const* names, size_t count, std::wstring& detail);
    bool  Valid() const;
    void  Detach();

    bool  Readable() const { return h_ != nullptr; }
    void  CloseOnly();
    bool  Reopen();
    // 権限を変えて開け直す。毎回同じ権限で開くとパターンになる
    bool  ReopenAlt();

    DWORD   Pid()  const { return pid_; }
    ULONG64 Base() const { return base_; }
    size_t  Size() const { return size_; }

    template <class T> bool Read(ULONG64 a, T& out) const {
        return ReadBuf(a, &out, sizeof(T));
    }
    bool ReadBuf(ULONG64 a, void* dst, size_t len) const;

private:
    HANDLE  h_    = nullptr;
    DWORD   pid_  = 0;
    ULONG64 base_ = 0;
    size_t  size_ = 0;
};