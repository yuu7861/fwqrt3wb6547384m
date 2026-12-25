#pragma once
#include <cstdint>

// Deadzone Rogue 2 / 5.6.1-271453+++Oak+Oak-Demo-Staging-1.0
namespace off {

// ---- module RVA (Basic.hpp) ----
constexpr uintptr_t GObjects            = 0x0B83CD40;
constexpr uintptr_t GNames              = 0x0B758B00;
constexpr uintptr_t GWorld              = 0x0B51B940;
constexpr uintptr_t AppendString        = 0x01391B70;
constexpr uintptr_t ProcessEvent        = 0x015D0830;
constexpr uintptr_t ProcessEventIdx     = 0x0000004C;
constexpr uintptr_t FindFunctionChecked = 0x015CCA80;

// ---- TUObjectArray ----
constexpr uint32_t ElementsPerChunk        = 0x10000;
constexpr uint32_t TUObjectArray_Objects   = 0x00;
constexpr uint32_t TUObjectArray_NumElems  = 0x14;
constexpr uint32_t TUObjectArray_NumChunks = 0x1C;
constexpr uint32_t FUObjectItem_Object     = 0x00;
constexpr uint32_t FUObjectItem_Size       = 0x18;

// ---- FNamePool ----
constexpr uint32_t FNamePool_Blocks = 0x10;

// ---- UObject ----
constexpr uint32_t UObject_Flags        = 0x08;
constexpr uint32_t UObject_Index        = 0x0C;
constexpr uint32_t UObject_Class        = 0x10;
constexpr uint32_t UObject_Name         = 0x18;
constexpr uint32_t UObject_Outer        = 0x20;
constexpr uint32_t UStruct_SuperStruct  = 0x40;
constexpr uint32_t UStruct_Children     = 0x48;
constexpr uint32_t UStruct_Size         = 0x58;
constexpr uint32_t UClass_CastFlags     = 0xD8;
constexpr uint32_t UClass_CDO           = 0x110;

// ---- 探索 ----
constexpr uint32_t UWorld_PersistentLevel     = 0x0030;
constexpr uint32_t UWorld_OwningGameInstance  = 0x0228;
constexpr uint32_t ULevel_Actors              = 0x00A0;
constexpr uint32_t UGameInstance_LocalPlayers = 0x0038;
constexpr uint32_t AGameStateBase_PlayerArray = 0x02C8;

// ---- Actor ----
constexpr uint32_t AActor_RootComponent          = 0x01B8;
constexpr uint32_t AActor_bCanBeDamaged          = 0x005A;
constexpr uint32_t AController_PlayerState       = 0x02B8;
constexpr uint32_t APawn_PlayerState             = 0x02D8;
constexpr uint32_t APawn_Controller              = 0x02E8;
constexpr uint32_t AController_Pawn              = 0x02F0;
constexpr uint32_t APlayerController_AckPawn     = 0x0358;
constexpr uint32_t APlayerController_CameraMgr   = 0x0368;
constexpr uint32_t APlayerCameraManager_Cache    = 0x1530;
constexpr uint32_t FCameraCacheEntry_POV         = 0x0010;
constexpr uint32_t FMinimalViewInfo_Location     = 0x0000;
constexpr uint32_t FMinimalViewInfo_Rotation     = 0x0018;
constexpr uint32_t FMinimalViewInfo_FOV          = 0x0030;
constexpr uint32_t FMinimalViewInfo_DesiredFOV   = 0x0034;

// ---- Character / HP ----
constexpr uint32_t ACharacter_Mesh                    = 0x0338;
constexpr uint32_t AOakCharacter_AbilitySystemComp    = 0x0B48;
constexpr uint32_t AOakCharacter_Attributes           = 0x0B50;
constexpr uint32_t AOakAttributeSet_Health            = 0x0030;
constexpr uint32_t AOakAttributeSet_HealthMax         = 0x0040;
constexpr uint32_t AOakAttributeSet_Shield            = 0x0070;
constexpr uint32_t AOakAttributeSet_ShieldMax         = 0x0080;
constexpr uint32_t FGameplayAttributeData_BaseValue   = 0x0008;
constexpr uint32_t FGameplayAttributeData_CurrentValue= 0x000C;

// ---- PlayerState ----
constexpr uint32_t APlayerState_PlayerName = 0x0348;
constexpr uint32_t AOakPlayerState_r_bDead = 0x0544;
constexpr uint32_t AOakPlayerState_TeamId  = 0x03A8;

// ---- Scene / Mesh ----
constexpr uint32_t USceneComponent_RelativeLocation = 0x0140;
constexpr uint32_t USceneComponent_RelativeRotation = 0x0158;
constexpr uint32_t USceneComponent_ComponentToWorld = 0x01B0;
constexpr uint32_t USkinnedMesh_SkinnedAsset        = 0x0578;
constexpr uint32_t USkinnedMesh_CachedBounds        = 0x0818;
constexpr uint32_t USkeletalMesh_CachedCompSpace    = 0x09B8;

// ---- 構造体 ----
constexpr uint32_t FBoxSphereBounds_Origin     = 0x00;
constexpr uint32_t FBoxSphereBounds_BoxExtent  = 0x18;
constexpr uint32_t FTransform_Quat             = 0x00;
constexpr uint32_t FTransform_Translation      = 0x20;
constexpr uint32_t FTransform_Scale            = 0x38;
constexpr uint32_t FTransform_Size             = 0x60;

} // namespace off