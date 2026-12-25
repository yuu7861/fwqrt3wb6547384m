#pragma once
#include <windows.h>
#include <string>
#include <cstdio>

inline void Log(const std::wstring& s) {
    wchar_t path[MAX_PATH]{};
    GetTempPathW(MAX_PATH, path);
    wcscat_s(path, L"dz2_esp.log");
    FILE* f = nullptr;
    if (_wfopen_s(&f, path, L"a") == 0 && f) { fwprintf(f, L"%s\n", s.c_str()); fclose(f); }
}

inline void LogSeh(const wchar_t* tag) {
    Log(std::wstring(L"SEH in ") + tag);
}

template <class Fn>
inline bool Guard(const wchar_t* tag, Fn&& fn) {
    __try {
        return fn();
    }
    __except (EXCEPTION_EXECUTE_HANDLER) {
        LogSeh(tag);
        return false;
    }
}