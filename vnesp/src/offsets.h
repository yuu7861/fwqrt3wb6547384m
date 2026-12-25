#pragma once
#include "common.h"

// 2026-10 時点のビルド用。パッチで全部変わる
// ここは「最初に試す値」であり、外れたら実測で上書きされる
namespace rva {
    constexpr ULONG64 GWorld = 0x0B741D88;
}

namespace uworld {
    constexpr ULONG64 GameState          = 0x1A0;
    constexpr ULONG64 OwningGameInstance = 0x1F8;
}

namespace ugs {
    constexpr ULONG64 PlayerArray = 0x318;
}

namespace ups {
    constexpr ULONG64 PawnPrivate       = 0x348;
    constexpr ULONG64 PlayerNamePrivate = 0x3C8;
}

namespace ugi {
    constexpr ULONG64 LocalPlayers = 0x38;
}

namespace ulp {
    constexpr ULONG64 PlayerController = 0x30;
    // EAspectRatioAxisConstraint。0 = MaintainYFOV / 1 = MaintainXFOV /
    // 2 = MajorAxisFOV。Dumper-7 の定義位置
    constexpr ULONG64 AxisConstraint   = 0x94;
}

namespace apc {
    constexpr ULONG64 AcknowledgedPawn    = 0x378;
    constexpr ULONG64 PlayerCameraManager = 0x390;
}

namespace apcm {
    // 公開 CameraCache。POV は +0x360、FOV は +0x3E0。
    // レンダラ側の値との照合に使う
    constexpr ULONG64 CameraCache    = 0x350;
    constexpr ULONG64 CameraCachePov = 0x360;
    constexpr ULONG64 CameraCacheFov = 0x3E0;

    constexpr ULONG64 CameraCachePrivate = 0x2E60;
    constexpr ULONG64 DefaultFOV         = 0x2F8;
}

namespace pov {
    constexpr ULONG64 Entry_POV = 0x10;
    constexpr ULONG64 Location  = 0x00;
    constexpr ULONG64 Rotation  = 0x0C;
    constexpr ULONG64 AspectRatio = 0x30;  // 診断用マーカー
    constexpr ULONG64 Pad38       = 0x38;  // FMinimalViewInfo の Pad。軸ではない
    constexpr ULONG64 FOV              = 0x80;  // このビルドの実位置
    constexpr ULONG64 DesiredFOV       = 0x84;  // 構造チェックの対になる
    constexpr ULONG64 FirstPersonFOV   = 0x88;
    // 位置・角度・FOV・DesiredFOV を 1 回の ReadBuf でまとめて取るための長さ
    constexpr ULONG32 Win              = 0x90;
}

namespace aactor {
    constexpr ULONG64 RootComponent = 0x1B0;
    // AActor::bHidden は 0x58 の bit5。ゲーム側の明示的な非表示
    constexpr ULONG64 Flags     = 0x58;
    constexpr BYTE    BitHidden = 1 << 5;
}

namespace usc {
    constexpr ULONG64 RelativeLocation = 0x14C;
    // USceneComponent::bHiddenInGame は 0x17D の bit2
    constexpr ULONG64 Flags            = 0x17D;
    constexpr BYTE    BitHiddenInGame  = 1 << 2;
}