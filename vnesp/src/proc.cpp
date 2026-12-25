#include "proc.h"
#include <tlhelp32.h>
#include <cwctype>

static const DWORD kAccess =
    PROCESS_VM_READ | PROCESS_QUERY_INFORMATION | SYNCHRONIZE;

// 代替の権限。QUERY_LIMITED でも GetExitCodeProcess は通る
static const DWORD kAccessAlt =
    PROCESS_VM_READ | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE;

static void EnableDebugPriv()
{
    HANDLE t = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(),
                          TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &t))
        return;

    TOKEN_PRIVILEGES tp{};
    tp.PrivilegeCount = 1;
    tp.Privileges[0].Attributes = SE_PRIVILEGE_ENABLED;

    if (LookupPrivilegeValueW(nullptr, SE_DEBUG_NAME, &tp.Privileges[0].Luid))
        AdjustTokenPrivileges(t, FALSE, &tp, sizeof(tp), nullptr, nullptr);

    CloseHandle(t);
}

static const wchar_t* FindSubI(const wchar_t* h, const wchar_t* n)
{
    if (!n || !*n) return h;
    for (; *h; ++h) {
        const wchar_t* a = h;
        const wchar_t* b = n;
        while (*a && *b && towlower(*a) == towlower(*b)) { ++a; ++b; }
        if (!*b) return h;
    }
    return nullptr;
}

Proc::AttachResult Proc::Attach(const wchar_t* const* names, size_t count, std::wstring& detail)
{
    EnableDebugPriv();

    HANDLE s = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (s == INVALID_HANDLE_VALUE) return AttachResult::NotFound;

    std::wstring hit;
    PROCESSENTRY32W pe{ sizeof(pe) };

    if (Process32FirstW(s, &pe)) {
        do {
            for (size_t i = 0; i < count; ++i) {
                if (!_wcsicmp(pe.szExeFile, names[i])) {
                    hit = pe.szExeFile;
                    pid_ = pe.th32ProcessID;
                    break;
                }
            }
            if (!hit.empty()) break;
        } while (Process32NextW(s, &pe));
    }

    if (hit.empty() && Process32FirstW(s, &pe)) {
        do {
            if (FindSubI(pe.szExeFile, L"farlight") ||
                FindSubI(pe.szExeFile, L"solarland")) {
                hit = pe.szExeFile;
                pid_ = pe.th32ProcessID;
                break;
            }
        } while (Process32NextW(s, &pe));
    }

    CloseHandle(s);

    if (hit.empty()) return AttachResult::NotFound;

    h_ = OpenProcess((rand() & 1) ? kAccess : kAccessAlt, FALSE, pid_);
    if (!h_) {
        detail = hit;
        pid_ = 0;
        return AttachResult::Denied;
    }

    HANDLE m = CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, pid_);
    if (m == INVALID_HANDLE_VALUE) { detail = hit; Detach(); return AttachResult::NoModule; }

    MODULEENTRY32W me{ sizeof(me) };
    bool mf = false;

    if (Module32FirstW(m, &me)) {
        do {
            if (!_wcsicmp(me.szModule, hit.c_str())) {
                base_ = (ULONG64)me.modBaseAddr;
                size_ = me.modBaseSize;
                mf = true;
                break;
            }
        } while (Module32NextW(m, &me));
    }

    if (!mf && Module32FirstW(m, &me)) {
        base_ = (ULONG64)me.modBaseAddr;
        size_ = me.modBaseSize;
        mf = true;
    }

    CloseHandle(m);

    if (!mf) { detail = hit; Detach(); return AttachResult::NoModule; }
    return AttachResult::Ok;
}

bool Proc::Valid() const
{
    if (!pid_) return false;
    if (!h_) return true;

    DWORD code = 0;
    if (!GetExitCodeProcess(h_, &code)) return true;
    return code == STILL_ACTIVE;
}

void Proc::CloseOnly()
{
    if (h_) CloseHandle(h_);
    h_ = nullptr;
}

bool Proc::Reopen()
{
    if (!pid_) return false;
    h_ = OpenProcess(kAccess, FALSE, pid_);
    return h_ != nullptr;
}

bool Proc::ReopenAlt()
{
    if (!pid_) return false;
    h_ = OpenProcess(kAccessAlt, FALSE, pid_);
    return h_ != nullptr;
}

void Proc::Detach()
{
    if (h_) CloseHandle(h_);
    h_ = nullptr;
    pid_ = 0;
    base_ = 0;
    size_ = 0;
}

bool Proc::ReadBuf(ULONG64 a, void* dst, size_t len) const
{
    if (!h_ || !a || !len) return false;
    SIZE_T got = 0;
    return ReadProcessMemory(h_, (LPCVOID)a, dst, len, &got) && got == len;
}