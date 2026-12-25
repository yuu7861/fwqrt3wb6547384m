cmake_minimum_required(VERSION 3.20)
project(dz2 CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_executable(dz2 src/main.cpp)

target_include_directories(dz2 PRIVATE src)
target_compile_options(dz2 PRIVATE /utf-8 /permissive- /W3 /D_CRT_SECURE_NO_WARNINGS /D_WIN32_WINNT=0x0A00)
target_link_libraries(dz2 PRIVATE gdiplus psapi user32 gdi32 comctl32)

set_property(TARGET dz2 PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded")